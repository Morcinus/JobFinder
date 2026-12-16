import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { cleanSearchUrl, parseDetails, parseSearch } from "../src/server/jobs-cz";
import { coverTemplate } from "../src/server/templates";
import { fixtureJob } from "./harness";

const searchUrl = "https://www.jobs.cz/prace/praha/?q%5B%5D=Backend&q%5B%5D=Vývojář";
const fixture = (name: string) => readFile(new URL(`./fixtures/${name}`, import.meta.url), "utf8");

test("cleans alert metadata without losing repeated search filters", () => {
  const result = cleanSearchUrl(searchUrl + "&locality%5Bradius%5D=0&rps=375&uhash=x&mhash=y&emailId=z&utm_source=jobs&page=2#fragment");
  const url = new URL(result);
  assert.deepEqual(url.searchParams.getAll("q[]"), ["Backend", "Vývojář"]);
  assert.deepEqual([...new Set(url.searchParams.keys())], ["q[]", "locality[radius]", "rps"]);
  assert.equal(url.hash, "");
  for (const invalid of ["http://www.jobs.cz/prace/", "https://evil.example/prace/", "https://www.jobs.cz/api/", "https://a@www.jobs.cz/prace/"]) {
    assert.throws(() => cleanSearchUrl(invalid), /Jobs.cz search URL/);
  }
});

test("parses canonical posting IDs and follows the provider's rewritten search filters", async () => {
  const result = parseSearch(await fixture("jobs-page-1.html"), searchUrl);
  assert.deepEqual(result.postings[0], {
    id: "101", position: "Backend Developer", company: "Northwind", location: "Praha",
    url: "https://www.jobs.cz/rpd/101/",
  });
  assert.deepEqual(new URL(result.next!).searchParams.getAll("keywords[]"), ["Backend Developer", "Software Engineer"]);
  assert.equal(new URL(result.next!).searchParams.get("page"), "2");
});

test("distinguishes known empty results from a changed or blocked page", () => {
  assert.deepEqual(parseSearch("<main>Nenašli jsme žádné nabídky.</main>", searchUrl), { postings: [], next: null });
  assert.throws(() => parseSearch("<main>Access denied</main>", searchUrl), /unrecognized results page/);
});

test("reads job description and application URL without retaining HTML", async () => {
  const details = parseDetails(await fixture("job-detail.html"), "https://www.jobs.cz/rpd/101/");
  assert.equal(details.description, "Build APIs in .NET and React.\nHybrid work in Prague.");
  assert.equal(details.applicationUrl, "https://www.jobs.cz/odpovedni-formular/?id=101");
});

test("reads both Jobs.cz rich-text layouts", () => {
  const description = "<p>Backend work.</p><ul><li>Hybrid work</li></ul>";
  for (const selector of ['data-test="jd-body-richtext"', 'class="x4bk_RichContent"']) {
    assert.equal(parseDetails(`<div ${selector}>${description}</div>`, "https://www.jobs.cz/rpd/101/").description,
      "Backend work.\nHybrid work");
  }
});

test("renders choices and optional text while preserving the original template prose", () => {
  const template = coverTemplate("Dobrý den, {{company}}. {{choose: A | B}} {{optional: Extra.}} {{tailor: Explain fit.}}");
  assert.equal(template.render(fixtureJob("1", "Developer"), [
    { slot: 0, choice: 1, text: "" }, { slot: 1, choice: 0, text: "" }, { slot: 2, choice: 0, text: "Fit." },
  ]), "Dobrý den, Fixture company. B  Fit.");
  assert.throws(() => template.render(fixtureJob("1", "Developer"), []), /every template choice/);
  assert.throws(() => coverTemplate("{{choose: A}}"), /two or more choices/);
});
