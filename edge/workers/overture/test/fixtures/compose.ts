// A made-up page to compose (OVT-0010): the fields every page needs, and two
// Panel kinds under real kind names whose answers are a list of lines.
import type { MotifState, PlanItem, ReadResult } from "@polyphony/counterpoint";
import type { OwnSection, PageAnswer, PageInput, PanelKind, PanelResult } from "../../src/domain/compose/page.ts";
import type { Section } from "../../src/domain/home.ts";
import { FAKE_ASSETS, LOCAL_MCP_URL } from "./site.ts";

/** An answer `{ lines: [...] }` as one paragraph each; anything else is the wrong shape. */
const lines = (heading: string, motif: string): PanelKind => ({
  heading,
  motif,
  missing: `${heading} can't load right now.`,
  empty: () => "Nothing here yet.",
  blocks: (value) => {
    const list = (value as { lines?: unknown } | null)?.lines;
    return Array.isArray(list) ? list.map((l) => ({ kind: "paragraph", inline: [{ kind: "text", text: String(l) }] })) : null;
  },
});

export const KINDS: ReadonlyMap<string, PanelKind> = new Map([
  ["fugue.latest", lines("Latest", "Fugue")],
  ["tonic.profile", lines("Profile", "Tonic")],
]);

export const own = (origin: "config" | "motif", id: string): OwnSection => ({ origin, section: { id, level: 2, heading: `Own ${id}`, place: "main", blocks: [{ kind: "paragraph", inline: [{ kind: "text", text: `Words of ${id}.` }] }] } satisfies Section });

export type PanelSpec = { readonly kind: string; readonly read: ReadResult; readonly value?: unknown; readonly state?: MotifState };

/** A planned answer: `"own"` for each of the page's own sections, a `site.*` kind, or a Panel with what its read got. */
export function planned(items: readonly ("own" | "site.mcp_url" | "site.chat" | "site.numbers" | PanelSpec)[]): PageAnswer {
  let [ownN, section] = [0, 0];
  const panels: PanelResult[] = [];
  const motifs: Record<string, MotifState> = {};
  const plan = items.map((i): PlanItem => {
    if (i === "own") return { type: "own", own: ownN++ };
    if (typeof i === "string") return { type: "panel", kind: i, args: {}, section: ++section };
    panels.push({ section: ++section, key: `key-${i.kind}`, read: i.read, ...("value" in i ? { value: i.value } : {}) });
    motifs[i.kind.slice(0, i.kind.indexOf("."))] = i.state ?? "Online";
    return { type: "panel", kind: i.kind, args: {}, section, read: { tool: i.kind, args: {} } };
  });
  return { type: "planned", plan: { type: "page", items: plan }, motifs, panels };
}

export const NOW = 1_797_959_130;

export function pageInput(over: Partial<PageInput>): PageInput {
  return {
    place: "home",
    origin: "https://example.com",
    path: "/",
    siteName: "Example Site",
    ownerName: "Example Owner",
    mcpUrl: LOCAL_MCP_URL,
    accents: ["indigo"],
    assets: FAKE_ASSETS,
    flags: { connectPage: false, statusPage: false, postsPage: false },
    head: { origin: "config", title: "Example Site", heading: "Example Site", blocks: [] },
    own: [],
    links: [],
    numbers: [],
    answer: { type: "not_asked" },
    kinds: KINDS,
    copies: new Map(),
    outcomeOf: () => ({ type: "fresh" }),
    now: NOW,
    tier: "public",
    on: "composed",
    ...over,
  };
}
