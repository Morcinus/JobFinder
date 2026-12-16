import { z } from "zod";
import {
  classificationSchema, ranks, type Budget, type Dashboard, type Draft, type Job,
} from "../shared/domain";
import { CodexUnavailable, type Agent } from "./codex";
import type { Posting, Provider } from "./jobs-cz";
import { JobConflict, newDraft, newScan, Store } from "./store";
import { choicesSchema, coverTemplate } from "./templates";

const answersSchema = z.strictObject({
  answers: z.array(z.strictObject({
    question: z.string().min(1).max(1000), answer: z.string().max(1800),
  })).max(25),
  missing: z.array(z.string().max(250)).max(12),
});

function message(error: unknown) {
  return error instanceof Error ? error.message : "Something went wrong. Try again.";
}

function source(job: Job, description: string) {
  return { company: job.company, position: job.position, location: job.location, description };
}

function createJob(posting: Posting, addedAt: string, description: string, applicationUrl: string | null): Job {
  return {
    ...posting, applicationUrl, addedAt, status: description ? "unclassified" : "needs-details",
    rank: null, notes: "", seniority: "", languages: [], technologies: [],
    summary: "", advantages: [], disadvantages: [],
  };
}

export class Workflow {
  private scanTask?: Promise<void>;
  private draftTask?: Promise<void>;
  private stopping = false;

  constructor(
    readonly store: Store,
    private readonly provider: Provider,
    readonly agent: Agent,
    private readonly now = () => new Date(),
  ) {}

  dashboard(): Dashboard {
    const settings = this.store.settings;
    const jobs = this.store.jobs;
    const clock = new Intl.DateTimeFormat("en-CA", { timeZone: settings.timezone, dateStyle: "short" });
    const today = clock.format(this.now());
    const isToday = (value?: string) => value !== undefined && clock.format(new Date(value)) === today;
    const priority = (left: Job, right: Job) =>
      ranks.indexOf(left.rank ?? "E") - ranks.indexOf(right.rank ?? "E") || left.addedAt.localeCompare(right.addedAt);
    return {
      settings, total: jobs.length, swiped: jobs.filter((job) => job.swipedAt).length,
      today: { swiped: jobs.filter((job) => isToday(job.swipedAt)).length, applied: jobs.filter((job) => isToday(job.appliedAt)).length },
      scan: this.store.scan,
      review: jobs.filter((job) => job.status === "ready").sort(priority),
      applications: jobs.filter((job) => job.status === "to-apply").sort(priority)
        .map((job) => ({ job, draft: this.store.draft(job.id) })),
      needsDetails: jobs.filter((job) => job.status === "needs-details"),
      git: this.store.gitStatus,
    };
  }

  async scan(budget: Budget) {
    if (this.scanTask || this.stopping) throw new JobConflict("A scan is already running.");
    const scan = { ...newScan(budget), phase: "backlog" as const };
    const started = this.store.updateScan(scan);
    this.scanTask = started.then(() => this.runScan(budget)).catch((error) => {
      console.error("Could not save scan state:", message(error));
    }).finally(() => { this.scanTask = undefined; });
    await started;
  }

  private async runScan(budget: Budget) {
    const scan = newScan(budget);
    scan.phase = "backlog";
    const settings = this.store.settings;
    try {
      const { markdown } = await this.store.classificationPreferences();
      const classify = async (job: Job) => {
        if (this.stopping) throw new Error("Scan interrupted. Start a new scan to resume the backlog.");
        scan.attempted++;
        await this.store.updateScan(scan);
        let result;
        try {
          result = await this.agent.generate(classificationSchema, [
            "Rank this job against the user's preferences. S exceptional, B great, C good, D interview practice, E unsuitable.",
            "Keep the summary brief, with concrete advantages and disadvantages. Use empty strings or arrays for unknown facts.",
            "Keep source facts distinct from guesses. Do not penalize missing salary data as if the salary were known.",
            JSON.stringify({ preferences: markdown, posting: source(job, this.store.description(job.id)) }),
          ].join("\n"), settings.classificationModel);
        } catch (error) {
          scan.errors++;
          if (error instanceof CodexUnavailable) throw error;
          scan.message = message(error);
          await this.store.updateScan(scan);
          return;
        }
        await this.store.updateJob(job.id, (current) => ({
          ...current, ...result,
          company: current.company || result.company, position: current.position || result.position,
          location: current.location || result.location,
          status: "ready", classifiedAt: this.now().toISOString(),
        }));
        scan.classified++;
        await this.store.updateScan(scan);
      };

      const backlog = this.store.jobs.filter((job) => job.status === "unclassified" && this.store.description(job.id))
        .sort((left, right) => left.addedAt.localeCompare(right.addedAt));
      for (const job of backlog.slice(0, budget)) await classify(job);

      if (scan.attempted < budget && !this.stopping) {
        scan.phase = "search";
        await this.store.updateScan(scan);
        const remaining = budget - scan.attempted;
        let url: string | null = settings.searchUrl;
        const pages = new Set<string>();
        while (url && scan.imported < remaining && pages.size < 10 && !this.stopping) {
          if (pages.has(url)) throw new Error("Jobs.cz returned a repeating pagination link.");
          pages.add(url);
          const page = await this.provider.search(url);
          for (const posting of page.postings) {
            if (scan.imported >= remaining || this.stopping) break;
            if (this.store.job(posting.id)) continue;
            const details = await this.provider.details(posting);
            const job = createJob(posting, this.now().toISOString(), details.description, details.applicationUrl);
            await this.store.addJob(job, details.description);
            scan.imported++;
            if (!details.description) scan.needsDetails++;
            await this.store.updateScan(scan);
            if (details.description) await classify(job);
          }
          url = page.next;
        }
        if (url && pages.size === 10 && scan.imported < remaining && !scan.errors) {
          scan.message = "Reached the 10-page search limit.";
        }
      }
      scan.phase = this.stopping ? "error" : "complete";
      if (this.stopping) scan.message = "Scan interrupted. Start a new scan to resume the backlog.";
    } catch (error) {
      scan.phase = "error";
      scan.message = message(error);
    } finally {
      await this.store.commit("Save Jobs.cz scan results", ["data/jobs.json"]);
      await this.store.updateScan(scan);
    }
  }

  async swipe(id: string, decision: "not-interested" | "to-apply") {
    await this.store.updateJob(id, (job) => {
      if (job.status !== "ready") throw new JobConflict("This job has already been swiped or is still being prepared.");
      return { ...job, status: decision, swipedAt: this.now().toISOString() };
    }, { queueDraft: decision === "to-apply", commit: "Record JobFinder swipe" });
    this.wakeDrafts();
  }

  markApplied(id: string) {
    return this.store.updateJob(id, (job) => {
      if (job.status !== "to-apply") throw new JobConflict("This job is no longer waiting for an application.");
      return { ...job, status: "applied", appliedAt: this.now().toISOString() };
    }, { commit: "Record submitted application" });
  }

  addDetails(id: string, description: string) {
    return this.store.updateJob(id, (job) => {
      if (job.status !== "needs-details") throw new JobConflict("This job already has a description.");
      return { ...job, status: "unclassified" };
    }, { description, commit: "Queue posting for classification" });
  }

  requireApplication(id: string) {
    const job = this.store.job(id);
    if (job?.status !== "to-apply") throw new JobConflict("This job is no longer waiting for an application.");
    return job;
  }

  async queueDraft(id: string, questions?: string) {
    this.requireApplication(id);
    await this.store.updateDraft(id, (draft) => {
      if (draft.status === "working" || draft.status === "queued") throw new JobConflict("A draft is already queued.");
      return { ...draft, status: "queued", questions: questions ?? draft.questions, error: undefined };
    });
    this.wakeDrafts();
  }

  saveDraft(id: string, coverLetter: string) {
    this.requireApplication(id);
    return this.store.updateDraft(id, (draft) => ({ ...draft, coverLetter }));
  }

  wakeDrafts() {
    if (this.draftTask || this.stopping) return;
    this.draftTask = this.runDrafts().catch((error) => {
      console.error("Could not save draft state:", message(error));
    }).finally(() => {
      this.draftTask = undefined;
      if (!this.stopping && this.store.jobs.some((job) => job.status === "to-apply" && this.store.draft(job.id)?.status === "queued")) {
        this.wakeDrafts();
      }
    });
  }

  private async runDrafts() {
    while (!this.stopping) {
      const job = this.store.jobs.find((entry) => entry.status === "to-apply" && this.store.draft(entry.id)?.status === "queued");
      if (!job) return;
      const draft = await this.store.updateDraft(job.id, (value) => ({ ...value, status: "working" }));
      try {
        const generated = await this.generateDraft(job, draft);
        await this.store.updateDraft(job.id, (current) => ({
          ...generated, coverLetter: current.coverLetter !== draft.coverLetter ? current.coverLetter : generated.coverLetter,
        }));
      } catch (error) {
        await this.store.updateDraft(job.id, (current) => ({ ...current, status: "error", error: message(error) }));
      }
    }
  }

  private async generateDraft(job: Job, draft: Draft): Promise<Draft> {
    const { coverLetter, profile } = await this.store.preferences();
    const posting = source(job, this.store.description(job.id));
    const candidate = { fields: profile.fields, background: profile.background };
    const next = { ...newDraft(), ...draft, status: "ready" as const, error: undefined };
    if (!draft.coverLetter) {
      const template = coverTemplate(coverLetter);
      const result = await this.agent.generate(choicesSchema, [
        "Fill the cover letter template slots in the template's language. Return one entry per slot with its zero-based index.",
        "For choose, use the zero-based option index. For optional, use choice 0 to omit or 1 to include.",
        "For tailor, use choice 0 and put concise grounded prose in text. For other slots set text to an empty string.",
        "Keep the applicant's supplied facts. Flag anything that needs human review in missing.",
        JSON.stringify({ posting, candidate, template: coverLetter, slots: template.slots }),
      ].join("\n"), null);
      next.coverLetter = template.render(job, result.values);
      next.missing = result.missing;
    }
    if (draft.questions.trim()) {
      const result = await this.agent.generate(answersSchema, [
        "Draft short, copy-ready answers for the supplied screening questions, in the language of the questions.",
        "Use only known candidate facts. If an answer requires unknown information, leave the answer blank and flag it in missing.",
        JSON.stringify({ posting, candidate, questions: draft.questions }),
      ].join("\n"), null);
      next.answers = result.answers;
      next.missing = [...new Set([...next.missing, ...result.missing])];
    }
    return next;
  }

  async close() {
    this.stopping = true;
    await this.agent.close();
    await Promise.allSettled([this.scanTask, this.draftTask]);
    await this.store.settled();
  }
}
