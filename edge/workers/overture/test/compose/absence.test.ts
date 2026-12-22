// The composer with Counterpoint's own rules (OVT-0010, D-382): its planPage
// and panelOutcome, in the Workers runtime, so no copy of them is written
// here. Hidden means absent, whatever the Panels' outcomes.
import { type MotifHealth, type MotifState, type PageBlock, type PagePlan, type PanelOutcomeInput, type ReadResult, type Registry, panelOutcome, planPage } from "@polyphony/counterpoint";
import { describe, expect, it } from "vitest";
import { type PageAnswer, type PanelResult, composePage } from "../../src/domain/compose/page.ts";
import { renderPage } from "../../src/domain/render-html.ts";
import { renderMarkdownPage } from "../../src/domain/render-markdown.ts";
import { NOW, own, pageInput } from "../fixtures/compose.ts";

const POLICY = { copy_fresh_secs: 60, copy_stale_secs: 3_600 };
const outcomeOf = (input: PanelOutcomeInput) => {
  const r = panelOutcome(input, POLICY);
  if (!r.ok) throw new Error(r.error.type);
  return r.value;
};

function random(seed: number) {
  let state = Math.imul(seed, 0x9e3779b1) >>> 0; // spreads small seeds, whose first picks would otherwise all agree
  return (n: number) => {
    state = (Math.imul(state, 1_664_525) + 1_013_904_223) >>> 0;
    return Math.floor((state / 2 ** 32) * n);
  };
}

const STATES: readonly MotifState[] = ["Online", "Degraded", "Offline", "Disabled"];
const READS: readonly ReadResult[] = [{ type: "answered", items: 1 }, { type: "answered", items: 0 }, { type: "refused" }, { type: "opaque" }, { type: "failed" }, { type: "not_read" }];
const SEEN: readonly PageBlock[] = [{ type: "own" }, { type: "panel", kind: "fugue.latest", args: {} }, { type: "panel", kind: "tonic.profile", args: {} }, { type: "panel", kind: "site.chat", args: {} }, { type: "panel", kind: "site.mcp_url", args: {} }];
/** An unlisted kind, a page source (Pages never nest), bad arguments, and a kind whose Motif isn't live in these cases. */
const HIDDEN: readonly PageBlock[] = [
  { type: "panel", kind: "secret.thing", args: {} },
  { type: "panel", kind: "fugue.page", args: { slot: "home" } },
  { type: "panel", kind: "fugue.latest", args: { limit: 3 } },
];

/** Both Motifs known to the registry. Planning doesn't read their state, so what the page is told of it is varied apart. */
const ONLINE: MotifHealth = { state: "Online", reason: "ProbeRecovered", failures: 0, successes: 0, last_change_at: 1, last_probe_at: 1, probe_due: false, digest: "0".repeat(64) };
const REGISTRY: Registry = { version: 1, history: [], motifs: { fugue: ONLINE, tonic: ONLINE } };

describe("security: given a Page with Panels the Viewer can't see", () => {
  it("then its HTML, twin and page facts are the same, byte for byte, as without them (seeded)", () => {
    let panelsShown = 0;
    for (let seed = 1; seed <= 150; seed++) {
      const pick = random(seed);
      const one = <T>(list: readonly T[]): T => list[pick(list.length)] as T;
      const seen = Array.from({ length: pick(7) }, () => one(SEEN));
      const mixed = [...seen];
      const hidden = [...HIDDEN, { type: "panel", kind: "tonic.profile", args: {} } as const];
      const live = pick(2) === 0 ? ["fugue", "tonic"] : ["fugue"];
      const pool = live.length === 1 ? hidden : HIDDEN;
      for (let i = 0; i <= pick(5); i++) mixed.splice(pick(mixed.length + 1), 0, one(pool));
      const plain = live.length === 1 ? seen.filter((b) => b.type === "own" || b.kind !== "tonic.profile") : seen;

      const states = { fugue: one(STATES), tonic: one(STATES) };
      const reads = { "fugue.latest": one(READS), "tonic.profile": one(READS) };
      const copies = new Map([
        ["fugue.latest", { madeAt: NOW - pick(5_000), value: { lines: ["copied post"] } }],
        // Planted for a Panel that may be dropped: it must never show then.
        ["tonic.profile", { madeAt: NOW - pick(5_000), value: { lines: ["copied role"] } }],
      ]);
      const compose = (blocks: readonly PageBlock[]) => {
        const r = planPage("public", JSON.stringify({ place: "home", blocks }), live, REGISTRY);
        if (!r.ok) throw new Error(r.error.type);
        const plan: PagePlan = r.value;
        const panels = (plan.type === "page" ? plan.items : []).flatMap((i): PanelResult[] => (i.type === "panel" && i.read ? [{ section: i.section, key: i.kind, read: reads[i.kind as keyof typeof reads], value: { lines: ["answered"] } }] : []));
        const composed = composePage(pageInput({ own: blocks.filter((b) => b.type === "own").map((_b, i) => own("motif", `o${i}`)), answer: { type: "planned", plan, motifs: states, panels }, copies, outcomeOf }));
        if (composed.page === "not_found") return composed;
        panelsShown += composed.view.sections.filter((s) => s.id.startsWith("panel-")).length;
        return { page: composed.page, degraded: composed.degraded, html: renderPage(composed.view), md: renderMarkdownPage(composed.view) };
      };
      expect(compose(mixed), `seed ${seed}`).toEqual(compose(plain));
    }
    expect(panelsShown).toBeGreaterThan(150);
  });
});

describe("given a Panel's read, its Motif's state and a Copy (D-384)", () => {
  const shows = (read: ReadResult, state: MotifState, age: number | null) => {
    const answer: PageAnswer = { type: "planned", plan: { type: "page", items: [{ type: "panel", kind: "fugue.latest", args: {}, section: 1, read: { tool: "fugue.latest", args: {} } }] }, motifs: { fugue: state }, panels: [{ section: 1, key: "k", read, value: { lines: ["answered"] } }] };
    const copies = age === null ? new Map() : new Map([["k", { madeAt: NOW - age, value: { lines: ["copied"] } }]]);
    const p = composePage(pageInput({ answer, copies, outcomeOf }));
    const md = p.page === "not_found" ? "" : renderMarkdownPage(p.view);
    return md.includes("answered") ? "answer" : md.includes("copied") ? (md.includes("As of") ? "stale copy" : "copy") : md.includes("can't load") ? "note" : "nothing";
  };

  it.each([
    [{ type: "answered", items: 1 }, "Online", 10, "answer"],
    [{ type: "failed" }, "Online", 10, "copy"],
    [{ type: "not_read" }, "Online", 10, "copy"],
    [{ type: "failed" }, "Offline", 600, "stale copy"],
    [{ type: "failed" }, "Online", 3_601, "note"],
    [{ type: "failed" }, "Online", null, "note"],
    [{ type: "failed" }, "Online", -5, "note"],
    [{ type: "refused" }, "Online", 10, "nothing"],
    [{ type: "answered", items: 0 }, "Online", 10, "nothing"],
    // The Owner's stop switch and a Motif's own refusal: never a Copy.
    [{ type: "not_read" }, "Disabled", 10, "note"],
    [{ type: "answered", items: 1 }, "Disabled", 10, "note"],
    [{ type: "opaque" }, "Online", 10, "note"],
  ] as const)("then %j from a Motif that is %s, with a Copy %s seconds old, shows: %s", (read, state, age, what) => {
    expect(shows(read, state, age)).toBe(what);
  });
});
