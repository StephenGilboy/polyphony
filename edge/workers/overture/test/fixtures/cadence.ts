// A stand-in for Cadence's PublicChat over a real service binding
// (OVT-0010), as a Worker of its own in the local test project. Overture's
// binding names it (wrangler.jsonc), so bytes and calls cross as they do in
// a deploy. What it does is chosen by the read deadline the test's PAGES sets.
export const DEADLINES = { off: 301, on: 302, never: 303, throws: 304 } as const;

export const CADENCE_STAND_IN = {
  name: "polyphony-cadence-local",
  modules: true,
  compatibilityDate: "2026-12-01",
  script: `
import { WorkerEntrypoint } from "cloudflare:workers";
const bytes = (v) => new TextEncoder().encode(JSON.stringify(v));
export class PublicChat extends WorkerEntrypoint {
  async readPage(blocksText, deadlineMs, freshKeys, requestId) {
    if (deadlineMs === ${DEADLINES.never}) await new Promise((r) => setTimeout(r, 5_000));
    if (deadlineMs === ${DEADLINES.throws}) throw new Error("a stand-in's fault");
    if (deadlineMs === ${DEADLINES.on}) return bytes({ lockdown: "on" });
    const { blocks } = JSON.parse(blocksText);
    return bytes({ lockdown: "off", plan: { type: "page", items: blocks.map((_, own) => ({ type: "own", own })) }, motifs: {}, panels: [] });
  }
}
export default { fetch: () => new Response(null, { status: 404 }) };
`,
};

/** PAGES for tests, with `over` replacing any of its times. */
export const pagesVar = (over: Readonly<Record<string, number>> = {}): string =>
  JSON.stringify({ page_deadline_ms: 2_000, read_deadline_ms: DEADLINES.off, refresh_deadline_ms: 5_000, copy_fresh_secs: 60, copy_stale_secs: 3_600, retry_secs: 45, ...over });
