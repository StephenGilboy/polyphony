// The Home page's model (D-80): what it says, in order, as data both
// renderers walk, so the HTML and its Markdown twin can't say different
// things. Pure. Fixed product sentences live here, naming nobody; the
// Owner's name, the site's name and description, the example questions and
// the links come from the site config (D-104).
import { ACCENTS } from "./accents.ts";
import type { SiteConfig, SiteLink } from "./config.ts";

/** Whether /connect (OVT-0004) and /chat (OVT-0006) exist yet; each story flips its flag and registers its page (FU-482). */
export const CONNECT_PAGE = false;
export const CHAT = false;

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
}

export interface HomePage {
  readonly title: string;
  readonly siteName: string;
  readonly ownerName: string;
  readonly description: string;
  readonly mcpUrl: string;
  readonly examples: readonly string[];
  readonly links: readonly SiteLink[];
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
  | { readonly kind: "mcp-url"; readonly url: string };

export interface Section {
  readonly id: string;
  readonly level: 1 | 2;
  readonly heading: string;
  /** Where the HTML puts it: the main flow, the raised panel, or the footer. */
  readonly place: "main" | "panel" | "footer";
  readonly blocks: readonly Block[];
}

/** Any page as both renderers take it: its title, the site's name, the accent set, the shell's assets and its sections. */
export interface PageView {
  readonly title: string;
  readonly siteName: string;
  readonly accents: readonly string[];
  readonly assets: PageAssets;
  readonly sections: readonly Section[];
}

/** The footer every page carries, so the privacy notice and the terms are one step from anywhere (OVT-0009). */
export function siteFooter(): Section {
  return { id: "about-site", level: 2, heading: "About this site", place: "footer", blocks: [{ kind: "list", items: [[{ kind: "page", label: "Privacy notice", path: "/privacy" }], [{ kind: "page", label: "Terms of use", path: "/terms" }]] }] };
}

export function homeView(model: HomePage): PageView {
  return { title: model.title, siteName: model.siteName, accents: model.accents, assets: model.assets, sections: sections(model) };
}

/** Where a person sees and revokes their Grants: Fermata's page on the MCP URL's host; null if that URL doesn't parse. */
export function grantsHref(mcpUrl: string): string | null {
  return URL.canParse(mcpUrl) ? new URL("/oauth/grants", mcpUrl).href : null;
}

const t = (text: string): Inline => ({ kind: "text", text });

/** The Home page's sections, in D-80's order, without the lockdown section (D-369). */
export function sections(model: HomePage): Section[] {
  const out: Section[] = [
    {
      id: "intro",
      level: 1,
      heading: model.siteName,
      place: "main",
      blocks: [
        { kind: "paragraph", role: "lead", inline: [t(model.description)] },
        { kind: "paragraph", inline: [t(`This is ${model.ownerName}'s personal MCP server. Connect your own AI agent to it, then ask your agent about ${model.ownerName}.`)] },
      ],
    },
    {
      id: "connect",
      level: 2,
      heading: "Connect your agent",
      place: "panel",
      blocks: [
        { kind: "paragraph", inline: [t("Add this MCP URL to your agent:")] },
        { kind: "mcp-url", url: model.mcpUrl },
        {
          kind: "paragraph",
          role: "chat-offer",
          inline: model.chat
            ? [t("No agent? "), { kind: "page", label: "Ask in the chat", path: "/chat" }, t(": the same questions in your browser, with nothing to install.")]
            : [t("No agent? A chat in your browser, with nothing to install, is coming here soon.")],
        },
      ],
    },
    {
      id: "add",
      level: 2,
      heading: "Add it to your agent",
      place: "main",
      blocks: [
        {
          kind: "steps",
          items: [
            [t("Open your agent's settings for MCP servers. Some agents call them connectors or integrations.")],
            [t("Add a remote MCP server and paste the URL above.")],
            [t("When your agent opens a sign-in page, enter your email address and follow the link you are sent. There is no password.")],
            [t("Ask your agent a question, like the ones below.")],
          ],
        },
        ...(model.connectPage ? [{ kind: "paragraph", inline: [t("More help is on "), { kind: "page", label: "the connection page", path: "/connect" }, t(".")] } as const] : []),
      ],
    },
    {
      id: "ask",
      level: 2,
      heading: "What your agent can ask",
      place: "main",
      blocks: [
        { kind: "paragraph", inline: [t("Once it is connected, your agent can ask things like:")] },
        { kind: "list", items: model.examples.map((e) => [t(e)]) },
      ],
    },
  ];
  if (model.links.length > 0) {
    out.push({
      id: "elsewhere",
      level: 2,
      heading: "Elsewhere on this site",
      place: "footer",
      blocks: [{ kind: "list", items: model.links.map((l) => [{ kind: "link", label: l.label, href: l.href }]) }],
    });
  }
  out.push(siteFooter());
  return out;
}
