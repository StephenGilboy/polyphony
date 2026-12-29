// A page about one thing, which one Panel's read gives (FUG-0010, D-438): a
// Post's own page, or the list of Posts. Pure. What it is about is the whole page, so without it
// the page is a 503, where a composed page would leave a note and stay 200;
// and Fugue's not-found is the site's 404. Which of the answer and its Copy
// shows is Counterpoint's to say, as for every Panel.
import type { Article, Block, HeadLink, Section } from "../home.ts";
import { feedLinks } from "../posts.ts";
import { asOf } from "./as-of.ts";
import { type ComposedPage, GENERAL_LINE, type PageInput, missing, panelSeen } from "./page.ts";
import { cut } from "./sections.ts";
import { connectSection, siteFooter } from "./spine.ts";
import type { TextItem } from "./text.ts";

/** What the page is about, ready to show. */
export interface SubjectText {
  readonly title: string;
  /** What stands under the h1. */
  readonly intro: readonly Block[];
  /** Its text, cut into sections at its level 2 headings. */
  readonly items: readonly TextItem[];
  readonly links: readonly HeadLink[];
  /** A Post's summary, and what else its head tells; the list of Posts has neither. */
  readonly description?: string;
  readonly article?: Article;
}

export interface Subject {
  /** The answer's text, or null when it isn't the shape. */
  readonly read: (value: unknown) => SubjectText | null;
  /** The page's one line when it can't be shown. */
  readonly missing: string;
  /** The sentence a visitor can copy into their AI app, if the page has one. It holds nothing a Motif wrote. */
  readonly ask: string | null;
}

export interface SubjectInput extends Pick<PageInput, "origin" | "path" | "siteName" | "mcpUrl" | "accents" | "assets" | "flags" | "answer" | "copies" | "outcomeOf" | "now" | "tier"> {
  readonly subject: Subject;
}

/** Codes of a refused read that mean nobody can say there is such a thing: Fugue's own no, and Cadence not offering Fugue. */
const NO_SUCH: ReadonlySet<string | undefined> = new Set(["not_found", "not_offered"]);

/** What this visit may see of the one thing: itself, that there is none, or that it can't be shown now. */
export type SubjectSeen<T> =
  /** `readAt` and `madeAt` as in PanelSeen. */
  | { readonly shows: "subject"; readonly value: T; readonly readAt: number; readonly madeAt: number | null }
  | { readonly shows: "not_found" }
  /** Why, in a fixed word for the log, if its read says; `general` when Cadence couldn't plan the page at all. */
  | { readonly shows: "missing"; readonly why: string | null; readonly general: boolean };

/** The plan's status table (D-438), for a page and for a feed. `read` gives null for the wrong shape. */
export function subjectSeen<T>(input: Pick<PageInput, "answer" | "copies" | "outcomeOf" | "now" | "tier">, read: (value: unknown) => T | null): SubjectSeen<T> {
  const { answer } = input;
  const missing = (why: string | null, general = false): SubjectSeen<T> => ({ shows: "missing", why, general });
  if (answer.type !== "planned") return missing(null, answer.type === "unplanned");
  const item = answer.plan.type === "page" ? answer.plan.items.find((i) => i.type === "panel") : undefined;
  if (item === undefined) return { shows: "not_found" };
  const seen = panelSeen({ ...input, on: "own" }, answer, item, read);
  if (seen.shows === "note") return missing(seen.why);
  if (seen.shows === "nothing") return NO_SUCH.has(seen.code) ? { shows: "not_found" } : missing(seen.code ?? "empty");
  return { shows: "subject", value: seen.value, readAt: seen.readAt, madeAt: seen.madeAt };
}

export function composeSubject(input: SubjectInput): ComposedPage {
  const { flags, subject } = input;
  const seen = subjectSeen(input, subject.read);
  if (seen.shows === "not_found") return { page: "not_found" };
  if (seen.shows === "missing") return without(input, seen.general ? GENERAL_LINE : subject.missing, seen.why);

  const { value: text, madeAt } = seen;
  const { intro, sections } = cut([{ text: text.items }], { home: false, dress: false });
  const age: Block[] = madeAt === null ? [] : [{ kind: "paragraph", role: "as-of", inline: [{ kind: "text", text: asOf(madeAt, input.now) }] }];
  const first: Section = { id: "intro", level: 1, heading: text.title, byMotif: true, place: "main", blocks: [...age, ...text.intro, ...intro] };
  const connect = connectSection(input.mcpUrl, flags, false, new Set(), subject.ask ?? undefined);
  return {
    page: "ok",
    degraded: false,
    status: 200,
    bare: false,
    reasons: [],
    view: { ...frame(input), title: `${text.title} - ${input.siteName}`, path: input.path, links: [...text.links, ...feedLinks(input.origin, flags)], ...(text.description === undefined ? {} : { description: text.description }), ...(text.article === undefined ? {} : { article: text.article, pictured: { title: text.title, small: `Post by ${text.article.author}` } }), sections: [first, ...sections, ...(connect === null ? [] : [connect]), siteFooter(flags)] },
  };
}

const frame = ({ origin, siteName, accents, assets }: SubjectInput) => ({ origin, siteName, accents, assets });

/** The page without its subject: the Spine and one line, under the site's name, so it says nothing of what was asked for. */
function without(input: SubjectInput, line: string, why: string | null): ComposedPage {
  const { answer, flags, siteName } = input;
  const paused = answer.type === "paused";
  const connect = connectSection(input.mcpUrl, flags, paused, new Set());
  const first: Section = { id: "intro", level: 1, heading: siteName, place: "main", blocks: [missing(line, flags)] };
  return {
    page: paused ? "paused" : "ok",
    degraded: true,
    status: 503,
    bare: true,
    reasons: why === null ? [] : [why],
    view: { ...frame(input), title: siteName, path: null, sections: [first, ...(connect === null ? [] : [connect]), siteFooter(flags)] },
  };
}
