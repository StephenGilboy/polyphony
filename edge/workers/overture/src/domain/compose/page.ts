// The composer (OVT-0010, D-381 to D-384): one page model for both
// renderers, from the Spine, the page's own sections and the Panels
// Cadence's plan kept for the Viewer. Pure. It walks the plan, never the
// Page's own list of Panels, so a Panel the plan left out can't leave a
// trace here, and it numbers Panels only once it knows which show something.
//
// What each Panel shows is Counterpoint's `panelOutcome`, handed in as
// `outcomeOf`: this folder imports only types from @polyphony/counterpoint,
// because the package loads its WASM as it is imported and the page
// registry, which imports this, also runs outside Workers.
import type { MotifState, PagePlan, PanelOn, PanelOutcome, PanelOutcomeInput, PlanItem, ReadResult, ViewerTier } from "@polyphony/counterpoint";
import type { Block, PageAssets, PageView, Section } from "../home.ts";
import { asOf } from "./as-of.ts";
import { type SpineFlags, type SpinePart, connectSection, placedPart, siteFooter } from "./spine.ts";

/** One Panel kind as Overture shows it. */
export interface PanelKind {
  readonly heading: string;
  /** The Motif's name, for the line saying where the section comes from. */
  readonly motif: string;
  /** The Fallback note: one sentence naming what is missing. */
  readonly missing: string;
  /** Shown on its kind's own page when the answer has nothing in it. */
  readonly empty: string;
  /** An answer's `value` as Blocks: null if it hasn't the kind's shape, none if there is nothing in it to show. */
  readonly blocks: (value: unknown) => readonly Block[] | null;
}

/** Where words come from: the Owner's deploy config, or a Motif, which Lockdown and a Disable can switch off. */
export type Origin = "config" | "motif";

/** The top of a page: its title, its h1 and what follows it. */
export interface PageHead {
  readonly origin: Origin;
  readonly title: string;
  readonly heading: string;
  readonly blocks: readonly Block[];
}

/** One of the page's own sections, in the Page's order. */
export interface OwnSection {
  readonly origin: Origin;
  readonly section: Section;
}

/** What Cadence's page read got for one kept Panel: `section` is the plan's number for it. */
export interface PanelResult {
  readonly section: number;
  readonly key: string;
  readonly read: ReadResult;
  readonly value?: unknown;
}

/** What Cadence said about the page. */
export type PageAnswer =
  /** The page has no Panel, so nothing was asked. */
  | { readonly type: "not_asked" }
  /** Lockdown is on (D-37). */
  | { readonly type: "paused" }
  | { readonly type: "planned"; readonly plan: PagePlan; readonly motifs: Readonly<Record<string, MotifState>>; readonly panels: readonly PanelResult[] };

export interface Copy {
  /** Unix seconds. */
  readonly madeAt: number;
  readonly value: unknown;
}

export interface PageInput {
  readonly place: "home" | "path";
  readonly siteName: string;
  readonly mcpUrl: string;
  readonly accents: readonly string[];
  readonly assets: PageAssets;
  readonly flags: SpineFlags;
  readonly head: PageHead;
  readonly own: readonly OwnSection[];
  readonly answer: PageAnswer;
  readonly kinds: ReadonlyMap<string, PanelKind>;
  /** By Copy key. */
  readonly copies: ReadonlyMap<string, Copy>;
  readonly outcomeOf: (input: PanelOutcomeInput) => PanelOutcome;
  /** This request's time, in Unix seconds. */
  readonly now: number;
  readonly tier: ViewerTier;
  readonly on: PanelOn;
}

export type ComposedPage =
  /** Nothing of the Page is the Viewer's to see: the caller answers as for an unknown path (D-382). */
  | { readonly page: "not_found" }
  /** `degraded`: a Panel shows its note instead of what it is for. */
  | { readonly page: "ok" | "paused"; readonly degraded: boolean; readonly view: PageView };

/** What the page's middle holds, before it is numbered. */
type Part = { readonly part: "own"; readonly section: Section } | { readonly part: "spine"; readonly kind: SpinePart } | { readonly part: "panel"; readonly heading: string; readonly note: boolean; readonly blocks: readonly Block[] };

export function composePage(input: PageInput): ComposedPage {
  const { answer, flags } = input;
  if (answer.type === "planned" && answer.plan.type === "not_found") return { page: "not_found" };
  const paused = answer.type === "paused";
  // Without a plan, only the Owner's own config is shown: a Motif's words need this request's leave.
  const shown = (origin: Origin) => origin === "config" || answer.type === "planned";
  const parts = answer.type === "planned" ? planned(input, answer) : input.own.filter((o) => shown(o.origin)).map((o): Part => ({ part: "own", section: o.section }));
  const placed = new Set(parts.flatMap((p) => (p.part === "spine" ? [p.kind] : [])));
  const connect = connectSection(input.mcpUrl, flags, paused, placed);
  const head: PageHead = shown(input.head.origin) ? input.head : { origin: "config", title: input.siteName, heading: input.siteName, blocks: [] };

  const middle = numbered(parts, input);
  const first: Section = { id: "intro", level: 1, heading: head.heading, place: "main", blocks: head.blocks };
  const rest = connect === null ? middle : input.place === "home" ? [connect, ...middle] : [...middle, connect];
  return {
    page: paused ? "paused" : "ok",
    degraded: parts.some((p) => p.part === "panel" && p.note),
    view: {
      title: head.title,
      siteName: input.siteName,
      accents: input.accents,
      assets: input.assets,
      sections: [first, ...rest, siteFooter(flags.statusPage)],
      ...(input.place === "home" ? { layout: "home" as const } : {}),
    },
  };
}

type Planned = Extract<PageAnswer, { type: "planned" }>;

function planned(input: PageInput, answer: Planned): Part[] {
  const items = answer.plan.type === "page" ? answer.plan.items : [];
  const seen = new Set<SpinePart>();
  return items.flatMap((item): Part[] => {
    if (item.type === "own") {
      const own = input.own[item.own];
      return own === undefined ? [] : [{ part: "own", section: own.section }];
    }
    if (item.kind === "site.mcp_url" || item.kind === "site.chat") {
      if (seen.has(item.kind)) return [];
      seen.add(item.kind);
      return [{ part: "spine", kind: item.kind }];
    }
    const kind = input.kinds.get(item.kind);
    const part = kind === undefined ? null : panel(input, answer, item, kind);
    return part === null ? [] : [part];
  });
}

/** A kept Panel's part, or null when it shows nothing. */
function panel(input: PageInput, answer: Planned, item: Extract<PlanItem, { type: "panel" }>, kind: PanelKind): Part | null {
  const show = (blocks: readonly Block[], note = false): Part => ({ part: "panel", heading: kind.heading, note, blocks });
  const note = () => show([{ kind: "paragraph", role: "missing", inline: input.flags.statusPage ? [{ kind: "text", text: `${kind.missing} ` }, { kind: "page", label: "See status.", path: "/status" }] : [{ kind: "text", text: kind.missing }] }], true);
  const nothing = () => (input.on === "own" ? show([{ kind: "paragraph", inline: [{ kind: "text", text: kind.empty }] }]) : null);

  const state = item.read ? answer.motifs[item.read.tool.slice(0, item.read.tool.indexOf("."))] : undefined;
  const result = answer.panels.find((p) => p.section === item.section);
  // A Motif whose state Cadence didn't give is never taken for one that is on.
  if (state === undefined || result === undefined) return note();

  // An answer in the wrong shape is a failed read, so a Copy can still show; a Copy in the wrong shape is no Copy.
  const answered = result.read.type === "answered" ? kind.blocks(result.value) : null;
  const read: ReadResult = result.read.type === "answered" && answered === null ? { type: "failed" } : result.read;
  const copy = input.copies.get(result.key);
  const copied = copy === undefined ? null : kind.blocks(copy.value);
  const outcome = input.outcomeOf({
    read,
    copy: copy === undefined || copied === null ? null : { made_at: copy.madeAt, now: input.now },
    state,
    lockdown: false,
    tier: input.tier,
    on: input.on,
  });
  const source: Block = { kind: "source", motif: kind.motif };
  switch (outcome.type) {
    case "fresh":
    case "stale": {
      const blocks = answered ?? copied ?? [];
      if (blocks.length === 0) return nothing();
      const age: Block[] = outcome.type === "stale" && copy !== undefined ? [{ kind: "paragraph", role: "as-of", inline: [{ kind: "text", text: asOf(copy.madeAt, input.now) }] }] : [];
      return show([source, ...age, ...blocks]);
    }
    case "note":
      return note();
    case "empty":
      return nothing();
    case "withdrawn":
    case "dropped":
      return null;
  }
}

/** The page's middle as sections: Panels that show something are numbered 1 to n, so no id or landmark skips where one was left out. */
function numbered(parts: readonly Part[], input: PageInput): Section[] {
  let n = 0;
  return parts.map((p): Section => {
    switch (p.part) {
      case "own":
        return p.section;
      case "spine":
        return placedPart(p.kind, input.mcpUrl, input.flags);
      case "panel":
        return { id: `panel-${++n}`, level: 2, heading: p.heading, place: "main", blocks: p.blocks };
    }
  });
}
