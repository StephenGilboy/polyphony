// The Home page's model (D-80): what it says, in order, as data both
// renderers walk, so the HTML and its Markdown twin can't say different
// things. Pure. Fixed product sentences live here, naming nobody; the
// Owner's name, the site's name and description, the example questions and
// the links come from the site config (D-104).
import { ACCENTS } from "./accents.ts";
import type { ChatPanel } from "./chat-page.ts";
import { type PageInput, composePage } from "./compose/page.ts";
import type { SpineFlags } from "./compose/spine.ts";
import type { Showcase, ShowcaseFact, SiteConfig, SiteLink } from "./config.ts";

/** Whether /connect (OVT-0004) and /status (OVT-0012) exist yet; each story flips its flag and registers its page (FU-482). */
export const CONNECT_PAGE = false;
export const STATUS_PAGE = false;

export interface AssetRef {
  readonly href: string;
  readonly integrity: string;
}

/** The page shell's stylesheets, scripts and icons (D-261). */
export interface PageAssets {
  readonly tokens: AssetRef;
  readonly site: AssetRef;
  readonly accent: AssetRef;
  readonly page: AssetRef;
  /** The chat page's script (OVT-0006); only /chat loads it. */
  readonly chat: AssetRef;
  /** The favicon's path (FU-927); no hash, since browsers don't check SRI on an icon. */
  readonly icon: string;
  /** The site's picture for shared links (OVT-0016): its path, with the start of its hash because services keep a picture by its address, and the words on it. */
  readonly picture: { readonly href: string; readonly alt: string };
}

export interface HomePage {
  readonly title: string;
  readonly origin: string;
  readonly siteName: string;
  readonly ownerName: string;
  readonly description: string;
  readonly mcpUrl: string;
  readonly examples: readonly string[];
  readonly links: readonly SiteLink[];
  /** The Owner's "Built here" section, or null (FU-753). */
  readonly showcase: Showcase | null;
  readonly connectPage: boolean;
  readonly statusPage: boolean;
  readonly postsPage: boolean;
  readonly accents: readonly string[];
  readonly assets: PageAssets;
}

export function homePage(config: SiteConfig, assets: PageAssets, flags: SpineFlags = { connectPage: CONNECT_PAGE, statusPage: STATUS_PAGE, postsPage: false }): HomePage {
  return {
    title: config.siteName,
    origin: config.origin,
    siteName: config.siteName,
    ownerName: config.ownerName,
    description: config.description,
    mcpUrl: config.mcpUrl,
    examples: config.examples,
    links: config.links,
    showcase: config.showcase,
    connectPage: flags.connectPage,
    statusPage: flags.statusPage,
    postsPage: flags.postsPage,
    accents: ACCENTS,
    assets,
  };
}

// ------------------------------------------------------------ the sections

export type Inline =
  | { readonly kind: "text"; readonly text: string }
  /** A Motif's words (OVT-0010): text whose bare addresses the twin escapes, so that they aren't links. */
  | { readonly kind: "words"; readonly text: string }
  | { readonly kind: "strong"; readonly text: string }
  /** A Motif's emphasis (OVT-0010); `compose/text.ts` bounds how deep it nests. */
  | { readonly kind: "styled"; readonly tag: "em" | "strong"; readonly content: readonly Inline[] }
  | { readonly kind: "code"; readonly text: string }
  /** A configured link: live only if https (security 2). */
  | { readonly kind: "link"; readonly label: string; readonly href: string }
  /** A registered page of this site. */
  | { readonly kind: "page"; readonly label: string; readonly path: string };

export type Block =
  | { readonly kind: "paragraph"; readonly inline: readonly Inline[]; readonly role?: "lead" | "chat-offer" | "missing" | "as-of" | "date"; /** Only links: the HTML shows each as a button (OVT-0011). */ readonly look?: "buttons"; /** About a list or the page's state, not what the page is: never its description (OVT-0016). */ readonly aside?: true }
  /** A heading inside a section, under its h2. */
  | { readonly kind: "heading"; readonly level: 3 | 4 | 5 | 6; readonly inline: readonly Inline[] }
  /** A code block a keyboard can scroll; `language` names it. */
  | { readonly kind: "code"; readonly text: string; readonly language: string | null }
  | { readonly kind: "quote"; readonly blocks: readonly Block[] }
  /** With `cardsFrom`, each item is one code span and the HTML shows it as a card with Copy (OVT-0011), numbered from there. */
  | { readonly kind: "list"; readonly items: readonly (readonly Inline[])[]; readonly cardsFrom?: number }
  /** As a grid, each item under a large number (OVT-0011). */
  | { readonly kind: "steps"; readonly items: readonly (readonly Inline[])[]; readonly look?: "grid" }
  /** Posts as dated rows, each title a link to its Post (FUG-0010). Their titles are h2s, under the page's own h1. */
  | { readonly kind: "posts"; readonly items: readonly { readonly path: string; readonly title: string; readonly summary: string; readonly day: string }[] }
  | { readonly kind: "mcp-url"; readonly url: string }
  /** Example questions a visitor can copy into their agent, one by one. */
  | { readonly kind: "questions"; readonly items: readonly string[] }
  /** Facts about the work: a number, then what it counts (FU-753). */
  | { readonly kind: "facts"; readonly items: readonly ShowcaseFact[] }
  /** Configured links shown as actions, the first the main one (FU-753). */
  | { readonly kind: "actions"; readonly items: readonly SiteLink[] }
  /** Links beside the intro, without a heading of their own. */
  | { readonly kind: "links"; readonly label: string; readonly items: readonly (readonly Inline[])[] }
  /** The chat panel (OVT-0006): only the chat page has one. */
  | { readonly kind: "chat"; readonly panel: ChatPanel }
  /** Which Motif a Panel's section comes from (OVT-0010). The twin also says it is content, for an agent reading it. */
  | { readonly kind: "source"; readonly motif: string }
  /** Shown only when scripts don't run. */
  | { readonly kind: "noscript"; readonly inline: readonly Inline[] };

export interface Section {
  readonly id: string;
  readonly level: 1 | 2;
  readonly heading: string;
  /** Where the HTML puts it: the main flow, the raised panel, the showcase frame, or the footer. The intro and the panel sit side by side on a wide screen. */
  readonly place: "main" | "panel" | "showcase" | "footer";
  readonly blocks: readonly Block[];
  /** The heading is a Motif's words, so the twin makes no link of an address in it (OVT-0011). */
  readonly byMotif?: true;
  /** A Page's text after a Panel, with no heading of its own (OVT-0011): no id, heading or landmark. */
  readonly continues?: true;
  /** The site's name, shown above an h1 that is the Page's headline (OVT-0017). */
  readonly name?: string;
  /** One of a run of short sections shown side by side, each a way in (OVT-0017). The twin takes no notice of it. */
  readonly door?: true;
}

/** A page's own `rel` link in its head. */
export interface HeadLink {
  readonly rel: string;
  readonly href: string;
  readonly type?: string;
}

/** What a Post's page tells search engines and previews beside its description (OVT-0016): the title it shows, its dates as Fugue has them, and the Owner's display name. */
export interface Article {
  readonly headline: string;
  readonly published: string;
  readonly updated: string;
  readonly author: string;
}

/** What a Post's or Page's own picture says beside the site's host (OVT-0016): the title the page shows, and one small line. */
export interface Pictured {
  readonly title: string;
  readonly small: string;
}

/** Any page as both renderers take it: its title, the site's name, the accent set, the shell's assets and its sections. */
export interface PageView {
  readonly title: string;
  /** The site's configured origin. */
  readonly origin: string;
  /** The page's own path, which search engines and previews are told (OVT-0016); null for a page they get no tags of: an error, or a page for the Owner alone. */
  readonly path: string | null;
  /** Says what the page is in place of its first paragraph, which is the rule. */
  readonly description?: string;
  readonly links?: readonly HeadLink[];
  /** Only a Post's own page has it. */
  readonly article?: Article;
  /** Set only where a Post's or Page's title shows (OVT-0016): what its own picture says. */
  readonly pictured?: Pictured;
  /** The page's own picture for shared links, in place of the site's: like `assets.picture`. The shell names it, once it knows that the words can be drawn. */
  readonly picture?: PageAssets["picture"];
  readonly siteName: string;
  readonly accents: readonly string[];
  readonly assets: PageAssets;
  readonly sections: readonly Section[];
  /** The Home page's h1 is the site's name, or has it above, so it leaves out the header that repeats it and uses the wide layout. */
  readonly layout?: "home" | "chat";
  /** Scripts this page loads after the shell's own: a module of the shell's, with its SRI, or a third party's async script that can't carry one. */
  readonly scripts?: readonly PageScript[];
  /** Loads no script, the shell's own included, so it has no accent picker (a draft's page, FUG-0019). */
  readonly still?: true;
}

export type PageScript = { readonly kind: "module"; readonly ref: AssetRef } | { readonly kind: "async"; readonly href: string };

/** What the Home page gives the composer (OVT-0010): the Spine, and the Owner's own words from the site config. It has no Panel yet (OVT-0011). */
export function homeInput(model: HomePage): Omit<PageInput, "answer" | "kinds" | "copies" | "outcomeOf" | "now"> {
  return {
    place: "home",
    origin: model.origin,
    path: "/",
    siteName: model.siteName,
    ownerName: model.ownerName,
    mcpUrl: model.mcpUrl,
    accents: model.accents,
    assets: model.assets,
    flags: { connectPage: model.connectPage, statusPage: model.statusPage, postsPage: model.postsPage },
    head: { origin: "config", title: model.title, heading: model.siteName, blocks: [{ kind: "paragraph", role: "lead", inline: [t(model.description)] }] },
    links: model.links,
    numbers: [],
    own: ownSections(model).map((section) => ({ origin: "config", section })),
    tier: "public",
    on: "composed",
  };
}

/** The Home page with nothing asked of Cadence, as it is while PAGES isn't set. */
export function homeView(model: HomePage): PageView {
  const composed = composePage({ ...homeInput(model), answer: { type: "not_asked" }, kinds: new Map(), copies: new Map(), outcomeOf: () => ({ type: "note" }), now: 0 });
  // Only a planned Page can be not found, and nothing was planned.
  if (composed.page === "not_found") throw new Error("the home page is never not found");
  return composed.view;
}

/** Where a person sees and revokes their Grants: Fermata's page on the MCP URL's host; null if that URL doesn't parse. */
export function grantsHref(mcpUrl: string): string | null {
  return URL.canParse(mcpUrl) ? new URL("/oauth/grants", mcpUrl).href : null;
}

const t = (text: string): Inline => ({ kind: "text", text });

/** The Home page's own sections after the Spine's, in D-80's order, without the lockdown section (D-369) and each thing said once (FU-748). */
function ownSections(model: HomePage): Section[] {
  return [...(model.showcase === null ? [] : [showcaseSection(model.showcase)]), { id: "ask", level: 2, heading: "Then ask", place: "main", blocks: [{ kind: "questions", items: model.examples }] }];
}

/** What the Owner built, shown under the intro and the panel (FU-753); a list left empty adds nothing. */
function showcaseSection(s: Showcase): Section {
  const blocks: Block[] = [{ kind: "paragraph", inline: [t(s.text)] }];
  if (s.facts.length > 0) blocks.push({ kind: "facts", items: s.facts });
  if (s.links.length > 0) blocks.push({ kind: "actions", items: s.links });
  return { id: "built-here", level: 2, heading: s.heading, place: "showcase", blocks };
}
