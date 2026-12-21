// The Home page's model (D-80): what it says, in order, as data both
// renderers walk, so the HTML and its Markdown twin can't say different
// things. Pure. Fixed product sentences live here, naming nobody; the
// Owner's name, the site's name and description, the example questions and
// the links come from the site config (D-104).
import { ACCENTS } from "./accents.ts";
import type { ChatPanel } from "./chat-page.ts";
import type { Showcase, ShowcaseFact, SiteConfig, SiteLink } from "./config.ts";

/** Whether /connect (OVT-0004) and /chat (OVT-0006, released by OVT-0007) exist yet; each story flips its flag and registers its page (FU-482). */
export const CONNECT_PAGE = false;
export const CHAT = true;

export interface AssetRef {
  readonly href: string;
  readonly integrity: string;
}

/** The page shell's stylesheets and scripts (D-261). */
export interface PageAssets {
  readonly tokens: AssetRef;
  readonly site: AssetRef;
  readonly accent: AssetRef;
  readonly page: AssetRef;
  /** The chat page's script (OVT-0006); only /chat loads it. */
  readonly chat: AssetRef;
}

export interface HomePage {
  readonly title: string;
  readonly siteName: string;
  readonly ownerName: string;
  readonly description: string;
  readonly mcpUrl: string;
  readonly examples: readonly string[];
  readonly links: readonly SiteLink[];
  /** The Owner's "Built here" section, or null (FU-753). */
  readonly showcase: Showcase | null;
  readonly connectPage: boolean;
  readonly chat: boolean;
  readonly accents: readonly string[];
  readonly assets: PageAssets;
}

export function homePage(config: SiteConfig, assets: PageAssets, flags: { readonly connectPage: boolean; readonly chat: boolean } = { connectPage: CONNECT_PAGE, chat: CHAT }): HomePage {
  return {
    title: `Connect your agent - ${config.siteName}`,
    siteName: config.siteName,
    ownerName: config.ownerName,
    description: config.description,
    mcpUrl: config.mcpUrl,
    examples: config.examples,
    links: config.links,
    showcase: config.showcase,
    connectPage: flags.connectPage,
    chat: flags.chat,
    accents: ACCENTS,
    assets,
  };
}

// ------------------------------------------------------------ the sections

export type Inline =
  | { readonly kind: "text"; readonly text: string }
  | { readonly kind: "strong"; readonly text: string }
  /** A configured link: live only if https (security 2). */
  | { readonly kind: "link"; readonly label: string; readonly href: string }
  /** A registered page of this site. */
  | { readonly kind: "page"; readonly label: string; readonly path: string };

export type Block =
  | { readonly kind: "paragraph"; readonly inline: readonly Inline[]; readonly role?: "lead" | "chat-offer" }
  | { readonly kind: "list"; readonly items: readonly (readonly Inline[])[] }
  | { readonly kind: "steps"; readonly items: readonly (readonly Inline[])[] }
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
  /** Shown only when scripts don't run. */
  | { readonly kind: "noscript"; readonly inline: readonly Inline[] };

export interface Section {
  readonly id: string;
  readonly level: 1 | 2;
  readonly heading: string;
  /** Where the HTML puts it: the main flow, the raised panel, the showcase frame, or the footer. The intro and the panel sit side by side on a wide screen. */
  readonly place: "main" | "panel" | "showcase" | "footer";
  readonly blocks: readonly Block[];
}

/** Any page as both renderers take it: its title, the site's name, the accent set, the shell's assets and its sections. */
export interface PageView {
  readonly title: string;
  readonly siteName: string;
  readonly accents: readonly string[];
  readonly assets: PageAssets;
  readonly sections: readonly Section[];
  /** The Home page's h1 is the site's name, so it leaves out the header that repeats it and uses the wide layout. */
  readonly layout?: "home" | "chat";
  /** Scripts this page loads after the shell's own: a module of the shell's, with its SRI, or a third party's async script that can't carry one. */
  readonly scripts?: readonly PageScript[];
}

export type PageScript = { readonly kind: "module"; readonly ref: AssetRef } | { readonly kind: "async"; readonly href: string };

/** The footer every page carries, so the privacy notice and the terms are one step from anywhere (OVT-0009). */
export function siteFooter(): Section {
  return { id: "about-site", level: 2, heading: "About this site", place: "footer", blocks: [{ kind: "list", items: [[{ kind: "page", label: "Privacy notice", path: "/privacy" }], [{ kind: "page", label: "Terms of use", path: "/terms" }]] }] };
}

export function homeView(model: HomePage): PageView {
  return { title: model.title, siteName: model.siteName, accents: model.accents, assets: model.assets, sections: sections(model), layout: "home" };
}

/** Where a person sees and revokes their Grants: Fermata's page on the MCP URL's host; null if that URL doesn't parse. */
export function grantsHref(mcpUrl: string): string | null {
  return URL.canParse(mcpUrl) ? new URL("/oauth/grants", mcpUrl).href : null;
}

const t = (text: string): Inline => ({ kind: "text", text });

/** The Home page's sections, in D-80's order, without the lockdown section (D-369) and each thing said once (FU-748). */
export function sections(model: HomePage): Section[] {
  const intro: Block[] = [{ kind: "paragraph", role: "lead", inline: [t(model.description)] }];
  if (model.links.length > 0) intro.push({ kind: "links", label: "Elsewhere", items: model.links.map((l) => [{ kind: "link", label: l.label, href: l.href }]) });
  return [
    { id: "intro", level: 1, heading: model.siteName, place: "main", blocks: intro },
    {
      id: "connect",
      level: 2,
      heading: "Connect your agent",
      place: "panel",
      blocks: [
        { kind: "mcp-url", url: model.mcpUrl },
        {
          kind: "steps",
          items: [
            [t("Open your agent's MCP settings. Some agents call them connectors.")],
            [t("Add a remote MCP server with the URL above.")],
            [t("Sign in with your email when your agent asks. There is no password.")],
          ],
        },
        ...(model.connectPage ? [{ kind: "paragraph", inline: [t("More help is on "), { kind: "page", label: "the connection page", path: "/connect" }, t(".")] } as const] : []),
        {
          kind: "paragraph",
          role: "chat-offer",
          inline: model.chat
            ? [t("No agent? "), { kind: "page", label: "Ask in the chat", path: "/chat" }, t(": the same questions in your browser, with nothing to install.")]
            : [t("No agent? A chat in your browser, with nothing to install, is coming soon.")],
        },
      ],
    },
    ...(model.showcase === null ? [] : [showcaseSection(model.showcase)]),
    { id: "ask", level: 2, heading: "Then ask", place: "main", blocks: [{ kind: "questions", items: model.examples }] },
    siteFooter(),
  ];
}

/** What the Owner built, shown under the intro and the panel (FU-753); a list left empty adds nothing. */
function showcaseSection(s: Showcase): Section {
  const blocks: Block[] = [{ kind: "paragraph", inline: [t(s.text)] }];
  if (s.facts.length > 0) blocks.push({ kind: "facts", items: s.facts });
  if (s.links.length > 0) blocks.push({ kind: "actions", items: s.links });
  return { id: "built-here", level: 2, heading: s.heading, place: "showcase", blocks };
}
