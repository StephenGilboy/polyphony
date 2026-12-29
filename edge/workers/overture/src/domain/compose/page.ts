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
import type { ShowcaseFact, SiteLink } from "../config.ts";
import type { Block, PageAssets, PageView, Section } from "../home.ts";
import { feedLinks } from "../posts.ts";
import { asOf } from "./as-of.ts";
import { type Piece, cut } from "./sections.ts";
import { type SpineFlags, type SpinePart, connectSection, placedPart, siteFooter, siteLinks } from "./spine.ts";
import type { TextItem } from "./text.ts";

/** One Panel kind as Overture shows it. */
export interface PanelKind {
  readonly heading: string;
  /** The Motif's name, for the line saying where the section comes from. */
  readonly motif: string;
  /** The Fallback note: one sentence naming what is missing. */
  readonly missing: string;
  /** Shown on its kind's own page when the answer has nothing in it, from that answer. */
  readonly empty: (value: unknown) => string;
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

/** One run of a Page's own words, between its Panels: the composer cuts it into sections (sections.ts). */
export interface OwnText {
  readonly origin: Origin;
  readonly items: readonly TextItem[];
}

/** What Cadence's page read got for one kept Panel: `section` is the plan's number for it. */
export interface PanelResult {
  readonly section: number;
  readonly key: string;
  readonly read: ReadResult;
  /** Cadence's fixed word for how the read ended, for the log. */
  readonly code?: string;
  readonly value?: unknown;
}

/** What Cadence said about the page. */
export type PageAnswer =
  /** The page has no Panel, so nothing was asked. */
  | { readonly type: "not_asked" }
  /** Lockdown is on (D-37). */
  | { readonly type: "paused" }
  /** Nobody said Lockdown is off: Fermata or Cadence gave no usable answer in time (D-395). */
  | { readonly type: "unknown" }
  /** Lockdown is off, but Cadence couldn't plan the page (D-395). */
  | { readonly type: "unplanned" }
  | { readonly type: "planned"; readonly plan: PagePlan; readonly motifs: Readonly<Record<string, MotifState>>; readonly panels: readonly PanelResult[] };

export interface Copy {
  /** Unix seconds. */
  readonly madeAt: number;
  readonly value: unknown;
}

export interface PageInput {
  readonly place: "home" | "path";
  /** The site's configured origin, and the page's own path on it. */
  readonly origin: string;
  readonly path: string;
  readonly siteName: string;
  /** The Owner's display name. */
  readonly ownerName: string;
  readonly mcpUrl: string;
  readonly accents: readonly string[];
  readonly assets: PageAssets;
  readonly flags: SpineFlags;
  readonly head: PageHead;
  readonly own: readonly (OwnSection | OwnText)[];
  /** SITE_LINKS: `/` shows them whatever its words come from (D-383). */
  readonly links: readonly SiteLink[];
  /** What `site.numbers` shows (numbers.ts); with none it is absent, as if the Page never had it. */
  readonly numbers: readonly ShowcaseFact[];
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
  | {
      readonly page: "ok" | "paused";
      /** The page shows a Panel's note, or the general line, instead of what belongs there. */
      readonly degraded: boolean;
      /** 503 when what a `path` Page is for can't be shown; `/` always has the Spine to answer with (D-384). */
      readonly status: 200 | 503;
      /** Nothing of the Page shows: what goes out is what any page has. */
      readonly bare: boolean;
      /** Why Panels show their notes, each reason once, in fixed words for the log. */
      readonly reasons: readonly string[];
      readonly view: PageView;
    };

/** What the page's middle holds, before it is numbered. */
type Part = { readonly part: "own"; readonly piece: Piece } | { readonly part: "spine"; readonly kind: SpinePart } | { readonly part: "panel"; readonly heading: string; readonly noted: string | null; readonly blocks: readonly Block[] };

export function composePage(input: PageInput): ComposedPage {
  const { answer, flags } = input;
  if (answer.type === "planned" && answer.plan.type === "not_found") return { page: "not_found" };
  const paused = answer.type === "paused";
  // Nobody could say what the page may hold, so no Panel and no Copy shows, and one line says so: the same on every Page, or it would tell that this one has Panels (D-395).
  const general = answer.type === "unknown" || answer.type === "unplanned";
  // A Motif's words need this request's leave: Lockdown off. The caller passes them only if their Motif isn't Disabled.
  const shown = (origin: Origin) => origin === "config" || answer.type === "planned" || answer.type === "unplanned";
  const parts = answer.type === "planned" ? planned(input, answer) : input.own.filter((o) => shown(o.origin)).map(ownPart);
  const placed = new Set(parts.flatMap((p) => (p.part === "spine" ? [p.kind] : [])));
  const connect = connectSection(input.mcpUrl, flags, paused, placed);
  const head: PageHead = shown(input.head.origin) ? input.head : { origin: "config", title: input.siteName, heading: input.siteName, blocks: [] };

  // The last step, over what shows: a Panel left out has no part here to leave a trace of.
  const { headline, intro, sections } = cut(numbered(parts, input, placed), { home: input.place === "home", dress: true });
  const first: Section = {
    id: "intro",
    level: 1,
    heading: headline ?? head.heading,
    place: "main",
    blocks: [...head.blocks, ...intro, ...(input.place === "home" ? siteLinks(input.links) : []), ...(general ? [missing(GENERAL_LINE, flags)] : [])],
    ...(headline === null ? {} : { name: input.siteName }),
    ...(headline !== null || head.origin === "motif" ? { byMotif: true as const } : {}),
  };
  const rest = connect === null ? sections : input.place === "home" ? [connect, ...sections] : [...sections, connect];
  const reasons = [...new Set(parts.flatMap((p) => (p.part === "panel" && p.noted !== null ? [p.noted] : [])))];
  const bare = parts.length === 0;
  const contentGone = paused || !shown(input.head.origin) || input.own.some((o) => !shown(o.origin));
  const status = input.place === "path" && (contentGone || (general && bare)) ? 503 : 200;
  return {
    page: paused ? "paused" : "ok",
    degraded: general || reasons.length > 0,
    status,
    bare,
    reasons,
    view: {
      title: head.title,
      origin: input.origin,
      path: status === 503 ? null : input.path,
      siteName: input.siteName,
      accents: input.accents,
      assets: input.assets,
      sections: [first, ...rest, siteFooter(flags)],
      ...(input.place === "home" ? { layout: "home" as const, links: feedLinks(input.origin, flags) } : {}),
      // Only here is it known that the page goes out as a 200 with its own title on it.
      ...(input.place === "path" && status === 200 && head.origin === "motif" ? { pictured: { title: head.heading, small: input.ownerName } } : {}),
    },
  };
}

export const GENERAL_LINE = "Some parts of this page may be missing right now.";

/** One line where something is missing, with the way to the status page once there is one. */
export const missing = (text: string, flags: SpineFlags): Block => ({
  kind: "paragraph",
  role: "missing",
  inline: flags.statusPage ? [{ kind: "text", text: `${text} ` }, { kind: "page", label: "See status.", path: "/status" }] : [{ kind: "text", text }],
});

const ownPart = (o: OwnSection | OwnText): Part => ({ part: "own", piece: "section" in o ? { section: o.section } : { text: o.items } });

type Planned = Extract<PageAnswer, { type: "planned" }>;

function planned(input: PageInput, answer: Planned): Part[] {
  const items = answer.plan.type === "page" ? answer.plan.items : [];
  const seen = new Set<string>();
  return items.flatMap((item): Part[] => {
    if (item.type === "own") {
      const own = input.own[item.own];
      return own === undefined ? [] : [ownPart(own)];
    }
    if (item.kind === "site.mcp_url" || item.kind === "site.chat") {
      if (seen.has(item.kind)) return [];
      seen.add(item.kind);
      return [{ part: "spine", kind: item.kind }];
    }
    if (item.kind === "site.numbers") {
      if (input.numbers.length === 0 || seen.has(item.kind)) return [];
      seen.add(item.kind);
      return [{ part: "own", piece: { facts: input.numbers } }];
    }
    const kind = input.kinds.get(item.kind);
    const part = kind === undefined ? null : panel(input, answer, item, kind);
    return part === null ? [] : [part];
  });
}

type PlannedPanel = Extract<PlanItem, { type: "panel" }>;

/** What of a Panel's read this visit may see. */
export type PanelSeen<T> =
  /** `raw` is the answer or Copy the value was read from, which can have no items; `readAt` is when it was read; `madeAt` is the same for a stale Copy, and null when the value is fresh. */
  | { readonly shows: "value"; readonly value: T; readonly raw: unknown; readonly readAt: number; readonly madeAt: number | null }
  /** It can't be shown now: why, in a fixed word for the log. */
  | { readonly shows: "note"; readonly why: string }
  /** Nothing to show; `code` is how its read ended. */
  | { readonly shows: "nothing"; readonly code: string | undefined };

/** A kept Panel's answer or its Copy, through `readValue`, which gives null for the wrong shape. */
export function panelSeen<T>(input: Pick<PageInput, "copies" | "outcomeOf" | "now" | "tier" | "on">, answer: Planned, item: PlannedPanel, readValue: (value: unknown) => T | null): PanelSeen<T> {
  const state = item.read ? answer.motifs[item.read.tool.slice(0, item.read.tool.indexOf("."))] : undefined;
  const result = answer.panels.find((p) => p.section === item.section);
  // A Motif whose state Cadence didn't give is never taken for one that is on.
  if (state === undefined || result === undefined) return { shows: "note", why: "no_result" };

  // An answer in the wrong shape is a failed read, so a Copy can still show; a Copy in the wrong shape is no Copy.
  const answered = result.read.type === "answered" ? readValue(result.value) : null;
  const read: ReadResult = result.read.type === "answered" && answered === null ? { type: "failed" } : result.read;
  const copy = input.copies.get(result.key);
  const copied = copy === undefined ? null : readValue(copy.value);
  const outcome = input.outcomeOf({
    read,
    copy: copy === undefined || copied === null ? null : { made_at: copy.madeAt, now: input.now },
    state,
    lockdown: false,
    tier: input.tier,
    on: input.on,
  });
  const why = state === "Disabled" ? "disabled" : result.read.type === "not_read" ? "resting" : result.read.type === "answered" ? "bad_shape" : (result.code ?? result.read.type);
  switch (outcome.type) {
    // An answer without items, on its kind's own page: the page says so in the answer's own terms.
    case "empty":
    case "fresh":
    case "stale": {
      const value = answered ?? copied;
      return value === null ? { shows: "nothing", code: result.code } : { shows: "value", value, raw: answered === null ? copy?.value : result.value, readAt: answered === null && copy !== undefined ? copy.madeAt : input.now, madeAt: outcome.type === "stale" && copy !== undefined ? copy.madeAt : null };
    }
    case "note":
      return { shows: "note", why };
    case "withdrawn":
    case "dropped":
      return { shows: "nothing", code: result.code };
  }
}

/** A kept Panel's part, or null when it shows nothing. */
function panel(input: PageInput, answer: Planned, item: PlannedPanel, kind: PanelKind): Part | null {
  const show = (blocks: readonly Block[], noted: string | null = null): Part => ({ part: "panel", heading: kind.heading, noted, blocks });
  const seen = panelSeen(input, answer, item, kind.blocks);
  if (seen.shows === "note") return show([missing(kind.missing, input.flags)], seen.why);
  if (seen.shows === "nothing") return null;
  if (seen.value.length === 0) return input.on === "own" ? show([{ kind: "paragraph", inline: [{ kind: "text", text: kind.empty(seen.raw) }] }]) : null;
  const age: Block[] = seen.madeAt === null ? [] : [{ kind: "paragraph", role: "as-of", inline: [{ kind: "text", text: asOf(seen.madeAt, input.now) }] }];
  return show([{ kind: "source", motif: kind.motif }, ...age, ...seen.value]);
}

/** The page's middle, ready to cut: Panels that show something are numbered 1 to n, so no id or landmark skips where one was left out. */
function numbered(parts: readonly Part[], input: PageInput, placed: ReadonlySet<SpinePart>): Piece[] {
  let n = 0;
  return parts.map((p): Piece => {
    switch (p.part) {
      case "own":
        return p.piece;
      case "spine":
        return { section: placedPart(p.kind, input.mcpUrl, input.flags, placed) };
      case "panel":
        return { section: { id: `panel-${++n}`, level: 2, heading: p.heading, place: "main", blocks: p.blocks } };
    }
  });
}
