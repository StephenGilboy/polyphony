// Neutral sample site config and page models for Overture's tests (D-104):
// nobody's real values. The local level of wrangler.jsonc holds the same
// sample; staging and production get theirs here, through the Workers pool's
// bindings, as the deploy would fill them (OVT-0007, FU-480).
import type { SiteConfig } from "../../src/domain/config.ts";
import type { PageAssets } from "../../src/domain/home.ts";

export const SAMPLE_EXAMPLES = ["What is Example Owner working on?", "Which talks has Example Owner given?", "How can I get in touch with Example Owner?"];
export const SAMPLE_LINKS = [{ label: "Blog", href: "https://example.com/blog" }];
/** Made-up lifetimes inside D-240's bounds, and a made-up contact page (nobody's real values). */
export const SAMPLE_LIFETIMES = { sign_in_link: 900, access_token: 3_600, grant_visitor: 2_592_000, grant_owner: 604_800 } as const;
export const SAMPLE_LIVE = ["fermata", "cadence", "overture", "motif-echo"] as const;
export const SAMPLE_CONTACT = "https://example.com/contact";
/** A made-up "Built here" section (FU-753): nobody's real numbers. */
export const SAMPLE_SHOWCASE = {
  heading: "Built here: Example Project",
  text: "I built the server behind this page.",
  facts: [
    { value: "12", label: "days, first commit to production" },
    { value: "1,234", label: "tests on the rules" },
  ],
  links: [
    { label: "Read the source", href: "https://example.com/source" },
    { label: "How it was built", href: "https://example.com/how" },
  ],
} as const;

/** The site config vars, as strings, for an environment whose MCP URL is `mcpUrl`. */
export function siteVars(mcpUrl: string): Record<string, string> {
  return {
    MCP_URL: mcpUrl,
    SITE_NAME: "Example Site",
    OWNER_DISPLAY_NAME: "Example Owner",
    SITE_DESCRIPTION: "A personal MCP server: ask your AI agent about Example Owner's work.",
    SITE_LINKS: JSON.stringify(SAMPLE_LINKS),
    AGENT_EXAMPLES: JSON.stringify(SAMPLE_EXAMPLES),
    // FU-480: staging and production name the switch, as the deploy fills it.
    HSTS: "on",
    LIVE_COMPONENTS: JSON.stringify(SAMPLE_LIVE),
    FERMATA_LIFETIMES: JSON.stringify(SAMPLE_LIFETIMES),
    OWNER_JURISDICTION: "Example Country",
    CONTACT_HREF: SAMPLE_CONTACT,
    CONTENT_LICENCE: "Example licence",
    LICENCE_HOLDER: "Example Owner",
    // FU-753: no showcase, as the deploy fills it when the Owner leaves it out.
    SHOWCASE: "",
  };
}

export const LOCAL_MCP_URL = "https://example.com/mcp";
export const STAGING_MCP_URL = "https://staging.example.com/mcp";
export const PRODUCTION_MCP_URL = "https://example.net/mcp";

export type Env = "local" | "staging" | "production";

/** Made-up counts, as the deploy fills them (OVT-0011). */
const SAMPLE_NUMBERS = JSON.stringify({ "pull-requests": 12, "rust-tests": 345, decisions: 67 });

/**
 * What the Workers pool binds per project; local keeps wrangler.jsonc's own sample vars.
 * PAGES is off here: a composed page needs Cadence, whose stand-in is in the local project (test/compose/).
 */
export function overtureBindings(env: Env): Record<string, string> {
  if (env === "local") return {};
  return { ...siteVars(env === "staging" ? STAGING_MCP_URL : PRODUCTION_MCP_URL), PAGES: "", SITE_NUMBERS: SAMPLE_NUMBERS };
}

/** A parsed sample config, for domain tests. */
export function sampleConfig(over: Partial<SiteConfig> = {}): SiteConfig {
  return {
    mcpUrl: LOCAL_MCP_URL,
    origin: "https://example.com",
    siteName: "Example Site",
    ownerName: "Example Owner",
    description: "A personal MCP server: ask your AI agent about Example Owner's work.",
    links: SAMPLE_LINKS,
    examples: SAMPLE_EXAMPLES,
    hsts: true,
    live: SAMPLE_LIVE,
    lifetimes: SAMPLE_LIFETIMES,
    jurisdiction: "Example Country",
    contactHref: SAMPLE_CONTACT,
    licence: "Example licence",
    licenceHolder: "Example Owner",
    showcase: null,
    ...over,
  };
}

/** Asset references with made-up hashes, for domain tests that don't load assets. */
export const FAKE_ASSETS: PageAssets = {
  tokens: { href: "/connect/assets/tokens.css", integrity: "sha384-tokens" },
  site: { href: "/connect/assets/overture.css", integrity: "sha384-site" },
  accent: { href: "/connect/assets/accent.js", integrity: "sha384-accent" },
  page: { href: "/connect/assets/page.js", integrity: "sha384-page" },
  chat: { href: "/connect/assets/chat.js", integrity: "sha384-chat" },
  icon: "/connect/assets/favicon.svg",
  picture: { href: "/connect/assets/preview.png?v=picture", alt: "A personal site your AI can talk to" },
};

/** Strings an attacker might put in config, for the escaping tests. */
export const HOSTILE = [
  "<script>alert(1)</script>",
  '"><img src=x onerror=alert(1)>',
  "' onmouseover='x",
  "`code` and ``more``",
  "[click](javascript:alert(1))",
  "](https://evil.example)",
  "javascript:alert(1)",
  "line one\nline two\r\n# heading",
  "&lt;b&gt; &amp; &#60;",
  "- a list\n1. another",
  "<!-- comment -->",
  "**bold** _em_ ~~strike~~ | table |",
];
