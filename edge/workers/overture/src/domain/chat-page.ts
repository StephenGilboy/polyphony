// The chat page's model (OVT-0006, D-80, layout B): what /chat says, as
// data the HTML renderer walks. Pure. With the chat configured it is the
// panel (model picker, conversation, question form, live regions) whose
// conversation the page's script runs; without it, one sentence and the
// way to connect an agent. Everything shown comes from this file, the
// site config, the chat config and the model list; nothing typed is ever part of it.
import { ACCENTS } from "./accents.ts";
import { type ChatCode, refusal } from "./chat/answers.ts";
import type { ChatConfig } from "./chat/config.ts";
import { CHAT_MODELS, DEFAULT_MODEL } from "./chat/models.ts";
import { phrasesFor } from "./chat/phrases.ts";
import { type LinkPlace, linkPlaces } from "./chat/places.ts";
import { siteFooter } from "./compose/spine.ts";
import type { SiteConfig } from "./config.ts";
import { CONNECT_PAGE, STATUS_PAGE, type Inline, type PageAssets, type PageScript, type PageView, type Section } from "./home.ts";
import { TURNSTILE_ORIGIN } from "./headers.ts";
import { duration } from "./legal/privacy.ts";

export interface ChatPanel {
  readonly title: string;
  readonly sitekey: string;
  readonly callable: readonly { readonly id: string; readonly label: string }[];
  readonly disabled: readonly { readonly label: string; readonly provider: string }[];
  readonly defaultModel: string;
  readonly messageChars: number;
  /** The history limits the service trims to (OVT-0005), so the page never sends more than the service keeps. */
  readonly historyTurns: number;
  readonly historyChars: number;
  readonly places: readonly LinkPlace[];
  readonly phrases: Readonly<Record<string, string>>;
  readonly examples: readonly string[];
  readonly note: string;
  readonly connectHref: string;
  /** The service's own words for the refusals the page can tell before sending (D-123). */
  readonly refusals: Readonly<Record<"failed" | "human" | "model" | "too_long", string>>;
}

export interface ChatPage {
  readonly title: string;
  readonly origin: string;
  readonly siteName: string;
  readonly ownerName: string;
  readonly accents: readonly string[];
  readonly assets: PageAssets;
  readonly connectHref: string;
  /** Null when the chat isn't configured: the page says so. */
  readonly panel: ChatPanel | null;
  /** Where the page loads Turnstile's script from: Cloudflare's, always, apart from the a11y suite's same-origin stub (it fetches nothing outside). */
  readonly turnstileScript: string;
}

/** How long a chat session lasts, in the largest whole unit (D-123). */
export function sessionLength(seconds: number): string {
  return `A chat session lasts ${duration(seconds)}.`;
}

/** `/connect` once it exists (OVT-0004), the home page until then. */
export const connectHref = (connectPage: boolean): string => (connectPage ? "/connect" : "/");

/** The panel's title: a shell-style path from the Owner's name, letters and digits only. */
function panelTitle(ownerName: string): string {
  const slug = ownerName.normalize("NFKD").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
  return `~/ask${slug === "" ? "" : `-${slug}`}`;
}

/** The questions under "Try asking": the same for every site, since only the name in them is the Owner's. Public Tools can answer each. */
const examples = (ownerName: string): string[] => [
  `What is ${ownerName} working on right now?`,
  `What projects has ${ownerName} built?`,
  `What are ${ownerName}'s strongest technical skills?`,
  `Summarize ${ownerName}'s work history.`,
  `How can I get in touch with ${ownerName}?`,
];

export function chatPage(config: SiteConfig, chat: ChatConfig | null, assets: PageAssets, connectPage: boolean = CONNECT_PAGE): ChatPage {
  const href = connectHref(connectPage);
  const panel: ChatPanel | null =
    chat === null
      ? null
      : {
          title: panelTitle(config.ownerName),
          sitekey: chat.sitekey,
          callable: CHAT_MODELS.flatMap((m) => (m.callable ? [{ id: m.id, label: m.label }] : [])),
          disabled: CHAT_MODELS.flatMap((m) => (m.callable ? [] : [{ label: m.label, provider: m.provider }])),
          defaultModel: DEFAULT_MODEL,
          messageChars: chat.limits.messageChars,
          historyTurns: chat.limits.historyTurns,
          historyChars: chat.limits.historyChars,
          places: linkPlaces(config),
          phrases: phrasesFor(config.ownerName),
          examples: examples(config.ownerName),
          note: `A quick check that you're human runs before your first question. The model can read only public Tools. Each model has a daily limit; when it runs out, connect your own agent. ${sessionLength(chat.sessionSeconds)}`,
          connectHref: href,
          refusals: { failed: say("failed", connectPage), human: say("human", connectPage), model: say("model", connectPage), too_long: say("too_long", connectPage) },
        };
  return { title: `Ask about ${config.ownerName} - ${config.siteName}`, origin: config.origin, siteName: config.siteName, ownerName: config.ownerName, accents: ACCENTS, assets, connectHref: href, panel, turnstileScript: TURNSTILE_SCRIPT };
}

/** Turnstile's script, rendered explicitly by chat.js; it must not be proxied or cached, so it carries no SRI. */
export const TURNSTILE_SCRIPT = `${TURNSTILE_ORIGIN}/turnstile/v0/api.js?render=explicit`;

const say = (code: ChatCode, connectPage: boolean): string => refusal(code, connectPage).body.message;

const t = (text: string): Inline => ({ kind: "text", text });
const connect = (href: string): Inline => ({ kind: "page", label: "Connect your own agent", path: href });

export function chatView(model: ChatPage): PageView {
  const heading = `Ask about ${model.ownerName}`;
  const main: Section =
    model.panel === null
      ? {
          id: "chat",
          level: 1,
          heading,
          place: "main",
          blocks: [
            { kind: "paragraph", aside: true, inline: [t("The chat isn't available right now.")] },
            { kind: "paragraph", aside: true, inline: [connect(model.connectHref), t(" to ask your questions there.")] },
          ],
        }
      : {
          id: "chat",
          level: 1,
          heading,
          place: "main",
          blocks: [
            { kind: "paragraph", role: "lead", inline: [t(`Ask about ${model.ownerName}'s work, projects and skills. Answers come from public Tools. Nothing you type is stored.`)] },
            { kind: "chat", panel: model.panel },
            { kind: "noscript", inline: [t("The chat needs JavaScript. "), connect(model.connectHref), t(" instead.")] },
          ],
        };
  const scripts: readonly PageScript[] = model.panel === null ? [] : [{ kind: "module", ref: model.assets.chat }, { kind: "async", href: model.turnstileScript }];
  return { title: model.title, origin: model.origin, path: "/chat", siteName: model.siteName, accents: model.accents, assets: model.assets, sections: [main, siteFooter(STATUS_PAGE)], layout: "chat", scripts };
}
