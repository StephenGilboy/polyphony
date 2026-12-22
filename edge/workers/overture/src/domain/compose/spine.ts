// The Spine (D-384): what every page shows from Overture's own config,
// needing no Motif, so any page still connects an agent and opens the chat
// with every Motif down. Pure. A Page may place the MCP URL or the chat
// itself (`site.mcp_url`, `site.chat`); what it places moves there, and is
// never shown twice or missing.
import type { SiteLink } from "../config.ts";
import type { Block, Inline, Section } from "../home.ts";

/** Which of this site's pages exist yet. */
export interface SpineFlags {
  /** /connect (OVT-0004). */
  readonly connectPage: boolean;
  /** /status (OVT-0012). */
  readonly statusPage: boolean;
}

export type SpinePart = "site.mcp_url" | "site.chat";

const t = (text: string): Inline => ({ kind: "text", text });

const PAUSED: Block = { kind: "paragraph", inline: [t("Paused by the owner. The MCP URL and the chat are paused too, so neither answers right now.")] };

function mcpUrl(url: string, connectPage: boolean): Block[] {
  return [
    { kind: "mcp-url", url },
    {
      kind: "steps",
      items: [
        [t("Open your agent's MCP settings. Some agents call them connectors.")],
        [t("Add a remote MCP server with the URL above.")],
        [t("Sign in with your email when your agent asks. There is no password.")],
      ],
    },
    ...(connectPage ? [{ kind: "paragraph", inline: [t("More help is on "), { kind: "page", label: "the connection page", path: "/connect" }, t(".")] } as const] : []),
  ];
}

const CHAT: Block = {
  kind: "paragraph",
  role: "chat-offer",
  inline: [t("No agent? "), { kind: "page", label: "Ask in the chat", path: "/chat" }, t(": the same questions in your browser, with nothing to install.")],
};

/** The section a Page gets where it places a part of the Spine. */
export function placedPart(part: SpinePart, url: string, flags: SpineFlags): Section {
  return part === "site.mcp_url"
    ? { id: "connect", level: 2, heading: "Connect your agent", place: "main", blocks: mcpUrl(url, flags.connectPage) }
    : { id: "chat-offer", level: 2, heading: "Ask in the chat", place: "main", blocks: [CHAT] };
}

/** The connect section, without the parts the Page placed; null when it placed both. */
export function connectSection(url: string, flags: SpineFlags, paused: boolean, placed: ReadonlySet<SpinePart>): Section | null {
  const withUrl = !placed.has("site.mcp_url");
  const withChat = !placed.has("site.chat");
  if (!withUrl && !withChat) return null;
  const blocks = [...(paused ? [PAUSED] : []), ...(withUrl ? mcpUrl(url, flags.connectPage) : []), ...(withChat ? [CHAT] : [])];
  return withUrl ? { id: "connect", level: 2, heading: "Connect your agent", place: "panel", blocks } : { id: "chat-offer", level: 2, heading: "Ask in the chat", place: "panel", blocks };
}

/** The Owner's links beside the home page's intro, from the site config: there whatever its words come from (D-383). */
export function siteLinks(links: readonly SiteLink[]): Block[] {
  return links.length === 0 ? [] : [{ kind: "links", label: "Elsewhere", items: links.map((l) => [{ kind: "link", label: l.label, href: l.href }]) }];
}

/** The footer every page carries, so the privacy notice, the terms and, once it exists, the status are one step from anywhere (OVT-0009, D-384). */
export function siteFooter(statusPage: boolean): Section {
  const links: Inline[][] = [[{ kind: "page", label: "Privacy notice", path: "/privacy" }], [{ kind: "page", label: "Terms of use", path: "/terms" }]];
  if (statusPage) links.push([{ kind: "page", label: "Status", path: "/status" }]);
  return { id: "about-site", level: 2, heading: "About this site", place: "footer", blocks: [{ kind: "list", items: links }] };
}
