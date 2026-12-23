// A stand-in for Cadence's PublicChat over a real service binding
// (OVT-0010), as a Worker of its own in the local test project. Overture's
// binding names it (wrangler.jsonc), so bytes and calls cross as they do in
// a deploy. Its other entrypoints, bound beside it, misbehave: a test passes
// one as PUBLIC_CHAT.
import { SAMPLE_HOME } from "./fugue-page.ts";

const NAME = "polyphony-cadence-local";

export const CADENCE_STAND_IN = {
  name: NAME,
  modules: true,
  compatibilityDate: "2026-12-01",
  script: `
import { WorkerEntrypoint } from "cloudflare:workers";
const bytes = (v) => new TextEncoder().encode(JSON.stringify(v));
const PAGE = ${JSON.stringify(SAMPLE_HOME)};
/** Fugue has one Page, in the home Slot and by the slug "home". */
export class PublicChat extends WorkerEntrypoint {
  async readSource(kind, argsText, deadlineMs, freshKeys, requestId) {
    const { slot, slug } = JSON.parse(argsText);
    const found = kind === "fugue.page" && (slot ?? slug) === "home";
    return bytes({ lockdown: "off", state: "Online", key: "k", ...(found ? { read: { type: "answered", items: 1 }, code: "ok", value: PAGE } : { read: { type: "refused" }, code: "not_found" }) });
  }
  async readPage(blocksText, deadlineMs, freshKeys, requestId) {
    let [own, section] = [0, 0];
    const items = JSON.parse(blocksText).blocks.map((b) => (b.type === "own" ? { type: "own", own: own++ } : { ...b, section: ++section }));
    return bytes({ lockdown: "off", plan: { type: "page", items }, motifs: {}, panels: [] });
  }
}
export class NoPage extends PublicChat {
  async readSource() { return bytes({ lockdown: "off", state: "Online", key: "k", read: { type: "refused" }, code: "not_found" }); }
}
export class Paused extends WorkerEntrypoint {
  async readSource() { return bytes({ lockdown: "on" }); }
  async readPage() { return bytes({ lockdown: "on" }); }
}
export class Silent extends WorkerEntrypoint {
  async readSource() { await new Promise((r) => setTimeout(r, 5_000)); }
  async readPage() { await new Promise((r) => setTimeout(r, 5_000)); }
}
export class Throws extends WorkerEntrypoint {
  async readSource() { throw new Error("a stand-in's fault"); }
  async readPage() { throw new Error("a stand-in's fault"); }
}
export default { fetch: () => new Response(null, { status: 404 }) };
`,
};

const bound = (entrypoint: string) => ({ name: NAME, entrypoint });
/** The stand-in's other entrypoints, by the names the local project's env has them under. */
export const CADENCE_FAULTS = { CADENCE_NO_PAGE: bound("NoPage"), CADENCE_PAUSED: bound("Paused"), CADENCE_SILENT: bound("Silent"), CADENCE_THROWS: bound("Throws") };

/** PAGES for tests, with `over` replacing any of its times. */
export const pagesVar = (over: Readonly<Record<string, number>> = {}): string =>
  JSON.stringify({ page_deadline_ms: 2_000, read_deadline_ms: 1_500, source_deadline_ms: 700, refresh_deadline_ms: 5_000, copy_fresh_secs: 60, copy_stale_secs: 3_600, retry_secs: 45, ...over });
