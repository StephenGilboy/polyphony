// The Spine (D-384): what every page shows from Overture's own config,
// needing no Motif, so any page still connects an agent and opens the chat
// with every Motif down. Pure. A Page may place the MCP URL or the chat
// itself (`site.mcp_url`, `site.chat`); what it places moves there, and is
// never shown twice or missing.
import type { SiteLink } from "../config.ts";
import type { Block, Inline, Section } from "../home.ts";
import { POSTS_PATH } from "../posts.ts";

/** Which of this site's pages exist yet. */
export interface SpineFlags {
  /** /connect (OVT-0004). */
  readonly connectPage: boolean;
  /** /status (OVT-0012). */
  readonly statusPage: boolean;
  /** /posts (FUG-0010), while the reading pages are offered (posts.ts). */
  readonly postsPage: boolean;
}

export type SpinePart = "site.mcp_url" | "site.chat";

const t = (text: string): Inline => ({ kind: "text", text });

const PAUSED: Block = { kind: "paragraph", inline: [t("Paused by the owner. Connecting an app and the chat are paused too, so neither answers right now.")] };

/** For someone who may never have heard of MCP: explained here, once (D-455). */
const FIRST: Block = { kind: "paragraph", inline: [t("Ask from an app you already use, such as Claude. It connects through MCP, a standard way for AI apps to use other services.")] };

/** `ask` is a sentence to copy once the app is connected, on a page about one thing (FUG-0010). */
function mcpUrl(url: string, connectPage: boolean, ask?: string): Block[] {
  return [
    FIRST,
    { kind: "mcp-url", url },
    {
      kind: "steps",
      items: [
        [t("Open your app's connector settings. Some apps call them MCP settings.")],
        [t("Add a custom connector with the address above.")],
        [t("Sign in with your email when your app asks. There is no password.")],
      ],
    },
    ...(connectPage ? [{ kind: "paragraph", inline: [t("More help is on "), { kind: "page", label: "the connection page", path: "/connect" }, t(".")] } as const] : []),
    ...(ask === undefined ? [] : [{ kind: "paragraph", inline: [t("Then ask it about this post:")] } as const, { kind: "questions", items: [ask] } as const]),
  ];
}

const CHAT: Block = {
  kind: "paragraph",
  role: "chat-offer",
  inline: [t("No AI app? "), { kind: "page", label: "Ask in the chat", path: "/chat" }, t(": the same questions in your browser, with nothing to install.")],
};

const connect = (place: "main" | "panel", blocks: readonly Block[]): Section => ({ id: "connect", level: 2, heading: "Connect your AI app", place, blocks });

/** The section a Page gets where it places a part of the Spine. The chat's line goes with the MCP URL unless the Page placed the chat too (D-455). */
export function placedPart(part: SpinePart, url: string, flags: SpineFlags, placed: ReadonlySet<SpinePart>): Section {
  return part === "site.mcp_url"
    ? connect("main", [...mcpUrl(url, flags.connectPage), ...(placed.has("site.chat") ? [] : [CHAT])])
    : { id: "chat-offer", level: 2, heading: "Ask in the chat", place: "main", blocks: [CHAT] };
}

/** The connect panel, without the chat's line if the Page placed the chat; null when the Page placed the MCP URL. */
export function connectSection(url: string, flags: SpineFlags, paused: boolean, placed: ReadonlySet<SpinePart>, ask?: string): Section | null {
  if (placed.has("site.mcp_url")) return null;
  return connect("panel", [...(paused ? [PAUSED] : []), ...mcpUrl(url, flags.connectPage, ask), ...(placed.has("site.chat") ? [] : [CHAT])]);
}

/** The Owner's links beside the home page's intro, from the site config: there whatever its words come from (D-383). */
export function siteLinks(links: readonly SiteLink[]): Block[] {
  return links.length === 0 ? [] : [{ kind: "links", label: "Elsewhere", items: links.map((l) => [{ kind: "link", label: l.label, href: l.href }]) }];
}

/** The footer every page carries, so the Posts, the privacy notice, the terms and, once it exists, the status are one step from anywhere (OVT-0009, D-384). */
export function siteFooter({ statusPage, postsPage }: Pick<SpineFlags, "statusPage" | "postsPage">): Section {
  const links: Inline[][] = [...(postsPage ? [[{ kind: "page", label: "Posts", path: POSTS_PATH } as const]] : []), [{ kind: "page", label: "Privacy notice", path: "/privacy" }], [{ kind: "page", label: "Terms of use", path: "/terms" }]];
  if (statusPage) links.push([{ kind: "page", label: "Status", path: "/status" }]);
  return { id: "about-site", level: 2, heading: "About this site", place: "footer", blocks: [{ kind: "list", items: links }] };
}
