import { load, type CheerioAPI } from "cheerio";

const origin = "https://www.jobs.cz";
const removedParameters = /^(?:utm_.+|emailid|uhash|mhash|fbclid|gclid|page)$/i;

export function cleanSearchUrl(input: string): string {
  let url: URL;
  try { url = new URL(input.trim()); }
  catch { throw new Error("Enter a Jobs.cz search URL."); }
  if (!isJobsUrl(url) || !/^\/prace(?:\/[\p{L}\p{N}%_-]+)*\/?$/u.test(url.pathname)) {
    throw new Error("Use an HTTPS Jobs.cz search URL under /prace/.");
  }
  url.hostname = "www.jobs.cz";
  url.pathname = url.pathname.replace(/\/?$/, "/");
  url.hash = "";
  for (const key of [...url.searchParams.keys()]) {
    if (removedParameters.test(key)) url.searchParams.delete(key);
  }
  return url.href;
}

function isJobsUrl(url: URL, includeBeta = false) {
  const allowedHost = ["jobs.cz", "www.jobs.cz"].includes(url.hostname) || (includeBeta && url.hostname === "beta.jobs.cz");
  return url.protocol === "https:" && allowedHost
    && !url.port && !url.username && !url.password;
}

function safeLink(href: string | undefined, base: string): string | null {
  if (!href) return null;
  try {
    const url = new URL(href, base);
    return url.protocol === "https:" && !url.username && !url.password ? url.href : null;
  } catch { return null; }
}

function compact(value: string) {
  return value.replace(/\s+/g, " ").trim();
}

export interface Posting {
  id: string;
  url: string;
  position: string;
  company: string;
  location: string;
}

export interface Details {
  description: string;
  applicationUrl: string | null;
}

export interface Provider {
  search(url: string): Promise<{ postings: Posting[]; next: string | null }>;
  details(posting: Posting): Promise<Details>;
}

export function parseSearch(html: string, url: string) {
  const $ = load(html);
  const postings = new Map<string, Posting>();
  for (const element of $("[data-ad-id]")) {
    const marker = $(element);
    const container = marker.closest(".SearchResultCard, [data-testid='search-results-item'], article");
    const card = container.length ? container : marker;
    const id = marker.attr("data-ad-id") ?? "";
    if (!/^\d+$/.test(id)) continue;
    const link = card.find(`a[href*="/rpd/${id}"], a[href*="/${id}/"]`).first();
    const position = compact(card.find('h2, h3, [data-test-ad-title], [data-testid="job-title"]').first().text())
      || compact(link.text()) || compact(card.attr("data-ad-title") ?? "");
    if (!position) continue;
    const footer = card.find(".SearchResultCard__footerItem");
    const company = compact(card.find('[data-test-ad-company], [data-testid="job-company"], [class*="__company"]').first().text())
      || compact(card.attr("data-ad-company") ?? "") || compact(footer.eq(0).text());
    const location = compact(card.find('[data-test="serp-locality"], [data-test-ad-location], [data-testid="job-location"], [class*="__location"]').first().text())
      || compact(card.attr("data-ad-location") ?? "") || compact(footer.eq(1).text());
    postings.set(id, { id, position, company, location, url: `${origin}/rpd/${id}/` });
  }
  const visible = compact($("main, [data-testid='search-results-section-stack']").text() || $("body").text());
  if (postings.size === 0 && !/našli jsme 0 nabídek|nenašli jsme|žádné nabídky|žádnou nabídku/i.test(visible)) {
    throw new Error("Jobs.cz returned an unrecognized results page.");
  }
  const currentPage = Number(new URL(url).searchParams.get("page") || 1);
  const nextLink = $('a[rel="next"]').first().attr("href")
    ?? $(`a[data-testid="cyborg-pagination-item-link-${currentPage + 1}"]`).first().attr("href")
    ?? $("[class*='Pagination'] a[href], a[class*='Pagination'][href]").filter((_, element) => {
      const href = safeLink($(element).attr("href"), url);
      return href !== null && Number(new URL(href).searchParams.get("page")) === currentPage + 1;
    }).first().attr("href");
  const next = safeLink(nextLink, url);
  if (next && (!isJobsUrl(new URL(next)) || !new URL(next).pathname.startsWith("/prace/"))) {
    throw new Error("Jobs.cz returned an unexpected pagination link.");
  }
  if (next) {
    const clean = new URL(cleanSearchUrl(next));
    clean.searchParams.set("page", String(currentPage + 1));
    return { postings: [...postings.values()], next: clean.href };
  }
  return { postings: [...postings.values()], next: null };
}

function jobPosting(value: unknown): Record<string, unknown> | undefined {
  if (Array.isArray(value)) {
    for (const item of value) {
      const match = jobPosting(item);
      if (match) return match;
    }
  } else if (value && typeof value === "object") {
    const object = value as Record<string, unknown>;
    if ([object["@type"]].flat().includes("JobPosting")) return object;
    return jobPosting(object["@graph"]);
  }
}

function descriptionText(html: string) {
  const $ = load(html);
  $("script, style, noscript").remove();
  $("br").replaceWith("\n");
  $("p, li, div, section, h1, h2, h3").append("\n");
  return $("body").text().split("\n").map(compact).filter(Boolean).join("\n").slice(0, 25_000);
}

function findDescription($: CheerioAPI) {
  for (const script of $('script[type="application/ld+json"]')) {
    try {
      const value = jobPosting(JSON.parse($(script).text()));
      if (typeof value?.description === "string" && value.description.trim()) return value.description;
    } catch { /* Other structured data can be malformed independently of the ad. */ }
  }
  return $('[itemprop="description"], [data-test="jd-body-richtext"], [data-testid="job-description"], [data-testid="job-ad-content"], [class*="JobAdContent"], [class*="_RichContent"], .jobad__body, .RichText').first().html() ?? "";
}

export function parseDetails(html: string, url: string): Details {
  const $ = load(html);
  if (/access denied|request blocked|too many requests|just a moment/i.test($("title").text())) {
    throw new Error("Jobs.cz blocked the posting request. Try again later.");
  }
  const apply = $('a[href]').filter((_, element) => {
    const link = $(element);
    return /^(odpovědět|mám zájem|apply(?: now)?)[.!]?$/iu.test(compact(link.text()))
      || /application|odpoved/i.test(link.attr("data-testid") ?? "");
  }).first().attr("href");
  return { description: descriptionText(findDescription($)), applicationUrl: safeLink(apply, url) };
}

export class JobsCz implements Provider {
  private lastRequest = 0;

  private async request(startUrl: string, listing: boolean) {
    let url = startUrl;
    for (let redirects = 0; redirects < 5; redirects++) {
      const wait = this.lastRequest + 1000 - Date.now();
      if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
      this.lastRequest = Date.now();
      const response = await fetch(url, {
        redirect: "manual", signal: AbortSignal.timeout(15_000),
        headers: { accept: "text/html", "user-agent": "JobFinder/1.0 (local job search)" },
      }).catch(() => { throw new Error("Jobs.cz could not be reached. Try again later."); });
      if ([301, 302, 303, 307, 308].includes(response.status)) {
        await response.body?.cancel();
        const next = safeLink(response.headers.get("location") ?? undefined, url);
        if (next && !isJobsUrl(new URL(next), !listing) && !listing) return { url: next, html: "" };
        if (!next || !isJobsUrl(new URL(next), !listing)) throw new Error("Jobs.cz redirected to an unexpected page.");
        url = next;
        continue;
      }
      if (response.status === 404 || response.status === 410) {
        await response.body?.cancel();
        if (!listing) return { url, html: "" };
      }
      if (!response.ok) {
        await response.body?.cancel();
        throw new Error(`Jobs.cz returned HTTP ${response.status}. Try again later.`);
      }
      return { html: await response.text(), url };
    }
    throw new Error("Jobs.cz returned too many redirects.");
  }

  async search(url: string) {
    const page = await this.request(url, true);
    return parseSearch(page.html, page.url);
  }

  async details(posting: Posting) {
    const page = await this.request(posting.url, false);
    if (!page.html) return { description: "", applicationUrl: page.url === posting.url ? null : page.url };
    return parseDetails(page.html, page.url);
  }
}
