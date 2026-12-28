// A reading page read from a fake Cadence (FUG-0010, D-438, D-402), in the
// Workers runtime: the real Cache API, Counterpoint's own rules, and a
// Cadence whose Lockdown, Fugue and answer the test sets. Each kind of page
// brings its Panel and how it is served; the plan's status table is the same.
import { type MotifHealth, type MotifState, type PageBlock, type PanelArgs, type ReadResult, type Registry, copyKey, planPage } from "@polyphony/counterpoint";
import type { PagesConfig } from "../../src/domain/compose/config.ts";
import { restingTables } from "../../src/domain/compose/resting.ts";
import type { Format } from "../../src/domain/negotiate.ts";
import { LIVE_CHAT_DEPS, handle } from "../../src/shell/handler.ts";
import { copyStore } from "../../src/shell/pages/copies.ts";
import type { Asked, PageDeps, PageLog, ServedPage } from "../../src/shell/pages/visit.ts";
import { captured, envWith } from "../helpers.ts";
import { NOW } from "../fixtures/compose.ts";

export const PAGES: PagesConfig = { pageDeadlineMs: 2_000, readDeadlineMs: 1_600, sourceDeadlineMs: 600, refreshDeadlineMs: 5_000, copyFreshSecs: 60, copyStaleSecs: 3_600, retrySecs: 45 };
const ONLINE: MotifHealth = { state: "Online", reason: "ProbeRecovered", failures: 0, successes: 0, last_change_at: 1, last_probe_at: 1, probe_due: false, digest: "0".repeat(64) };
const REGISTRY: Registry = { version: 1, history: [], motifs: { fugue: ONLINE } };

export const keyOf = (kind: string, args: PanelArgs) => {
  const k = copyKey(kind, args, "public");
  if (!k.ok || k.value === null) throw new Error("no key");
  return k.value;
};
export const bytes = (v: unknown) => new TextEncoder().encode(JSON.stringify(v));

export type Got = { readonly read: ReadResult; readonly code: string; readonly value?: unknown };
export const found = (value: unknown, items = 1): Got => ({ read: { type: "answered", items }, code: "ok", value });
export const failed = (code: string): Got => ({ read: { type: "failed" }, code });
export const refused = (code: string): Got => ({ read: { type: "refused" }, code });

/** A kind of reading page: its Panel, a good answer to it, and how it is served. */
export interface Reading {
  readonly kind: string;
  readonly args: PanelArgs;
  readonly good: Got;
  readonly serve: (publicChat: unknown, asked: Asked, log: PageLog, deps: PageDeps) => Promise<ServedPage | null>;
}

let worlds = 0;
export function world(reading: Reading) {
  const environment = `reading-${++worlds}`;
  const resting = restingTables(PAGES);
  const key = keyOf(reading.kind, reading.args);
  const w = {
    resting,
    got: reading.good,
    state: "Online" as MotifState,
    live: ["fugue"],
    /** Cadence's whole answer, when set. */
    whole: null as null | (() => unknown),
    reads: [] as { blocks: readonly PageBlock[]; place: unknown; skipped: readonly string[] }[],
    logged: [] as { outcome: string; reason: string | null; status: number }[],
    store: copyStore(environment, "https://site.example", PAGES.copyStaleSecs),
    copy: async () => (await w.store.find([key], 1_000)).get(key),
    keep: (age: number, value: unknown = reading.good.value) => w.store.put(key, { madeAt: NOW - age, value }),
    async readPage(text: string, _deadlineMs: number, skipped: readonly string[]) {
      w.reads.push({ ...(JSON.parse(text) as { blocks: PageBlock[]; place: unknown }), skipped });
      if (w.whole !== null) return bytes(w.whole());
      const r = planPage("public", text, w.live, REGISTRY);
      if (!r.ok) throw new Error(r.error.type);
      const panels = (r.value.type === "page" ? r.value.items : []).flatMap((i) => {
        if (i.type !== "panel") return [];
        const at = keyOf(i.kind, i.args);
        return [{ section: i.section, key: at, ...(skipped.includes(at) ? { read: { type: "not_read" }, code: "fresh_copy" } : w.got) }];
      });
      return bytes({ lockdown: "off", plan: r.value, motifs: panels.length === 0 ? {} : { fugue: w.state }, panels });
    },
    async ask(format: Format = "markdown", serve = reading.serve) {
      const work: Promise<unknown>[] = [];
      const got = await serve(w, { pages: PAGES, environment, origin: "https://site.example", format, hsts: true, startedMs: NOW * 1000 }, (outcome, { reason, status }) => w.logged.push({ outcome, reason, status }), { waitUntil: (q) => work.push(q), now: () => NOW * 1000, resting });
      await Promise.all(work);
      return { status: got?.status ?? 404, body: got?.body ?? "", headers: got?.headers ?? {} };
    },
  };
  return w;
}

// ------------------------------------------------------- the status table

const GOTS = {
  "not found": refused("not_found"),
  "not offered": refused("not_offered"),
  opaque: { read: { type: "opaque" }, code: "opaque" } as Got,
  "bad arguments": refused("invalid_arguments"),
  failed: failed("transport"),
  late: failed("deadline"),
  limited: failed("limited"),
  "wrong shape": found({ body: 7 }),
} as const;
const WHOLE = { "lockdown on": { lockdown: "on" }, "lockdown unknown": { lockdown: "unknown" }, unplanned: { lockdown: "off", problem: "bad_request" }, "no plan": { lockdown: "off", plan: { type: "not_found" }, motifs: {}, panels: [] }, unreadable: 7, silent: null } as const;
/** How old each Copy is, in seconds. */
export const COPIES = { none: null, fresh: 10, stale: 600, old: 3_601 } as const;
export type CopyIs = keyof typeof COPIES;
export interface Row {
  readonly status: number;
  /** `line` is the page's own one line, `general` the site's. */
  readonly shows: "subject" | "copy" | "line" | "general" | "nothing";
}

/** Every answer a read can get, with every age of Copy. */
export const TABLE = ["good", ...Object.keys(GOTS), ...Object.keys(WHOLE)].flatMap((what) => (Object.keys(COPIES) as CopyIs[]).map((copy) => [what, copy] as const));

/** Makes the world's Cadence answer `what`. */
export function answering(w: ReturnType<typeof world>, what: string): void {
  if (what in GOTS) w.got = GOTS[what as keyof typeof GOTS];
  else if (what === "silent") w.readPage = async () => Promise.reject(new Error("gone"));
  else if (what in WHOLE) w.whole = () => WHOLE[what as keyof typeof WHOLE];
}

/** The plan's status table. */
export function expected(what: string, state: MotifState, copy: CopyIs): Row {
  if (what === "unplanned") return { status: 503, shows: "general" };
  if (what === "no plan") return { status: 404, shows: "nothing" };
  if (what in WHOLE || state === "Disabled") return { status: 503, shows: "line" };
  // Within the fresh time Fugue isn't asked, so its answer doesn't matter.
  if (copy === "fresh" || what === "good") return { status: 200, shows: "subject" };
  if (what === "not found" || what === "not offered") return { status: 404, shows: "nothing" };
  if (copy === "stale" && ["failed", "late", "limited", "wrong shape"].includes(what)) return { status: 200, shows: "copy" };
  return { status: 503, shows: "line" };
}

// --------------------------------------------------- through the Worker

let deploys = 0;
/** A deploy of its own, so that no other test's Copies are in it. */
export const deploy = (chat: unknown, over: Record<string, unknown> = {}) => envWith({ PAGES: "on", LIVE_COMPONENTS: JSON.stringify(["fermata", "cadence", "overture", "motif-fugue"]), POLYPHONY_ENVIRONMENT: "local", MCP_URL: `https://p${++deploys}.example.com/mcp`, PUBLIC_CHAT: chat, ...over });

export async function visit(path: string, env: Record<string, unknown>, open: boolean | undefined, init: RequestInit = {}) {
  const work: Promise<unknown>[] = [];
  const { result, lines } = await captured(async () => {
    const r = await handle(new Request(`https://crafted.example${path}`, init), env as never, { ...LIVE_CHAT_DEPS, waitUntil: (p) => void work.push(p) }, ...(open === undefined ? [] : [open]));
    return { status: r.status, headers: [...r.headers], body: await r.text() };
  });
  await Promise.all(work);
  return { ...result, logged: lines.join("\n") };
}
export const shown = ({ status, headers, body }: Awaited<ReturnType<typeof visit>>) => ({ status, headers, body });

/** The origin of the last deploy made. */
export const lastOrigin = () => `https://p${deploys}.example.com`;
