import { execFile } from "node:child_process";
import { mkdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";
import { Low } from "lowdb";
import { JSONFile, TextFile } from "lowdb/node";
import { profileSchema, scanRunning, type Draft, type Job, type Profile, type Scan, type Settings } from "../shared/domain";

const gitExec = promisify(execFile);
const jobsPath = "data/jobs.json";
const preferencesPath = "config/preferences.json";
const templatePath = "config/cover-letter.md";
type TrackedFile = typeof jobsPath | typeof preferencesPath | typeof templatePath;

interface Database {
  version: 1;
  settings: Settings;
  jobs: Record<string, Job>;
}

interface PrivateData {
  descriptions: Record<string, string>;
  drafts: Record<string, Draft>;
  scan: Scan;
  pending: TrackedFile[];
  gitError?: string;
}

export function newDraft(): Draft {
  return { status: "queued", coverLetter: "", questions: "", answers: [], missing: [] };
}

export function newScan(budget: Scan["budget"] = 25): Scan {
  return { phase: "idle", budget, attempted: 0, imported: 0, classified: 0, needsDetails: 0, errors: 0 };
}

export class Store {
  private queue: Promise<unknown> = Promise.resolve();

  private constructor(
    readonly root: string,
    private readonly db: Low<Database>,
    private readonly local: Low<PrivateData>,
  ) {}

  static async open(root: string) {
    await mkdir(join(root, ".private"), { recursive: true, mode: 0o700 });
    const data = JSON.parse(await readFile(join(root, jobsPath), "utf8")) as Database;
    if (data.version !== 1) throw new Error("Unsupported JobFinder database version.");
    const db = new Low(new JSONFile<Database>(join(root, jobsPath)), data);
    const local = new Low(new JSONFile<PrivateData>(join(root, ".private/runtime.json")), {
      descriptions: {}, drafts: {}, scan: newScan(), pending: [],
    });
    await local.read();
    const store = new Store(root, db, local);
    if (scanRunning(store.scan)) {
      await store.updateScan({ ...store.scan, phase: "error", message: "Scan interrupted. Start a new scan to resume the backlog." });
    }
    if (Object.values(local.data.drafts).some((draft) => draft.status === "working")) {
      const state = structuredClone(local.data);
      for (const draft of Object.values(state.drafts)) {
        if (draft.status === "working") {
          draft.status = "error";
          draft.error = "Draft interrupted. Retry when you’re ready.";
        }
      }
      await store.savePrivate(state);
    }
    return store;
  }

  get settings() { return this.db.data.settings; }
  get jobs() { return Object.values(this.db.data.jobs); }
  get scan() { return this.local.data.scan; }
  get gitStatus() { return { pending: this.local.data.pending.length > 0, error: this.local.data.gitError }; }
  job(id: string) { return Object.hasOwn(this.db.data.jobs, id) ? this.db.data.jobs[id] : undefined; }
  description(id: string) { return this.local.data.descriptions[id] ?? ""; }
  draft(id: string) { return this.local.data.drafts[id]; }

  async profile(): Promise<Profile> {
    try {
      return profileSchema.parse(JSON.parse(await readFile(join(this.root, ".private/profile.json"), "utf8")));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return { fields: {}, background: "" };
      throw new Error("The private profile is invalid. Check .private/profile.json.");
    }
  }

  async classificationPreferences() {
    return JSON.parse(await readFile(join(this.root, preferencesPath), "utf8")) as { markdown: string };
  }

  async preferences() {
    const source = await this.classificationPreferences();
    const coverLetter = await readFile(join(this.root, templatePath), "utf8");
    return { markdown: source.markdown, coverLetter, profile: await this.profile() };
  }

  private exclusive<T>(operation: () => Promise<T>): Promise<T> {
    const result = this.queue.then(operation);
    this.queue = result.catch(() => {});
    return result;
  }

  async settled() { await this.queue; }

  private async savePrivate(data: PrivateData) {
    await this.local.adapter.write(data);
    this.local.data = data;
  }

  private async saveTracked(path: TrackedFile, write: () => Promise<void>) {
    const state = structuredClone(this.local.data);
    if (!state.pending.includes(path)) state.pending.push(path);
    await this.savePrivate(state);
    await write();
  }

  private async saveDatabase(data: Database) {
    await this.saveTracked(jobsPath, async () => {
      await this.db.adapter.write(data);
      this.db.data = data;
    });
  }

  updateScan(scan: Scan) {
    return this.exclusive(() => this.savePrivate({ ...this.local.data, scan: { ...scan } }));
  }

  addJob(job: Job, description: string) {
    return this.exclusive(async () => {
      if (this.job(job.id)) return;
      if (description) {
        await this.savePrivate({
          ...this.local.data, descriptions: { ...this.local.data.descriptions, [job.id]: description },
        });
      }
      await this.saveDatabase({ ...this.db.data, jobs: { ...this.db.data.jobs, [job.id]: job } });
    });
  }

  updateJob(id: string, update: (job: Job) => Job, options?: { description?: string; queueDraft?: boolean; commit?: string }) {
    return this.exclusive(async () => {
      const current = this.job(id);
      if (!current) throw new JobConflict("Job not found.", 404);
      const job = update(current);
      if (options?.description !== undefined || options?.queueDraft) {
        const state = structuredClone(this.local.data);
        if (options.description !== undefined) state.descriptions[id] = options.description;
        if (options.queueDraft && !state.drafts[id]) state.drafts[id] = newDraft();
        await this.savePrivate(state);
      }
      await this.saveDatabase({ ...this.db.data, jobs: { ...this.db.data.jobs, [id]: job } });
      if (options?.commit) await this.commitPending(options.commit, [jobsPath]);
      return job;
    });
  }

  updateDraft(id: string, update: (draft: Draft) => Draft) {
    return this.exclusive(async () => {
      const draft = update(this.draft(id) ?? newDraft());
      await this.savePrivate({ ...this.local.data, drafts: { ...this.local.data.drafts, [id]: draft } });
      return draft;
    });
  }

  setSettings(settings: Settings) {
    return this.exclusive(async () => {
      await this.saveDatabase({ ...this.db.data, settings });
      await this.commitPending("Update JobFinder settings", [jobsPath]);
    });
  }

  setPreferences(content: { markdown?: string; coverLetter?: string; profile?: Profile }) {
    return this.exclusive(async () => {
      const paths: TrackedFile[] = [];
      if (content.markdown !== undefined) {
        const file = new JSONFile(join(this.root, preferencesPath));
        await this.saveTracked(preferencesPath, () => file.write({ markdown: content.markdown }));
        paths.push(preferencesPath);
      }
      if (content.coverLetter !== undefined) {
        const template = content.coverLetter.replace(/\r\n/g, "\n").trimEnd();
        await this.saveTracked(templatePath, () => new TextFile(join(this.root, templatePath)).write(template + "\n"));
        paths.push(templatePath);
      }
      if (content.profile !== undefined) {
        await new JSONFile<Profile>(join(this.root, ".private/profile.json")).write(content.profile);
      }
      if (paths.length) await this.commitPending("Update JobFinder preferences", paths);
    });
  }

  commit(message: string, only?: TrackedFile[]) {
    return this.exclusive(() => this.commitPending(message, only));
  }

  private git(args: string[]) {
    return gitExec("git", args, { cwd: this.root, timeout: 12_000, windowsHide: true });
  }

  private async commitPending(message: string, only?: TrackedFile[]) {
    const state = structuredClone(this.local.data);
    const allowed = only ?? [jobsPath, preferencesPath, templatePath];
    const paths = state.pending.filter((path) => allowed.includes(path));
    if (!paths.length) return;
    try {
      const branch = await this.git(["symbolic-ref", "--quiet", "HEAD"]);
      if (!branch.stdout.startsWith("refs/heads/")) throw new Error("Check out a Git branch before committing.");
      const tracked = await this.git(["ls-files", "--", ...paths]);
      if (paths.some((path) => !tracked.stdout.split(/\r?\n/).includes(path))) {
        throw new Error("The JobFinder data and configuration must be tracked in Git.");
      }
      const staged = await this.git(["diff", "--cached", "--name-only", "--", ...paths]);
      if (staged.stdout.trim()) throw new Error("A JobFinder file already has staged changes. Finish that Git operation, then retry.");
      const changes = await this.git(["diff", "--name-only", "HEAD", "--", ...paths]);
      if (changes.stdout.trim()) {
        const identity: string[] = [];
        for (const [key, value] of [
          ["name", process.env.JOBFINDER_GIT_NAME || "JobFinder"],
          ["email", process.env.JOBFINDER_GIT_EMAIL || "jobfinder@localhost"],
        ]) {
          if (process.env[key === "name" ? "JOBFINDER_GIT_NAME" : "JOBFINDER_GIT_EMAIL"]
              || !await this.git(["config", "--get", `user.${key}`]).then(() => true, () => false)) {
            identity.push("-c", `user.${key}=${value}`);
          }
        }
        await this.git([...identity, "commit", "--only", "-m", message, "--", ...paths]);
      }
      state.pending = state.pending.filter((path) => !paths.includes(path));
      if (!state.pending.length) delete state.gitError;
    } catch (error) {
      const failure = error as Error & { stderr?: string };
      state.gitError = failure.stderr?.split(/\r?\n/).find(Boolean) || failure.message.split(/\r?\n/)[0];
    }
    await this.savePrivate(state);
  }
}

export class JobConflict extends Error {
  constructor(message: string, readonly statusCode = 409) { super(message); }
}
