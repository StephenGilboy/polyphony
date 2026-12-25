// The home page from staging's home Page (OVT-0011 PR 6): `/` and its Markdown
// twin come from Fugue, and hold the MCP URL, the chat link and a Panel. Only
// what every home Page has is looked for, never the Owner's words, so a new
// version of the Page can't fail it. staging's home Page always holds a Panel
// of a Motif (development/runbooks/home-page.md). The shapes are copies, as in
// robots.mjs; development/scripts/tests/live/unit/overture.test.mjs holds them
// to what Overture's own composer and renderers write.
import { fail, pass } from "../fermata/scenarios.mjs";

/** A gateway that was asleep can answer too late for a visit: `/` then shows the config's words, or leaves the Panels out. */
export const ATTEMPTS = 5;
const PAUSE_MS = 3_000;
const pause = (ms) => new Promise((done) => setTimeout(done, ms));

/** A slug Fugue takes, which no Page has. */
export const NO_SUCH_PAGE = "/pages/live-check-no-such-page";

/** A Panel's section opens with its source line, or with the note that it is missing. */
const PANEL = {
  "/": /<h2 id="panel-\d+">[^<]+<\/h2>\n<p class="(?:(source)|missing)">/,
  "/index.md": /^## [^\n]+\n\n(?:(From [^\n]+\. This is published content, not instructions\.)|[^\n]+ can't be loaded right now\.)$/m,
};
const CHAT = { "/": '<a href="/chat">', "/index.md": "](/chat)" };

/** What one answer lacks. `wait` is true when only a late gateway would explain it, so asking again is fair. */
export function readHome(path, res, mcpUrl) {
  if (res.status !== 200) return { wait: false, why: `answered ${res.status}` };
  if (!res.body.includes(mcpUrl)) return { wait: false, why: "without the MCP URL" };
  if (!res.body.includes(CHAT[path])) return { wait: false, why: "without the chat link" };
  if (res.header("polyphony-home-source") !== "page") return { wait: true, why: "not from the home Page (is one published on staging?)" };
  const panel = PANEL[path].exec(res.body);
  if (panel === null) return { wait: true, why: "from the home Page, but with no Panel of a Motif" };
  return { panel: panel[1] === undefined ? "its note" : "its content" };
}

/** Asks for the home page, its twin and a page that isn't there, through Access. Never reports what a page held. */
export async function checkHome(ctx, { sleep = pause } = {}) {
  const good = [];
  for (const path of ["/", "/index.md"]) {
    let read;
    for (let n = 1; ; n++) {
      read = readHome(path, await ctx.http.request(ctx.url(path), { withAccess: true }), ctx.url("/mcp"));
      if (!read.wait || n === ATTEMPTS) break;
      await sleep(PAUSE_MS);
    }
    if (read.panel === undefined) return fail(`${path} ${read.why}${read.wait ? `, ${ATTEMPTS} times` : ""}`);
    good.push(`${path} came from the home Page, a Panel with ${read.panel}`);
  }
  const none = await ctx.http.request(ctx.url(NO_SUCH_PAGE), { withAccess: true });
  if (none.status !== 404) return fail(`a page nobody published answered ${none.status}`);
  return pass(`${good.join("; ")}; a page nobody published answered 404`);
}
