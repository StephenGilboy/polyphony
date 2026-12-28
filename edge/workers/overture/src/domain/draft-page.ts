// A draft's page (FUG-0019, D-463): the whole draft, for the Owner to read
// before saying yes in the chat. Pure. Everything that publishing would make
// public can be read here: an address stands beside its link's words, a code
// block's language above it, and a Panel, whose content is live, by its name
// and arguments. A field this file doesn't know makes the draft unavailable,
// so nothing is left out in silence. No link in the draft is live, and the
// page runs no script.
import { type Fields, each, fields, line, outline, words } from "./compose/text.ts";
import { block } from "./compose/panels/read.ts";
import { siteFooter } from "./compose/spine.ts";
import type { DraftAnswer, ShownDraft } from "./draft-answer.ts";
import type { Block, Inline, PageAssets, PageView, Section } from "./home.ts";

export interface DraftPage {
  readonly status: 200 | 404 | 410 | 503;
  readonly view: PageView;
  /** For the log, in a fixed word: what the page says, or why it can't show the draft. */
  readonly reason: string;
}

const p = (text: string): Block => ({ kind: "paragraph", inline: [{ kind: "text", text }] });
const labelled = (label: string, text: string): Inline[] => [{ kind: "strong", text: `${label}:` }, words(` ${text}`)];

const CHANGE = {
  new: "Nothing is published at this address yet.",
  revision: "It replaces what is published at this address.",
  same: "It is the same as what is published at this address.",
  unknown: "What is published at this address can't be read right now, so this page can't say whether the draft is new.",
} as const;

const PANELS: Readonly<Record<string, string>> = {
  "fugue.latest": "latest posts and notes",
  "fugue.read": "a post",
  "tonic.profile": "profile",
  "site.mcp_url": "how to connect an AI app",
  "site.chat": "the way to the chat",
  "site.numbers": "numbers about the site",
};

/** Whether `f` holds `names` and nothing else; `also` may be left out. */
const holds = (f: Fields, names: readonly string[], also: readonly string[] = []) => names.every((n) => Object.hasOwn(f, n)) && Object.keys(f).every((k) => names.includes(k) || also.includes(k));

/** Each Block's members. */
const BLOCKS: Readonly<Record<string, readonly [names: readonly string[], also?: readonly string[]]>> = {
  text: [["kind", "text"]],
  code: [["kind", "text"], ["language"]],
  quote: [["kind", "text"], ["attribution"]],
  prompt: [["kind", "id", "question"]],
  poll: [["kind", "id", "question", "choices"]],
};

/** The members of a Text's tree: the tree itself, its nodes, and what stands in a line. */
const TREE: Readonly<Record<string, readonly string[]>> = {
  paragraph: ["kind", "content"],
  heading: ["kind", "level", "content"],
  list: ["kind", "ordered", "items"],
  text: ["kind", "text"],
  code: ["kind", "text"],
  emphasis: ["kind", "content"],
  strong: ["kind", "content"],
  link: ["kind", "content", "url"],
  soft_break: ["kind"],
};

/** Whether nothing in a Text's tree, nested at any depth, is unknown here. Called on a tree that has been drawn, so its depth has its limit. */
function knownTree(v: unknown): boolean {
  if (Array.isArray(v)) return v.every(knownTree);
  const f = fields(v);
  if (f === null) return true;
  const members = typeof f.kind === "string" && Object.hasOwn(TREE, f.kind) ? TREE[f.kind] : undefined;
  return members !== undefined && holds(f, members) && Object.values(f).every(knownTree);
}

/** Whether all that is inside a Block is known: its Text's tree, and a Poll's choices. */
function knownInside(f: Fields): boolean {
  if (f.kind === "poll") return Array.isArray(f.choices) && f.choices.every((c) => holds(fields(c) ?? {}, ["id", "label"]));
  if (f.kind !== "text" && f.kind !== "quote") return true;
  const text = fields(f.text);
  return text !== null && holds(text, ["nodes"]) && knownTree(text.nodes);
}

/** A Block with nothing in it to read, such as a quote of one space: said in words, with a quote's source, which is public all the same. */
function blank(f: Fields): Block[] {
  const by = line(f.attribution);
  return [p(f.kind === "quote" ? "A quote with nothing in it to read." : "A text with nothing in it to read."), ...(by === null ? [] : [{ kind: "paragraph", role: "date", inline: [words(`Quoted from: ${by}`)] } as const])];
}

/** A Prompt or a Poll with each id beside its question or choice. The writer picks the ids and fugue.read gives them to anyone, so the Owner reads them too. */
function asked(f: Fields): Block[] | null {
  const withId = (v: unknown, text: unknown): Inline[] | null => {
    const [id, says] = [line(v), line(text)];
    return id === null || says === null ? null : [words(`${says} (id: ${id})`)];
  };
  const question = withId(f.id, f.question);
  if (question === null) return null;
  const first = (label: string): Block => ({ kind: "paragraph", inline: [{ kind: "strong", text: label }, words(" "), ...question] });
  if (f.kind === "prompt") return [first("A question for readers:")];
  const choices = each(f.choices, (c) => withId(fields(c)?.id, fields(c)?.label));
  return choices === null ? null : [first("A poll:"), { kind: "list", items: choices }];
}

/** A UTC time, `2026-12-12T09:30:00Z`, as the document holds it but for its letters. */
const time = (v: unknown): string | null => (typeof v === "string" && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/.test(v) ? v.replace("T", " ").replace("Z", " UTC") : null);

function panel(f: Fields): Block[] | null {
  const args = fields(f.args);
  const kind = line(f.kind);
  if (args === null || kind === null || !holds(f, ["type", "kind", "args"])) return null;
  const given = Object.entries(args).map(([k, v]) => `${k}: ${typeof v === "string" ? v : JSON.stringify(v)}`);
  const name = Object.hasOwn(PANELS, kind) ? PANELS[kind] : undefined;
  // Its kind beside the words, so a Panel this page has no words for is named too.
  return [{ kind: "paragraph", inline: labelled("Shows here", `${name === undefined ? kind : `${name} (${kind})`}${given.length === 0 ? "" : `, with ${given.join(", ")}`}`) }];
}

function blocksOf(draft: ShownDraft, body: Fields): Block[] | null {
  const at = outline(2);
  const drawn = (v: unknown): Block[] | null => {
    const f = fields(v);
    const members = typeof f?.kind === "string" && Object.hasOwn(BLOCKS, f.kind) ? BLOCKS[f.kind] : undefined;
    if (f === null || members === undefined || !holds(f, ...members)) return null;
    const blocks = f.kind === "prompt" || f.kind === "poll" ? asked(f) : block(f, "written-out", at);
    if (blocks === null || !knownInside(f)) return null;
    if (blocks.length === 0) return blank(f);
    return f.kind !== "code" || typeof f.language !== "string" ? blocks : [{ kind: "paragraph", role: "date", inline: [words(`Code, ${f.language}:`)] }, ...blocks];
  };
  if (draft.kind === "post") return each(body.blocks, drawn)?.flat() ?? null;
  return (
    each(body.blocks, (v) => {
      const f = fields(v);
      if (f?.type === "panel") return panel(f);
      return f?.type === "block" && holds(f, ["type", "block"]) ? drawn(f.block) : null;
    })?.flat() ?? null
  );
}

const COMMON = ["slug", "title", "published", "updated", "revision", "blocks"];

/** The draft under its title, or null when it isn't a document this page can show whole. */
function draftSection(draft: ShownDraft): Section | null {
  const body = fields(draft.document);
  if (body === null || !holds(body, draft.kind === "post" ? [...COMMON, "summary", "tags"] : COMMON)) return null;
  const [title, published, updated, blocks] = [line(body.title), time(body.published), time(body.updated), blocksOf(draft, body)];
  const summary = draft.kind === "post" ? line(body.summary) : undefined;
  const tags = draft.kind === "post" ? each(body.tags, line) : [];
  if (title === null || published === null || updated === null || blocks === null || summary === null || tags === null || body.slug !== draft.slug || typeof body.revision !== "number") return null;
  const details = [
    labelled(draft.kind === "post" ? "Post" : "Page", draft.slug),
    labelled("Published date", published),
    labelled("Updated date", updated),
    labelled("Revision", String(body.revision)),
    ...(tags.length === 0 ? [] : [labelled("Tags", tags.join(", "))]),
  ];
  return {
    id: "draft",
    level: 2,
    heading: title,
    byMotif: true,
    place: "main",
    blocks: [p(CHANGE[draft.change ?? "unknown"]), { kind: "list", items: details }, ...(summary === undefined ? [] : [{ kind: "paragraph", role: "lead", inline: [words(summary)] } as const]), ...blocks],
  };
}

const top = (heading: string, ...blocks: readonly Block[]): Section => ({ id: "intro", level: 1, heading, place: "main", blocks });

const SAYS = {
  changed: { status: 410, section: top("This draft has changed", p("It was changed, published or deleted after this link was made, so the link shows nothing. Ask for a new link in your chat.")) },
  not_found: { status: 404, section: top("This link doesn't work", p("It has ended, or it never was a link to a draft. Ask for a new link in your chat.")) },
  paused: { status: 503, section: top("No draft can be shown right now", p("Paused by the owner.")) },
  unavailable: { status: 503, section: top("The draft can't be shown right now", p("Try again in a minute.")) },
} as const;

export function draftPage(answer: DraftAnswer, site: { readonly origin: string; readonly siteName: string; readonly assets: PageAssets; readonly postsPage?: boolean }): DraftPage {
  // The title is the same for every answer, so a tab or a link's preview shows nothing of the draft.
  const page = (status: DraftPage["status"], reason: string, sections: readonly Section[]): DraftPage => ({
    status,
    reason,
    // No path, so the page has no head tags (OVT-0016) and never repeats its secret address.
    view: { title: "Draft", origin: site.origin, path: null, siteName: site.siteName, accents: [], assets: site.assets, sections: [...sections, siteFooter({ statusPage: false, postsPage: site.postsPage ?? false })], still: true },
  });
  if (answer.draft === "shown") {
    const draft = draftSection(answer);
    if (draft === null) return page(503, "bad_document", [SAYS.unavailable.section]);
    const first = top("Draft. Not published.", { kind: "paragraph", role: "lead", inline: labelled("Draft code", answer.code) }, p("Before it is published, the question in your chat must show this same code."));
    const last: Section = { id: "publish", level: 2, heading: "To publish it, go back to your chat", place: "main", blocks: [p("This page can't publish or change anything.")] };
    return page(200, "shown", [first, draft, last]);
  }
  const { status, section } = SAYS[answer.draft];
  return page(status, answer.draft === "unavailable" ? answer.reason : answer.draft, [section]);
}
