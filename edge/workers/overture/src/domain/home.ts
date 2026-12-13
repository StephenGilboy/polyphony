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
const strong = (text: string): Inline => ({ kind: "strong", text });

/** The Home page's sections, in D-80's order. */
export function sections(model: HomePage): Section[] {
  const grants = grantsHref(model.mcpUrl);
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
    {
      id: "lockdown",
      level: 2,
      heading: "How the lockdown works",
      place: "main",
      blocks: [
        {
          kind: "list",
          items: [
            [strong("Scopes:"), t(" your agent gets only the Scopes you approve. A Visitor can hold Public scopes only; Private scopes are the Owner's alone.")],
            [strong("Expiry:"), t(" every connection, called a Grant, ends by itself after a set time. Your agent then asks you to sign in again.")],
            [strong("Revocation:"), t(" a revoked Grant stops working from its next call.")],
            [strong("Last used:"), t(" each Grant records when it was last used, for you and the Owner to see.")],
          ],
        },
        // Fermata's Grants page, on the MCP URL's host (D-87: a plain link, nothing shared). The link leads its line, short, so it never wraps and its focus ring stays whole.
        ...(grants === null ? [] : [{ kind: "paragraph", inline: [{ kind: "link", label: "Your connections", href: grants }, t(": see each one and revoke it.")] } as const]),
        ...(model.connectPage ? [{ kind: "paragraph", inline: [t("The full story is on "), { kind: "page", label: "the connection page", path: "/connect" }, t(".")] } as const] : []),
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
