import { execFile } from "node:child_process";
import { copyFile, mkdir, mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { isAbsolute, join, relative, resolve } from "node:path";
import { promisify } from "node:util";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { classificationSchema, type Classification, type Job } from "../src/shared/domain";
import { makeApp } from "../src/server/app";
import type { Agent } from "../src/server/codex";
import { parseDetails, parseSearch, type Posting, type Provider } from "../src/server/jobs-cz";
import { newScan, Store } from "../src/server/store";
import { Workflow } from "../src/server/workflow";

const exec = promisify(execFile);
const workspace = resolve(import.meta.dirname, "..");
const scratch = join(workspace, ".private", "test-runs");

export async function testRepository() {
  await mkdir(scratch, { recursive: true });
  const root = await mkdtemp(join(scratch, "run-"));
  const git = (...args: string[]) => exec("git", args, { cwd: root }).then((result) => result.stdout.trim());
  for (const dir of ["data", "config", ".private"]) await mkdir(join(root, dir));
  for (const file of [".gitignore", ".gitattributes"]) {
    await copyFile(join(workspace, file), join(root, file));
  }
  // The working checkout's tracked data and preferences are editable in the app.
  await writeFile(join(root, "data/jobs.json"), JSON.stringify({
    version: 1,
    settings: {
      searchUrl: "https://www.jobs.cz/prace/praha/?q%5B%5D=Backend+Developer&q%5B%5D=Software+Engineer",
      classificationModel: null,
      dailyApplications: 3,
      dailySwipes: 25,
      timezone: "Europe/Budapest",
    },
    jobs: {},
  }, null, 2));
  await writeFile(join(root, "config/preferences.json"), JSON.stringify({ markdown: "# Prefer backend engineering in Prague" }));
  await writeFile(join(root, "config/cover-letter.md"),
    "Dobrý den, {{company}}. Rád bych se ucházel o pozici {{position}}. {{tailor: Vysvětli zájem o nabídku.}}\n");
  await git("init", "--initial-branch=main");
  await git("config", "user.name", "JobFinder test");
  await git("config", "user.email", "test@jobfinder.invalid");
  await git("config", "commit.gpgsign", "false");
  await git("add", ".");
  await git("commit", "-m", "Seed fixture");
  return {
    root, git,
    async clean() {
      const target = await realpath(root);
      const directory = await realpath(scratch);
      const path = relative(directory, target);
      if (!path.startsWith("run-") || isAbsolute(path) || path.includes("..")) throw new Error("Unexpected test cleanup directory.");
      await rm(target, { recursive: true, force: true, maxRetries: 3 });
    },
  };
}

export function classification(position: string, rank: Classification["rank"] = "D"): Classification {
  return {
    position, rank, company: "Fixture company", location: "Praha", seniority: "Senior",
    languages: ["TypeScript"], technologies: ["React"], summary: "Build and maintain software in Prague.",
    advantages: ["Hybrid work"], disadvantages: ["Salary undisclosed"],
  };
}

export function fixtureJob(id: string, position: string, ready = false): Job {
  return {
    ...classification(position), id, url: `https://www.jobs.cz/rpd/${id}/`, applicationUrl: null, notes: "",
    rank: ready ? "D" : null, addedAt: "2026-12-15T12:00:00.000Z",
    ...(ready && { classifiedAt: "2026-12-15T12:05:00.000Z" }),
    status: ready ? "ready" : "unclassified",
  };
}

export class Harness {
  readonly events: string[] = [];
  readonly detailsFetched: string[] = [];
  readonly cvContexts: { task: "classification" | "letter" | "questions"; text: string }[] = [];
  nextRequest?: string;
  limitPageTwo = false;
  gate?: Promise<void>;
  release?: () => void;
  clock = new Date("2026-12-16T17:00:00Z");
  app?: FastifyInstance;
  store!: Store;
  url!: string;

  constructor(readonly repo: Awaited<ReturnType<typeof testRepository>>) {}

  private provider: Provider = {
    search: async (url) => {
      const page = Number(new URL(url).searchParams.get("page") || 1);
      this.events.push(`search:${page}`);
      await this.gate;
      if (page === 2) {
        this.nextRequest = url;
        if (this.limitPageTwo) throw new Error("Jobs.cz returned HTTP 429. Try again later.");
      }
      const html = await readFile(join(workspace, "test/fixtures", `jobs-page-${page}.html`), "utf8");
      return parseSearch(html, url);
    },
    details: async (posting: Posting) => {
      this.detailsFetched.push(posting.id);
      if (posting.id === "103") return { description: "", applicationUrl: "https://careers.example.com/103" };
      return parseDetails(await readFile(join(workspace, "test/fixtures/job-detail.html"), "utf8"), posting.url);
    },
  };

  private agent: Agent = {
    models: async () => [{ id: "fixture-model", name: "Fixture Model", isDefault: true }],
    generate: async <S extends z.ZodType>(schema: S, prompt: string): Promise<z.output<S>> => {
      const content = JSON.parse(prompt.split("\n").at(-1)!) as {
        posting: { position: string }; slots?: { kind: string }[]; questions?: string;
        primaryCvText?: string; candidate?: { primaryCvText: string };
      };
      const cvVariant = content.posting.position.includes("Full Stack") ? "full-stack-en" : "backend-en";
      if ((schema as z.ZodType) === classificationSchema) {
        this.events.push(`classify:${content.posting.position}`);
        this.cvContexts.push({ task: "classification", text: content.primaryCvText ?? "" });
        const rank = content.posting.position === "Backend Developer" ? "S"
          : content.posting.position === "Full Stack Developer" ? "B"
          : content.posting.position === "Support Developer" ? "E" : "D";
        return schema.parse(classification(content.posting.position, rank));
      }
      if (content.slots) {
        this.cvContexts.push({ task: "letter", text: content.candidate?.primaryCvText ?? "" });
        return schema.parse({
          values: content.slots.map((slot, index) => ({
            slot: index, choice: 0, text: slot.kind === "tailor" ? "Zaujala mě práce na backendu." : "",
          })),
          missing: [], cvVariant,
        });
      }
      if (content.questions === undefined) return schema.parse({ cvVariant });
      this.cvContexts.push({ task: "questions", text: content.candidate?.primaryCvText ?? "" });
      return schema.parse({ answers: [{ question: content.questions, answer: "I can discuss a start date." }], missing: [] });
    },
    close: async () => {},
  };

  async open() {
    this.store = await Store.open(this.repo.root);
    this.app = await makeApp(new Workflow(this.store, this.provider, this.agent, () => this.clock));
    this.url = await this.app.listen({ host: "127.0.0.1", port: 0 });
  }

  async close() {
    this.release?.();
    await this.app?.close();
    this.app = undefined;
  }

  async backlog(count: number) {
    for (let index = 0; index < count; index++) {
      await this.store.addJob(fixtureJob(String(900 + index), `Backlog ${index + 1}`), "A software engineering role.");
    }
  }

  async interrupt() {
    await this.close();
    const statePath = join(this.repo.root, ".private/runtime.json");
    const state = JSON.parse(await readFile(statePath, "utf8"));
    state.scan = { ...newScan(), phase: "backlog", attempted: 1 };
    await writeFile(statePath, JSON.stringify(state));
  }
}
