// The site Overture hands the a11y testkit (D-121): its page registry, sample
// page models, HTML routes, headers module and assets folder. The testkit
// serves the folder at /assets/, so the samples' asset references point
// there, with SRI hashes of the same files (D-261's manifest holds the real
// /connect/assets/ ones, and a Workers-pool test proves those serve the same
// bytes). The configured chat (FU-198) loads a same-origin Turnstile stub,
// is served with its own CSP, and is answered by the Worker's own stream
// (converse) with a scripted fake model and Tool, so the suite listens to a
// real answer without any network or spend.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { chatPage } from "../../src/domain/chat-page.ts";
import { parseChatConfig } from "../../src/domain/chat/config.ts";
import { turnOf } from "../../src/domain/chat/history.ts";
import { type McpTool, opening } from "../../src/domain/chat/loop.ts";
import { callableModel } from "../../src/domain/chat/models.ts";
import { toolPhrase } from "../../src/domain/chat/phrases.ts";
import { systemPrompt } from "../../src/domain/chat/prompt.ts";
import { setCookie } from "../../src/domain/chat/session.ts";
import { converse } from "../../src/shell/chat/converse.ts";
import { parseSiteConfig } from "../../src/domain/config.ts";
import { homePage, homeView, type PageAssets } from "../../src/domain/home.ts";
import { COMPONENTS } from "../../src/domain/legal/facts.ts";
import { privacyPage } from "../../src/domain/legal/privacy.ts";
import { termsPage } from "../../src/domain/legal/terms.ts";
import { RETENTION } from "../../src/shell/retention.ts";
import { pageHeaders } from "../../src/domain/headers.ts";
import { ACCENTS, ACCENT_STORAGE_KEY, HTML_ROUTES, pageRegistry } from "../../src/domain/pages.ts";
import { chatBindings } from "./chat.ts";
import { scriptedAi } from "./fake-ai.ts";
import { composedSamples, listSamples, postSamples } from "./composed-samples.ts";
import { fakePublicChat } from "./fake-public-chat.ts";
import { LOCAL_MCP_URL, siteVars } from "./site.ts";

export const ASSETS_DIR = fileURLToPath(new URL("../../public/connect/assets/", import.meta.url));

const sri = (file: string) => `sha384-${createHash("sha384").update(readFileSync(`${ASSETS_DIR}${file}`)).digest("base64")}`;

export const TESTKIT_ASSETS: PageAssets = {
  tokens: { href: "/assets/tokens.css", integrity: sri("tokens.css") },
  site: { href: "/assets/overture.css", integrity: sri("overture.css") },
  accent: { href: "/assets/accent.js", integrity: sri("accent.js") },
  page: { href: "/assets/page.js", integrity: sri("page.js") },
  chat: { href: "/assets/chat.js", integrity: sri("chat.js") },
  icon: "/assets/favicon.svg",
  picture: { href: "/assets/preview.png", alt: "A picture" },
};

function config(vars: Record<string, string>) {
  const c = parseSiteConfig(vars);
  if (!c.ok) throw new Error(`sample config refused: ${c.keys.join(", ")}`);
  return c.config;
}

/** The sample home pages: the plain sample, and one with long text and no links. */
export const homeSamples = [
  homePage(config(siteVars(LOCAL_MCP_URL)), TESTKIT_ASSETS),
  homePage(
    config({
      ...siteVars("https://a-rather-long-subdomain-name.example-owner-site.example.com/mcp"),
      SITE_NAME: "An Example Site With A Rather Long Name",
      SITE_DESCRIPTION: "A personal MCP server with a longer description, so the page has to wrap it at phone width without losing anything or scrolling sideways.",
      SITE_LINKS: "[]",
    }),
    TESTKIT_ASSETS,
  ),
];

/** The sample privacy notices: the plain sample, and one listing every component under a long site name (titles must differ). */
export const privacySamples = [
  privacyPage(config(siteVars(LOCAL_MCP_URL)), TESTKIT_ASSETS, RETENTION),
  privacyPage(
    config({ ...siteVars(LOCAL_MCP_URL), SITE_NAME: "An Example Site With A Rather Long Name", LIVE_COMPONENTS: JSON.stringify(COMPONENTS) }),
    TESTKIT_ASSETS,
    RETENTION,
  ),
];

/** The sample terms: the plain sample, and one with a long site name and licence (titles must differ). */
export const termsSamples = [
  termsPage(config(siteVars(LOCAL_MCP_URL)), TESTKIT_ASSETS),
  termsPage(
    config({ ...siteVars(LOCAL_MCP_URL), SITE_NAME: "An Example Site With A Rather Long Name", CONTENT_LICENCE: "An Example Licence With A Long Name, Version 4.0" }),
    TESTKIT_ASSETS,
  ),
];

/** Where the samples load Turnstile from: a stub the suite serves, since it fetches nothing from another origin. */
export const TURNSTILE_STUB = "/__site/turnstile.js";

/**
 * The stand-in for Turnstile's explicit-render API (render, execute, reset),
 * passing every check at once with a made-up token. Test-only: never in
 * public/, so no build of the Worker can serve it.
 */
export const TURNSTILE_STUB_SCRIPT = `(() => {
  let options = null;
  window.turnstile = {
    render(_container, o) { options = o; return "a11y-widget"; },
    execute() { options?.callback?.("a11y-turnstile-token"); },
    reset() {},
  };
})();
`;

const chatSite = config(siteVars(LOCAL_MCP_URL));
const chatConfig = (() => {
  const fakeGuard = { getByName: () => undefined };
  const fakeLimit = { limit: () => undefined };
  const c = parseChatConfig({ POLYPHONY_ENVIRONMENT: "local", ...chatBindings(), CHAT_GUARD: fakeGuard, CHAT_IP_LIMIT: fakeLimit, CHAT_SESSION_LIMIT: fakeLimit }, chatSite.origin);
  if (!c.ok) throw new Error(`sample chat config refused: ${c.keys.join(", ")}`);
  return c.chat;
})();

/** The sample chat pages (OVT-0006): configured, and the chat not available (titles must differ); both load the stub. */
export const chatSamples = [
  { ...chatPage(chatSite, chatConfig, TESTKIT_ASSETS), turnstileScript: TURNSTILE_STUB },
  { ...chatPage({ ...chatSite, siteName: "An Example Site With A Rather Long Name" }, null, TESTKIT_ASSETS), turnstileScript: TURNSTILE_STUB },
];

/** The Tool the fake model calls, and the two paragraphs it answers with. */
const CHAT_TOOL = "tonic.profile";
const TOOLS: readonly McpTool[] = [{ name: CHAT_TOOL, description: "The Owner's public profile.", inputSchema: { type: "object", properties: {} } }];
export const CHAT_PARAGRAPHS = ["The profile lists work on public MCP servers and agent tooling.", "Ask about a project to hear more about it."] as const;

/**
 * The turn's answer as the Worker streams it: OVT-0005's converse() with a
 * scripted fake model (one Tool call, then the answer) and a fake
 * PublicChat, for the message the page posted. A body the Worker would
 * refuse fails the test instead.
 */
async function turnStream(body: string): Promise<string> {
  const turn = turnOf(JSON.parse(body));
  const model = callableModel(turn?.model);
  if (turn === null || model === null) throw new Error(`the chat page posted a turn the Worker would refuse: ${body}`);
  const ai = scriptedAi([{ toolCalls: [{ name: CHAT_TOOL, arguments: {} }] }, { text: CHAT_PARAGRAPHS.join("\n\n") }]);
  const guard = { reserve: async () => ({ ok: true as const, id: "a11y-reservation" }), settle: async () => ({ ok: true }) };
  const run = converse({
    ai,
    publicChat: fakePublicChat({ tools: TOOLS }),
    guard,
    model,
    cap: { requests: 1, tokens: 1 },
    limits: chatConfig.limits,
    now: 0,
    messages: opening(systemPrompt(chatSite), [], turn.message),
    unlooked: "The scripted model always looks something up.",
    tools: TOOLS,
    reservation: "a11y-first",
    reserved: 1,
    signal: new AbortController().signal,
  });
  return new Response(run.body).text();
}

/** The configured /chat, asked one question (FU-198, D-122): a session through the stub's token, then the streamed turn. */
// Typed by the suite where a11y.spec.ts hands it over: this file is also in the Workers tsconfig, which can't load the testkit's DOM code.
export const chatCase = {
  path: "/chat",
  input: "#chat-question",
  // The question box is a textarea, where Enter starts a new line: the chat sends from its button.
  send: '#chat-form button[type="submit"]',
  prompt: "What does the Owner work on?",
  endpoints: [
    {
      path: "/chat/session",
      type: "json" as const,
      cookie: setCookie("a11y-session", chatConfig.sessionSeconds),
      respond: (body: string) => {
        if ((JSON.parse(body) as { turnstile?: unknown }).turnstile !== "a11y-turnstile-token") throw new Error(`the chat page posted a session without the stub's token: ${body}`);
        return JSON.stringify({ expires_at: chatConfig.sessionSeconds });
      },
    },
    { path: "/chat/turn", type: "stream" as const, respond: turnStream },
  ],
  expect: { tools: [toolPhrase(CHAT_TOOL, chatSite.ownerName)], paragraphs: [...CHAT_PARAGRAPHS] },
};

export const overtureSite = {
  name: "overture",
  registry: pageRegistry,
  samples: { "/": [...homeSamples.map(homeView), ...composedSamples(TESTKIT_ASSETS)], "/privacy": privacySamples, "/terms": termsSamples, "/chat": chatSamples, "/posts": listSamples(TESTKIT_ASSETS), "/posts/a-first-post": postSamples(TESTKIT_ASSETS) },
  htmlRoutes: HTML_ROUTES,
  headers: pageHeaders("html", true),
  assetsDir: ASSETS_DIR,
  accents: ACCENTS,
  accentStorageKey: ACCENT_STORAGE_KEY,
  forms: [],
  chats: [chatCase],
  pageHeaders: { "/chat": pageHeaders("html", true, "chat") },
  stubs: { [TURNSTILE_STUB]: TURNSTILE_STUB_SCRIPT },
};
