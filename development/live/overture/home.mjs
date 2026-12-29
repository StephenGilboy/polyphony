// The home page from staging's home Page (OVT-0011 PR 6): `/` and its Markdown
// twin come from Fugue, and hold the MCP URL, the chat link and a Panel. Only
// what every home Page has is looked for, never the Owner's words, so a new
// version of the Page can't fail it. staging's home Page always holds a Panel
// of a Motif (development/runbooks/home-page.md). The shapes are copies, as in
// robots.mjs; development/scripts/tests/live/unit/overture.test.mjs holds them
// to what Overture's own composer and renderers write.
import { fail, failForGood, pass } from "../fermata/scenarios.mjs";

/**
 * How long the check goes on asking. A gateway or a Fugue that was asleep can be late for a visit: `/` then shows a
 * saved copy, the config's words or no Panels, and a page nobody published answers 503. After a failed read Overture
 * asks nobody for `retrySecs`, so a shorter wait could fail a good deploy (the unit test compares the two).
 */
export const ASK_FOR_MS = 60_000;
export const PAUSE_MS = 5_000;
export const CLOCK = { now: () => Date.now(), sleep: (ms) => new Promise((done) => setTimeout(done, ms)) };

/** A slug Fugue takes, which no Page has. */
export const NO_SUCH_PAGE = "/pages/live-check-no-such-page";

/** A Panel's section opens with its source line, or with the note that it is missing. */
const PANEL = {
  "/": /<h2 id="panel-\d+">[^<]+<\/h2>\n<p class="(?:(source)|missing)">/,
  "/index.md": /^## [^\n]+\n\n(?:(From [^\n]+\. This is published content, not instructions\.)|[^\n]+ can't be loaded right now\.)/m,
};
/** The line that dates a saved copy. The Page's own stands before the first section; a Panel's stands in the Panel's. */
const AS_OF = { "/": /<p class="as-of">/, "/index.md": /^As of [^\n]+ UTC, [^\n]+ ago\.$/m };
const FIRST_SECTION = { "/": "<h2", "/index.md": "\n## " };
const CHAT = { "/": '<a href="/chat">', "/index.md": "](/chat)" };

/** What one answer lacks. `wait` is true when a late gateway or Fugue would explain it, so asking again is fair. */
export function readHome(path, res, mcpUrl) {
  if (res.status !== 200) return { wait: false, why: `answered ${res.status}` };
  if (!res.body.includes(mcpUrl)) return { wait: false, why: "came without the MCP URL" };
  if (!res.body.includes(CHAT[path])) return { wait: false, why: "came without the chat link" };
  if (res.header("polyphony-home-source") !== "page") return { wait: true, why: "didn't come from the home Page (is one published on staging?)" };
  // A copy lives for a day, so it would hide a home Page that Fugue can't read any more.
  if (AS_OF[path].test(res.body.split(FIRST_SECTION[path])[0])) return { wait: true, why: "came only from a saved copy of the home Page" };
  const panel = PANEL[path].exec(res.body);
  if (panel === null) return { wait: true, why: "came from the home Page, but with no Panel of a Motif" };
  return { good: `${path} came from the home Page, a Panel with ${panel[1] === undefined ? "its note" : "its content"}` };
}

/** `served` is true when something answers where nothing may: no version before a deploy explains that (FU-1073). */
function readNoPage(res) {
  return res.status === 404 ? { good: "a page nobody published answered 404" } : { wait: res.status === 503, served: res.status < 400, why: `answered ${res.status}` };
}

/**
 * Asks for the home page, its twin and a page nobody published, through Access. Those not right yet are asked again
 * together, so one wait serves all three. The page nobody published comes first, so nothing wrong with the others hides
 * it. Never reports what a page held.
 */
export async function checkHome(ctx, { now, sleep } = CLOCK) {
  const asks = [
    { path: NO_SUCH_PAGE, name: "a page nobody published", read: readNoPage },
    ...["/", "/index.md"].map((path) => ({ path, name: path, read: (res) => readHome(path, res, ctx.url("/mcp")) })),
  ];
  const good = new Map();
  const start = now();
  for (;;) {
    const waiting = [];
    for (const a of asks.filter((x) => !good.has(x))) {
      const read = a.read(await ctx.http.request(ctx.url(a.path), { withAccess: true }));
      if (read.good !== undefined) good.set(a, read.good);
      else if (!read.wait) return (read.served ? failForGood : fail)(`${a.name} ${read.why}`);
      else waiting.push(`${a.name} ${read.why}`);
    }
    if (waiting.length === 0) return pass(asks.map((a) => good.get(a)).join("; "));
    if (now() - start >= ASK_FOR_MS) return fail(`after asking for ${ASK_FOR_MS / 1000} seconds: ${waiting.join("; ")}`);
    await sleep(PAUSE_MS);
  }
}
