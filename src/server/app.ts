import { existsSync } from "node:fs";
import { resolve } from "node:path";
import Fastify from "fastify";
import fastifyStatic from "@fastify/static";
import { z } from "zod";
import { applicationStatusSchema, budgets, cvUploadLimit, cvVariantSchema, jobEditSchema, profileSchema, settingsSchema, type Budget } from "../shared/domain";
import { CodexUnavailable } from "./codex";
import { cleanSearchUrl } from "./jobs-cz";
import { JobConflict } from "./store";
import { coverTemplate } from "./templates";
import type { Workflow } from "./workflow";

const loopback = /^(?:localhost|127\.0\.0\.1|\[::1\])(?::\d+)?$/i;

export async function makeApp(workflow: Workflow, webRoot = resolve("dist/web")) {
  const app = Fastify({ logger: false, bodyLimit: 160_000 });
  app.addContentTypeParser("application/pdf", { parseAs: "buffer", bodyLimit: cvUploadLimit }, (_, body, done) => done(null, body));
  app.addHook("onRequest", async (request, reply) => {
    const origin = request.headers.origin;
    if (!loopback.test(request.headers.host ?? "") || request.headers["sec-fetch-site"] === "cross-site"
        || (origin && !/^https?:\/\//i.test(origin)) || (origin && !loopback.test(new URL(origin).host))) {
      return reply.code(403).send({ error: "JobFinder accepts requests from localhost." });
    }
    if (request.url.startsWith("/api/")) reply.header("Cache-Control", "no-store");
    reply.header("X-Content-Type-Options", "nosniff");
    reply.header("X-Frame-Options", "DENY");
  });
  app.setErrorHandler((error, _request, reply) => {
    if (error instanceof z.ZodError) {
      return reply.code(400).send({ error: error.issues.map((issue) =>
        [issue.path.join("."), issue.message].filter(Boolean).join(" · ")).join(" ") });
    }
    if (error instanceof JobConflict) return reply.code(error.statusCode).send({ error: error.message });
    if (error instanceof CodexUnavailable) return reply.code(503).send({ error: error.message });
    const status = (error as { statusCode?: number }).statusCode ?? 500;
    reply.code(status).send({ error: error instanceof Error ? error.message : "The request failed." });
  });

  const id = (request: { params: unknown }) => z.object({ id: z.string().regex(/^\d+$/) }).parse(request.params).id;
  app.get("/api/dashboard", async () => {
    await workflow.reconcileApplicationStatuses();
    return workflow.dashboard();
  });
  const cvSlot = z.object({ variant: cvVariantSchema });
  app.put("/api/cvs/:variant", { bodyLimit: cvUploadLimit }, async (request) => {
    const { variant } = cvSlot.parse(request.params);
    const pdf = request.body;
    if (!Buffer.isBuffer(pdf) || !/^%PDF-[12]\.\d$/.test(pdf.subarray(0, 8).toString("ascii"))
        || !pdf.subarray(-1024).includes("%%EOF")) {
      throw new JobConflict("Choose a valid PDF file.", 400);
    }
    await workflow.store.saveCv(variant, pdf);
    return workflow.dashboard();
  });
  app.get("/api/cvs/:variant", async (request, reply) => {
    const { variant } = cvSlot.parse(request.params);
    const pdf = await workflow.store.readCv(variant);
    return reply.type("application/pdf").header("Content-Disposition", `attachment; filename="CV-${variant}.pdf"`).send(pdf);
  });
  app.put("/api/settings/primary-cv", async (request) => {
    const { variant } = z.object({ variant: cvVariantSchema.nullable() }).parse(request.body);
    await workflow.store.setPrimaryCv(variant);
    return workflow.dashboard();
  });
  app.get("/api/models", () => workflow.agent.models());
  app.post("/api/scans", async (request, reply) => {
    const { budget } = z.object({ budget: z.number().refine((value) => budgets.includes(value as Budget)) }).parse(request.body);
    await workflow.scan(budget as Budget);
    return reply.code(202).send(workflow.dashboard());
  });
  app.put("/api/settings", async (request) => {
    const settings = settingsSchema.parse(request.body);
    try { settings.searchUrl = cleanSearchUrl(settings.searchUrl); }
    catch (error) { throw new JobConflict((error as Error).message, 400); }
    await workflow.store.setSettings(settings);
    return workflow.dashboard();
  });
  app.get("/api/preferences", () => workflow.store.preferences());
  app.put("/api/preferences", async (request) => {
    const changes = z.strictObject({
      markdown: z.string().max(35_000).optional(),
      coverLetter: z.string().trim().min(1).max(25_000).optional(),
      profile: profileSchema.optional(),
    }).parse(request.body);
    if (changes.coverLetter) {
      try { coverTemplate(changes.coverLetter); }
      catch (error) { throw new JobConflict((error as Error).message, 400); }
    }
    await workflow.store.setPreferences(changes);
    return { git: workflow.store.gitStatus };
  });
  app.patch("/api/jobs/:id", async (request) => {
    const changes = jobEditSchema.parse(request.body);
    await workflow.store.updateJob(id(request), (job) => {
      if (!job.classifiedAt) throw new JobConflict("Classify the job before editing its review fields.");
      return { ...job, ...changes };
    }, { commit: "Edit JobFinder posting" });
    return workflow.dashboard();
  });
  app.post("/api/jobs/:id/swipe", async (request) => {
    const { decision } = z.object({ decision: z.enum(["not-interested", "to-apply"]) }).parse(request.body);
    await workflow.swipe(id(request), decision);
    return workflow.dashboard();
  });
  app.post("/api/jobs/:id/details", async (request) => {
    const { description } = z.object({ description: z.string().trim().min(1).max(25_000) }).parse(request.body);
    await workflow.addDetails(id(request), description);
    return workflow.dashboard();
  });
  app.post("/api/jobs/:id/applied", async (request) => {
    await workflow.markApplied(id(request));
    return workflow.dashboard();
  });
  app.put("/api/jobs/:id/application-status", async (request) => {
    const { status } = z.object({ status: applicationStatusSchema }).parse(request.body);
    await workflow.setApplicationStatus(id(request), status);
    return workflow.dashboard();
  });
  app.put("/api/jobs/:id/draft", async (request) => {
    const { coverLetter } = z.object({ coverLetter: z.string().max(35_000) }).parse(request.body);
    await workflow.saveDraft(id(request), coverLetter);
    return workflow.dashboard();
  });
  app.post("/api/jobs/:id/draft", async (request, reply) => {
    const options = z.object({
      questions: z.string().trim().min(1).max(12_000).optional(),
      cvOnly: z.boolean().optional(),
    }).parse(request.body);
    await workflow.queueDraft(id(request), options);
    return reply.code(202).send(workflow.dashboard());
  });
  app.post("/api/git/retry", async () => {
    await workflow.store.commit("Save JobFinder changes");
    return workflow.dashboard();
  });

  if (existsSync(webRoot)) {
    await app.register(fastifyStatic, { root: webRoot, wildcard: false, index: false });
    app.get("/", (_, reply) => reply.sendFile("index.html", { maxAge: 0 }));
  }
  let applicationStatusTimer: ReturnType<typeof setInterval> | undefined;
  app.addHook("onReady", async () => {
    await workflow.reconcileApplicationStatuses();
    applicationStatusTimer = setInterval(() => {
      void workflow.reconcileApplicationStatuses().catch((error: unknown) => {
        console.error("Could not update sent application statuses:", error instanceof Error ? error.message : error);
      });
    }, 60_000).unref();
  });
  app.addHook("onClose", async () => {
    clearInterval(applicationStatusTimer);
    await workflow.close();
  });
  workflow.wakeDrafts();
  return app;
}
