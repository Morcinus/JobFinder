import assert from "node:assert/strict";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { After, AfterAll, Before, BeforeAll, Given, Then, When, World, setDefaultTimeout, setWorldConstructor } from "@cucumber/cucumber";
import { chromium, type Browser, type BrowserContext, type Page } from "playwright";
import { applicationStatuses, applicationStatusLabels, cvLabels, cvVariantSchema, type CvVariant } from "../src/shared/domain";
import { fixtureJob, Harness, testRepository } from "./harness";

class JobWorld extends World {
  harness!: Harness;
  context!: BrowserContext;
  page!: Page;
  pdfs = new Map<CvVariant, Buffer>();
}

setDefaultTimeout(25_000);
setWorldConstructor(JobWorld);
let browser: Browser;
BeforeAll(async () => { browser = await chromium.launch(); });
AfterAll(async () => { await browser?.close(); });

Before(async function (this: JobWorld) {
  this.harness = new Harness(await testRepository());
  await this.harness.open();
  this.context = await browser.newContext();
  this.page = await this.context.newPage();
});
After(async function (this: JobWorld) {
  await this.context?.close();
  await this.harness?.close();
  await this.harness?.repo.clean();
});

async function open(world: JobWorld) {
  if (!world.page.url().startsWith(world.harness.url)) await world.page.goto(world.harness.url);
}
async function scan(world: JobWorld, count = 25) {
  await open(world);
  await world.page.getByLabel("Classification limit").selectOption(String(count));
  await world.page.locator("header").getByRole("button", { name: "Scan jobs", exact: true }).click();
}

Given("the backlog contains {int} posting(s)", async function (this: JobWorld, count: number) {
  await this.harness.backlog(count);
});
Given("the second result page is rate limited", function (this: JobWorld) {
  this.harness.limitPageTwo = true;
});
Given("a scan was interrupted before shutdown", async function (this: JobWorld) {
  await this.harness.interrupt();
});
When("I reopen JobFinder", async function (this: JobWorld) {
  await this.harness.open();
  await open(this);
});
When("I scan for {int} jobs", async function (this: JobWorld, count: number) { await scan(this, count); });
Then("the scan should finish", async function (this: JobWorld) {
  await this.page.getByText("Scan complete", { exact: true }).waitFor();
});
Then("the scan should stop with {string}", async function (this: JobWorld, reason: string) {
  const alert = this.page.getByRole("alert").filter({ hasText: "Scan stopped" });
  await alert.getByText(reason, { exact: false }).waitFor();
});
Then("the backlog should be classified before Jobs.cz is contacted", function (this: JobWorld) {
  assert.deepEqual(this.harness.events.slice(0, 2), ["classify:Backlog 1", "search:1"]);
});
Then("{int} postings should be downloaded and {int} should be ready", async function (this: JobWorld, total: number, ready: number) {
  await this.page.locator(".header-counts").getByText(`${total} downloaded`).waitFor();
  await this.page.getByText(`${ready} ready to review`, { exact: true }).waitFor();
});
Then("the provider should use the result page's next link without refetching duplicate details", function (this: JobWorld) {
  assert.deepEqual(this.harness.detailsFetched, ["101", "102", "103", "104"]);
  const url = new URL(this.harness.nextRequest!);
  assert.deepEqual(url.searchParams.getAll("keywords[]"), ["Backend Developer", "Software Engineer"]);
  assert.equal(url.searchParams.get("page"), "2");
});
When("I paste a description for the posting that needs details", async function (this: JobWorld) {
  await this.page.locator(".details-queue summary").click();
  await this.page.getByLabel("Posting description").fill("Develop software in Prague with C#.");
  await this.page.getByRole("button", { name: "Queue for next scan" }).click();
  await this.page.locator(".details-queue").waitFor({ state: "hidden" });
});
Then("Jobs.cz should not have been contacted", function (this: JobWorld) {
  assert.equal(this.harness.events.some((event) => event.startsWith("search:")), false);
  assert.equal(this.harness.store.scan.attempted, 25);
});
When("the rate limit is lifted and I scan again", async function (this: JobWorld) {
  this.harness.limitPageTwo = false;
  await scan(this);
});

Given("the daily goals are {int} application(s) and {int} swipes", async function (this: JobWorld, applications: number, swipes: number) {
  await this.harness.store.setSettings({ ...this.harness.store.settings, dailyApplications: applications, dailySwipes: swipes });
});
Given("I have a classified review card", async function (this: JobWorld) {
  await this.harness.store.addJob(fixtureJob("901", "Classified fixture", true), "A software engineering role.");
});
Given("Jobs.cz is waiting on a response", function (this: JobWorld) {
  this.harness.gate = new Promise((resolve) => { this.harness.release = resolve; });
});
When("Jobs.cz responds", function (this: JobWorld) { this.harness.release?.(); });
Then("I should see the {string} review card", async function (this: JobWorld, title: string) {
  await this.page.locator(".job-card").getByRole("heading", { name: title, exact: true }).waitFor();
});
When("I change the card rank to B", async function (this: JobWorld) {
  await this.page.getByRole("button", { name: "Edit job" }).click();
  await this.page.getByLabel("Rank", { exact: true }).selectOption("B");
  await this.page.getByRole("button", { name: "Save changes" }).click();
  await this.page.locator(".rank-B").filter({ hasText: "Great company" }).waitFor();
});
When("I choose {string} on the card", async function (this: JobWorld, decision: string) {
  await this.page.getByRole("button", { name: decision, exact: true }).click();
});
When("I open Job Applying manually", async function (this: JobWorld) {
  await open(this);
  await this.page.getByRole("button", { name: "Job Applying", exact: true }).click();
});
Then("I should see the application draft for {string}", async function (this: JobWorld, title: string) {
  await this.page.locator(".application-card").getByRole("heading", { name: title, exact: true }).waitFor();
  await this.page.getByRole("button", { name: "Copy letter" }).waitFor();
  await this.page.waitForFunction(() => (document.querySelector('[aria-label="Cover letter draft"]') as HTMLTextAreaElement)?.value.includes("Zaujala mě"));
});
When("I ask Codex to answer {string}", async function (this: JobWorld, question: string) {
  await this.page.getByLabel("Employer questions").fill(question);
  await this.page.getByRole("button", { name: "Prepare answers" }).click();
});
Then("I should see a copyable answer", async function (this: JobWorld) {
  await this.page.getByText("I can discuss a start date.", { exact: true }).waitFor();
  await this.context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await this.page.getByRole("button", { name: "Copy", exact: true }).click();
  await this.page.getByRole("button", { name: "Copied", exact: true }).waitFor();
  assert.equal(await this.page.evaluate(() => navigator.clipboard.readText()), "I can discuss a start date.");
});
When("I mark the application as applied", async function (this: JobWorld) {
  await this.page.getByRole("button", { name: "Mark applied" }).click();
});
When("I drag the card {word}", async function (this: JobWorld, direction: string) {
  assert.ok(direction === "left" || direction === "right");
  await this.page.getByRole("button", { name: "To apply", exact: true })
    .and(this.page.locator("button:enabled")).waitFor();
  const handle = this.page.locator(".drag-handle");
  const box = await handle.boundingBox();
  assert.ok(box);
  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2;
  await this.page.mouse.move(x, y);
  await this.page.mouse.down();
  await this.page.mouse.move(x + (direction === "left" ? -125 : 125), y, { steps: 8 });
  await this.page.mouse.up();
});
Then("I should see {string}", async function (this: JobWorld, text: string) {
  await this.page.getByText(text, { exact: false }).first().waitFor();
});
Then("the progress should be {int} application(s) and {int} swipe(s) today", async function (this: JobWorld, applied: number, swiped: number) {
  await this.page.waitForFunction(([expectedApplied, expectedSwiped]) =>
    (document.querySelector('[aria-label="Daily applications progress"]') as HTMLProgressElement)?.value === expectedApplied
    && (document.querySelector('[aria-label="Daily swipes progress"]') as HTMLProgressElement)?.value === expectedSwiped,
  [applied, swiped]);
});
When("the clock rolls over to the next day", function (this: JobWorld) {
  this.harness.clock = new Date("2026-12-16T23:05:00Z");
});

Given("another file is staged in Git", async function (this: JobWorld) {
  await writeFile(join(this.harness.repo.root, "unrelated.txt"), "Unrelated change\n");
  await this.harness.repo.git("add", "unrelated.txt");
});
Given("the preferences file already has staged changes", async function (this: JobWorld) {
  await writeFile(join(this.harness.repo.root, "config/preferences.json"), '{"markdown":"Staged preference."}\n');
  await this.harness.repo.git("add", "config/preferences.json");
});
When("I save a tracked Jobs.cz search URL in Settings", async function (this: JobWorld) {
  await open(this);
  await this.page.getByRole("button", { name: "Settings", exact: true }).click();
  await this.page.getByLabel("Jobs.cz search URL").fill("https://www.jobs.cz/prace/praha/?q%5B%5D=Backend&q%5B%5D=Vývojář&rps=375&locality%5Bradius%5D=0&emailId=private&uhash=private&mhash=private&utm_source=test&page=5");
  await this.page.getByRole("button", { name: "Save settings" }).click();
  await this.page.getByText("Settings saved.", { exact: true }).waitFor();
});
Then("the saved URL should retain the search filters", function (this: JobWorld) {
  const url = new URL(this.harness.store.settings.searchUrl);
  assert.equal(url.pathname, "/prace/praha/");
  assert.deepEqual(url.searchParams.getAll("q[]"), ["Backend", "Vývojář"]);
  assert.equal(url.searchParams.get("rps"), "375");
  assert.equal(url.searchParams.get("locality[radius]"), "0");
  assert.deepEqual([...new Set(url.searchParams.keys())], ["q[]", "rps", "locality[radius]"]);
});

async function preferences(world: JobWorld) {
  await open(world);
  await world.page.getByRole("button", { name: "Settings", exact: true }).click();
  await world.page.getByLabel("Preferences Markdown").fill("# Prefer backend and TypeScript");
  await world.page.getByRole("button", { name: "Save preferences" }).click();
  await world.page.getByText("Preferences saved.", { exact: true }).waitFor();
}
When("I save my Markdown preferences", async function (this: JobWorld) { await preferences(this); });
When("I save my Markdown preferences and cover letter", async function (this: JobWorld) {
  await preferences(this);
  await this.page.getByLabel("Cover letter Markdown").fill("Dobrý den, {{company}}. {{choose: A | B}}");
  await this.page.getByRole("button", { name: "Save template" }).click();
  await this.page.getByText("Cover letter template saved.", { exact: true }).waitFor();
});
When("I save a private email address", async function (this: JobWorld) {
  await this.page.getByLabel("Email", { exact: true }).fill("private@example.com");
  await this.page.getByRole("button", { name: "Save private profile" }).click();
  await this.page.getByText("Private profile saved.", { exact: true }).waitFor();
});
Then("Git should contain the preferences and cover letter edits", async function (this: JobWorld) {
  assert.match(await this.harness.repo.git("show", "HEAD:config/cover-letter.md"), /Dobrý den, \{\{company\}\}/);
  assert.match(await this.harness.repo.git("show", "HEAD:config/preferences.json"), /Prefer backend and TypeScript/);
});
Then("Git should retain only the other staged file", async function (this: JobWorld) {
  assert.equal(await this.harness.repo.git("diff", "--cached", "--name-only"), "unrelated.txt");
});
Then("the private email should stay out of tracked data", async function (this: JobWorld) {
  assert.match(await readFile(join(this.harness.repo.root, ".private/profile.json"), "utf8"), /private@example\.com/);
  assert.doesNotMatch(await this.harness.repo.git("show", "HEAD:data/jobs.json", "HEAD:config/preferences.json"), /private@example\.com/);
  assert.doesNotMatch(await this.harness.repo.git("ls-files"), /\.private/);
});
When("I clear the staged preferences and retry the commit", async function (this: JobWorld) {
  await this.harness.repo.git("restore", "--staged", "--", "config/preferences.json");
  await this.page.getByRole("button", { name: "Retry commit" }).click();
  await this.page.getByText("Git commit pending", { exact: false }).waitFor({ state: "hidden" });
});
Then("Git should contain the preferences edit", async function (this: JobWorld) {
  assert.match(await this.harness.repo.git("show", "HEAD:config/preferences.json"), /Prefer backend and TypeScript/);
});

When("I upload the {string} CV with the text {string}", async function (this: JobWorld, slot: string, text: string) {
  const variant = cvVariantSchema.parse(slot);
  const document = await this.context.newPage();
  let pdf: Buffer;
  try {
    await document.setContent("<h1></h1>");
    await document.locator("h1").evaluate((heading, value) => { heading.textContent = value; }, text);
    pdf = await document.pdf({ format: "A4" });
  } finally { await document.close(); }
  this.pdfs.set(variant, pdf);
  await open(this);
  await this.page.getByRole("button", { name: "Settings", exact: true }).click();
  const response = this.page.waitForResponse((response) =>
    response.url().endsWith(`/api/cvs/${variant}`) && response.request().method() === "PUT");
  await this.page.getByLabel(`Upload ${cvLabels[variant]} CV`).setInputFiles({
    name: `test-${variant}.pdf`, mimeType: "application/pdf", buffer: pdf,
  });
  assert.equal((await response).status(), 200);
  await this.page.getByRole("group", { name: cvLabels[variant] }).getByText("PDF uploaded", { exact: true }).waitFor();
});
When("I set {string} as my primary CV", async function (this: JobWorld, slot: string) {
  const response = this.page.waitForResponse((response) =>
    response.url().endsWith("/api/settings/primary-cv") && response.request().method() === "PUT");
  await this.page.getByLabel("Primary CV", { exact: true }).selectOption(slot);
  assert.equal((await response).status(), 200);
});
When("I return to Today", async function (this: JobWorld) {
  await this.page.getByRole("button", { name: "Today", exact: true }).click();
});
When("I restart JobFinder", async function (this: JobWorld) {
  await this.harness.close();
  await this.harness.open();
  await open(this);
});
Then("the recommended CV should be {string} and downloadable", async function (this: JobWorld, slot: string) {
  const variant = cvVariantSchema.parse(slot);
  const panel = this.page.getByRole("region", { name: "Recommended CV" });
  await panel.getByText(cvLabels[variant], { exact: true }).waitFor();
  const downloading = this.page.waitForEvent("download");
  await panel.getByRole("link", { name: "Download CV", exact: true }).click();
  const download = await downloading;
  assert.equal(download.suggestedFilename(), `CV-${variant}.pdf`);
  assert.deepEqual(await readFile(await download.path()), this.pdfs.get(variant));
  assert.doesNotMatch(await this.harness.repo.git("ls-files"), /\.pdf|\.private\//);
});
Then("the recommended CV should be {string} and missing", async function (this: JobWorld, slot: string) {
  const panel = this.page.getByRole("region", { name: "Recommended CV" });
  await panel.getByText(cvLabels[cvVariantSchema.parse(slot)], { exact: true }).waitFor();
  await panel.getByText("No PDF uploaded for this version.", { exact: false }).waitFor();
  assert.equal(await panel.getByRole("link", { name: "Download CV" }).count(), 0);
});
Then("Codex should receive {string} for ranking and the cover letter", function (this: JobWorld, experience: string) {
  for (const task of ["classification", "letter"]) {
    const prompts = this.harness.cvContexts.filter((entry) => entry.task === task);
    assert.ok(prompts.length);
    for (const { text } of prompts) {
      assert.ok(text.includes(experience));
      assert.doesNotMatch(text, /Original profile|Backend application PDF/);
    }
  }
});
Given("an existing application draft has no CV recommendation", async function (this: JobWorld) {
  const job = fixtureJob("901", "Existing backend job", true);
  await this.harness.store.addJob({ ...job, status: "to-apply" }, "Maintain APIs and background services.");
  await this.harness.store.updateDraft(job.id, (draft) => ({ ...draft, status: "ready", coverLetter: "Existing cover letter." }));
});
Then("the existing cover letter should be preserved", async function (this: JobWorld) {
  assert.equal(await this.page.getByLabel("Cover letter draft").inputValue(), "Existing cover letter.");
});

Given("a backend application is ready to submit", async function (this: JobWorld) {
  const job = fixtureJob("901", "Backend opening", true);
  await this.harness.store.addJob({ ...job, status: "to-apply", swipedAt: this.harness.clock.toISOString() }, "A backend role.");
});
Given("sent applications include recent and overdue legacy records and an older active interview", async function (this: JobWorld) {
  const now = this.harness.clock.getTime();
  for (const [id, position, hours, status] of [
    ["901", "Recent submission", 335, "applied"],
    ["902", "Overdue submission", 400, "applied"],
    ["903", "Ongoing interview", 500, "active"],
  ] as const) {
    const appliedAt = new Date(now - hours * 60 * 60 * 1000).toISOString();
    await this.harness.store.addJob({ ...fixtureJob(id, position, true), status, appliedAt }, "");
  }
});
When("I open the Applications tab", async function (this: JobWorld) {
  await open(this);
  await this.page.getByRole("button", { name: "Applications", exact: true }).click();
});
Then("the header should show {int} application(s) waiting for a reply", async function (this: JobWorld, count: number) {
  await this.page.locator(".header-counts").getByText(`${count} waiting for reply`, { exact: true }).waitFor();
});
Then("{string} should be listed under {string}", async function (this: JobWorld, title: string, label: string) {
  await this.page.getByRole("region", { name: label, exact: true }).getByRole("heading", { name: title, exact: true }).waitFor();
});
When("I move {string} from {string} to {string}", async function (this: JobWorld, title: string, from: string, to: string) {
  const row = this.page.getByRole("region", { name: from, exact: true }).getByRole("listitem").filter({
    has: this.page.getByRole("heading", { name: title, exact: true }),
  });
  await row.getByRole("combobox").selectOption({ label: to });
});
When("one hour passes", function (this: JobWorld) {
  this.harness.clock = new Date(this.harness.clock.getTime() + 60 * 60 * 1000);
});
Then("{string} should be saved in Git as {string}", async function (this: JobWorld, title: string, label: string) {
  const { jobs } = JSON.parse(await this.harness.repo.git("show", "HEAD:data/jobs.json")) as {
    jobs: Record<string, { position: string; status: string }>;
  };
  const status = applicationStatuses.find((value) => applicationStatusLabels[value] === label);
  assert.ok(status);
  assert.equal(Object.values(jobs).find((job) => job.position === title)?.status, status);
});
