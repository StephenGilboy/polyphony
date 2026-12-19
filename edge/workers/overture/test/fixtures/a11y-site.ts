// The site Overture hands the a11y testkit (D-121): its page registry, sample
// page models, HTML routes, headers module and assets folder. The testkit
// serves the folder at /assets/, so the samples' asset references point
// there, with SRI hashes of the same files (D-261's manifest holds the real
// /connect/assets/ ones, and a Workers-pool test proves those serve the same
// bytes).
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { chatPage } from "../../src/domain/chat-page.ts";
import { parseChatConfig } from "../../src/domain/chat/config.ts";
import { parseSiteConfig } from "../../src/domain/config.ts";
import { homePage, type PageAssets } from "../../src/domain/home.ts";
import { COMPONENTS } from "../../src/domain/legal/facts.ts";
import { privacyPage } from "../../src/domain/legal/privacy.ts";
import { termsPage } from "../../src/domain/legal/terms.ts";
import { RETENTION } from "../../src/shell/retention.ts";
import { pageHeaders } from "../../src/domain/headers.ts";
import { ACCENTS, ACCENT_STORAGE_KEY, HTML_ROUTES, pageRegistry } from "../../src/domain/pages.ts";
import { chatBindings } from "./chat.ts";
import { LOCAL_MCP_URL, siteVars } from "./site.ts";

export const ASSETS_DIR = fileURLToPath(new URL("../../public/connect/assets/", import.meta.url));

const sri = (file: string) => `sha384-${createHash("sha384").update(readFileSync(`${ASSETS_DIR}${file}`)).digest("base64")}`;

export const TESTKIT_ASSETS: PageAssets = {
  tokens: { href: "/assets/tokens.css", integrity: sri("tokens.css") },
  site: { href: "/assets/overture.css", integrity: sri("overture.css") },
  accent: { href: "/assets/accent.js", integrity: sri("accent.js") },
  page: { href: "/assets/page.js", integrity: sri("page.js") },
  chat: { href: "/assets/chat.js", integrity: sri("chat.js") },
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

/** The sample chat pages (OVT-0006): configured, and the chat not available (titles must differ). */
export const chatSamples = (() => {
  const site = config(siteVars(LOCAL_MCP_URL));
  const fakeGuard = { getByName: () => undefined };
  const fakeLimit = { limit: () => undefined };
  const c = parseChatConfig({ POLYPHONY_ENVIRONMENT: "local", ...chatBindings(), CHAT_GUARD: fakeGuard, CHAT_IP_LIMIT: fakeLimit, CHAT_SESSION_LIMIT: fakeLimit }, site.origin);
  if (!c.ok) throw new Error(`sample chat config refused: ${c.keys.join(", ")}`);
  return [chatPage(site, c.chat, TESTKIT_ASSETS), chatPage({ ...site, siteName: "An Example Site With A Rather Long Name" }, null, TESTKIT_ASSETS)];
})();

export const overtureSite = {
  name: "overture",
  registry: pageRegistry,
  samples: { "/": homeSamples, "/privacy": privacySamples, "/terms": termsSamples, "/chat": chatSamples },
  htmlRoutes: HTML_ROUTES,
  headers: pageHeaders("html", true),
  assetsDir: ASSETS_DIR,
  accents: ACCENTS,
  accentStorageKey: ACCENT_STORAGE_KEY,
  forms: [],
  chats: [],
};
