// A draft's page (FUG-0019, D-463), asked for with a link that nobody made:
// it says so in Overture's own 404 page, whose headers keep it out of every
// cache and search engine and let nothing run on it. No draft is made or
// read, so what a real link shows is checked by the Owner
// (development/runbooks/deploy.md). Read-only, on staging and production.
import { fail, pass } from "../fermata/scenarios.mjs";
import { ASK_FOR_MS, CLOCK, PAUSE_MS } from "./home.mjs";

/** In a secret's form, 43 characters of base64url, so Fugue is asked. Real ones are 256 random bits. */
export const NO_SUCH_DRAFT = `/draft/${"live-check-no-such-draft".padEnd(43, "-")}`;

/** Overture's words, as its renderer writes them. */
const NO_LINK = "This link doesn&#39;t work";
const PAUSED = "Paused by the owner.";

/** What the answer's headers must say, and the words for one that doesn't. */
const HEADERS = [
  ["cache-control", /^(?=.*\bno-store\b)(?=.*\bno-transform\b)/, "may be kept or changed on its way (Cache-Control)"],
  ["x-robots-tag", /\bnoindex\b/, "doesn't tell search engines to stay away (X-Robots-Tag)"],
  ["content-security-policy", /script-src 'none'/, "may run a script (Content-Security-Policy)"],
  ["content-security-policy", /frame-ancestors 'none'/, "may be framed (Content-Security-Policy)"],
  ["referrer-policy", /^no-referrer$/, "sends its address on (Referrer-Policy)"],
];

/** What Cloudflare says of an answer that its cache had no part in; it often says nothing. */
const UNCACHED = [undefined, null, "", "DYNAMIC", "BYPASS", "NONE"];

/** What is wrong with the answer to a link that nobody made, or null. */
export function draftProblem(res) {
  if (res.status !== 404) return `answered ${res.status}`;
  if (!res.body.includes(NO_LINK)) return "answered 404, but not with the draft page's own words";
  const wrong = HEADERS.filter(([name, want]) => !want.test(res.header(name) ?? "")).map(([, , why]) => why);
  if (!UNCACHED.includes(res.header("cf-cache-status")) || (res.header("age") ?? "") !== "") wrong.push("came through a cache");
  return wrong.length === 0 ? null : `answered 404, but it ${wrong.join(", and ")}`;
}

/**
 * Whether a wrong answer is final (FU-1073): a page or a redirect where a 404 belongs, or the draft page's own 404
 * without its protections. An answer that only lacks the page's words may be the version before a deploy.
 */
const isFinal = (res) => res.status < 400 || (res.status === 404 && res.body.includes(NO_LINK));

/**
 * Asks for a link that nobody made, with `options` (Access on staging). A gateway or a Fugue that was asleep answers
 * 503 for a while, so that is asked again; while the site is paused there is no more to check.
 */
export async function checkDraft(ctx, options = {}, { now, sleep } = CLOCK) {
  const end = now() + ASK_FOR_MS;
  const ask = () => ctx.http.request(ctx.url(NO_SUCH_DRAFT), options);
  let res = await ask();
  while (res.status === 503 && !res.body.includes(PAUSED) && now() < end) {
    await sleep(PAUSE_MS);
    res = await ask();
  }
  if (res.status === 503 && res.body.includes(PAUSED)) return pass("the site is paused, so no draft link was checked");
  const problem = draftProblem(res);
  return problem === null ? pass("a draft link that nobody made got the draft page's own 404, which nothing keeps") : { ...fail(`a draft link that nobody made ${problem}`), ...(isFinal(res) ? { final: true } : {}) };
}
