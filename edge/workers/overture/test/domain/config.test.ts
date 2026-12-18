// The site config (D-104, D-262): the deploy's values for the page's copy,
// links and switches, checked before anything is served. A refusal names
// the key, never its value.
import { describe, expect, it } from "vitest";
import { parseSiteConfig } from "../../src/domain/config.ts";
import { LOCAL_MCP_URL, SAMPLE_CONTACT, SAMPLE_EXAMPLES, SAMPLE_LIFETIMES, SAMPLE_LINKS, SAMPLE_LIVE, siteVars } from "../fixtures/site.ts";

const vars = (over: Record<string, unknown> = {}) => {
  const out: Record<string, unknown> = { ...siteVars(LOCAL_MCP_URL), POLYPHONY_ENVIRONMENT: "local" };
  for (const [k, v] of Object.entries(over)) {
    if (v === undefined) delete out[k];
    else out[k] = v;
  }
  return out;
};

describe("given the sample site config", () => {
  it("then it is read whole, the origin comes from the MCP URL and HSTS defaults to on", () => {
    expect(parseSiteConfig(vars())).toEqual({
      ok: true,
      config: {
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
      },
    });
  });

  it("then HSTS off turns it off, on keeps it on (D-262)", () => {
    const off = parseSiteConfig(vars({ HSTS: "off" }));
    expect(off.ok && off.config.hsts).toBe(false);
    const on = parseSiteConfig(vars({ HSTS: "on" }));
    expect(on.ok && on.config.hsts).toBe(true);
  });

  it("then no links is allowed, and SITE_LINKS left out means none", () => {
    const none = parseSiteConfig(vars({ SITE_LINKS: undefined }));
    expect(none.ok && none.config.links).toEqual([]);
  });

  it("then a link that isn't https is kept as data; only the renderer decides it isn't live", () => {
    const c = parseSiteConfig(vars({ SITE_LINKS: JSON.stringify([{ label: "Old", href: "http://example.com/old" }]) }));
    expect(c.ok && c.config.links).toEqual([{ label: "Old", href: "http://example.com/old" }]);
  });
});

describe("security: given site config that is missing or invalid", () => {
  const refused: [string, Record<string, unknown>][] = [
    ["MCP_URL", { MCP_URL: undefined }],
    ["MCP_URL", { MCP_URL: "{{mcp-url}}" }],
    ["MCP_URL", { MCP_URL: "http://example.com/mcp" }],
    ["MCP_URL", { MCP_URL: "https://example.com/other" }],
    ["MCP_URL", { MCP_URL: "https://example.com/mcp?x=1" }],
    ["MCP_URL", { MCP_URL: "https://example.com/mcp#x" }],
    ["MCP_URL", { MCP_URL: "https://user:pw@example.com/mcp" }],
    ["MCP_URL", { MCP_URL: "javascript:alert(1)" }],
    ["SITE_NAME", { SITE_NAME: undefined }],
    ["SITE_NAME", { SITE_NAME: "" }],
    ["SITE_NAME", { SITE_NAME: "   " }],
    ["SITE_NAME", { SITE_NAME: "a".repeat(81) }],
    ["SITE_NAME", { SITE_NAME: "tab\there" }],
    ["SITE_NAME", { SITE_NAME: "bidi ‮ override" }],
    ["OWNER_DISPLAY_NAME", { OWNER_DISPLAY_NAME: undefined }],
    ["OWNER_DISPLAY_NAME", { OWNER_DISPLAY_NAME: "new\nline" }],
    ["SITE_DESCRIPTION", { SITE_DESCRIPTION: undefined }],
    ["SITE_DESCRIPTION", { SITE_DESCRIPTION: "d".repeat(281) }],
    ["SITE_LINKS", { SITE_LINKS: "not json" }],
    ["SITE_LINKS", { SITE_LINKS: JSON.stringify({ label: "x", href: "https://x.example" }) }],
    ["SITE_LINKS", { SITE_LINKS: JSON.stringify([{ label: "", href: "https://x.example" }]) }],
    ["SITE_LINKS", { SITE_LINKS: JSON.stringify([{ label: "x" }]) }],
    ["SITE_LINKS", { SITE_LINKS: JSON.stringify([{ label: "x", href: "https://x.example", extra: 1 }]) }],
    ["SITE_LINKS", { SITE_LINKS: JSON.stringify(Array.from({ length: 13 }, (_, i) => ({ label: `l${i}`, href: "https://x.example" }))) }],
    ["AGENT_EXAMPLES", { AGENT_EXAMPLES: undefined }],
    ["AGENT_EXAMPLES", { AGENT_EXAMPLES: "[]" }],
    ["AGENT_EXAMPLES", { AGENT_EXAMPLES: JSON.stringify(["ok", 3]) }],
    ["AGENT_EXAMPLES", { AGENT_EXAMPLES: JSON.stringify(Array.from({ length: 9 }, (_, i) => `q${i}`)) }],
    ["HSTS", { HSTS: "yes" }],
    ["HSTS", { HSTS: "max-age=31536000; includeSubDomains" }],
    ["HSTS", { HSTS: "" }],
    ["LIVE_COMPONENTS", { LIVE_COMPONENTS: undefined }],
    ["LIVE_COMPONENTS", { LIVE_COMPONENTS: "[]" }],
    ["LIVE_COMPONENTS", { LIVE_COMPONENTS: "{{live-components}}" }],
    ["LIVE_COMPONENTS", { LIVE_COMPONENTS: JSON.stringify(["fermata", "fermata"]) }],
    ["LIVE_COMPONENTS", { LIVE_COMPONENTS: JSON.stringify(["mail-capture"]) }],
    ["LIVE_COMPONENTS", { LIVE_COMPONENTS: JSON.stringify(["motif-unknown"]) }],
    ["FERMATA_LIFETIMES", { FERMATA_LIFETIMES: undefined }],
    ["FERMATA_LIFETIMES", { FERMATA_LIFETIMES: "{{fermata-lifetimes}}" }],
    ["FERMATA_LIFETIMES", { FERMATA_LIFETIMES: JSON.stringify({ sign_in_link: 900, access_token: 3600, grant_visitor: 86400 }) }],
    ["FERMATA_LIFETIMES", { FERMATA_LIFETIMES: JSON.stringify({ sign_in_link: 900, access_token: 3600, grant_visitor: 86400, grant_owner: 86400, extra: 1 }) }],
    ["FERMATA_LIFETIMES", { FERMATA_LIFETIMES: JSON.stringify({ sign_in_link: 0, access_token: 3600, grant_visitor: 86400, grant_owner: 86400 }) }],
    ["FERMATA_LIFETIMES", { FERMATA_LIFETIMES: JSON.stringify({ sign_in_link: 1.5, access_token: 3600, grant_visitor: 86400, grant_owner: 86400 }) }],
    ["FERMATA_LIFETIMES", { FERMATA_LIFETIMES: JSON.stringify({ sign_in_link: "900", access_token: 3600, grant_visitor: 86400, grant_owner: 86400 }) }],
    ["OWNER_JURISDICTION", { OWNER_JURISDICTION: undefined }],
    ["OWNER_JURISDICTION", { OWNER_JURISDICTION: "new\nline" }],
    ["CONTACT_HREF", { CONTACT_HREF: undefined }],
    ["CONTACT_HREF", { CONTACT_HREF: "http://example.com/contact" }],
    ["CONTACT_HREF", { CONTACT_HREF: "javascript:alert(1)" }],
    ["CONTACT_HREF", { CONTACT_HREF: ["mail", "to:someone@example.com"].join("") }],
    ["CONTACT_HREF", { CONTACT_HREF: "https://user:pw@example.com/contact" }],
    ["CONTACT_HREF", { CONTACT_HREF: ["https://example.com/someone", "example.com"].join("@") }],
    ["OWNER_JURISDICTION", { OWNER_JURISDICTION: ["someone", "example.com"].join("@") }],
    ["CONTENT_LICENCE", { CONTENT_LICENCE: undefined }],
    ["CONTENT_LICENCE", { CONTENT_LICENCE: "" }],
    ["CONTENT_LICENCE", { CONTENT_LICENCE: "l".repeat(81) }],
    ["LICENCE_HOLDER", { LICENCE_HOLDER: undefined }],
    ["LICENCE_HOLDER", { LICENCE_HOLDER: "tab\there" }],
    ["LICENCE_HOLDER", { LICENCE_HOLDER: "h".repeat(81) }],
    ["CONTENT_LICENCE", { CONTENT_LICENCE: ["licence", "example.com"].join("@") }],
    ["LICENCE_HOLDER", { LICENCE_HOLDER: ["holder", "example.com"].join("@") }],
  ];
  it.each(refused)("then it is refused naming %s, never its value", (key, over) => {
    const r = parseSiteConfig(vars(over));
    expect(r).toEqual({ ok: false, keys: [key] });
    expect(JSON.stringify(r)).not.toContain("alert");
  });

  // Each edge of every refused range, and the code point just outside it.
  // The character sits mid-value, since trim() would strip some at the ends.
  const refusedChars = [0x0000, 0x001f, 0x007f, 0x009f, 0x061c, 0x200e, 0x200f, 0x202a, 0x202e, 0x2066, 0x2069];
  const acceptedChars = [0x0020, 0x00a0, 0x200d, 0x2065, 0x206a];
  const hex = (c: number) => `U+${c.toString(16).toUpperCase().padStart(4, "0")}`;
  const withChar = (c: number) => `marker${String.fromCharCode(c)}value`;
  const linksWith = (label: string) => JSON.stringify([{ label, href: "https://x.example" }]);

  it.each(refusedChars.map((c) => [hex(c), c] as const))("then %s in a text key or a SITE_LINKS label is refused, naming the key, never the value", (_, c) => {
    for (const [key, over] of [
      ["SITE_NAME", { SITE_NAME: withChar(c) }],
      ["SITE_LINKS", { SITE_LINKS: linksWith(withChar(c)) }],
    ] as const) {
      const r = parseSiteConfig(vars(over));
      expect(r, key).toEqual({ ok: false, keys: [key] });
      expect(JSON.stringify(r), key).not.toContain("marker");
    }
  });

  it.each(acceptedChars.map((c) => [hex(c), c] as const))("then %s, just outside a refused range, is accepted in a text key and a SITE_LINKS label", (_, c) => {
    const r = parseSiteConfig(vars({ SITE_NAME: withChar(c), SITE_LINKS: linksWith(withChar(c)) }));
    expect(r.ok && r.config.siteName).toBe(withChar(c));
    expect(r.ok && r.config.links).toEqual([{ label: withChar(c), href: "https://x.example" }]);
  });

  it("then every bad key is named, in a fixed order", () => {
    expect(parseSiteConfig(vars({ HSTS: "maybe", MCP_URL: undefined, SITE_NAME: "" }))).toEqual({ ok: false, keys: ["MCP_URL", "SITE_NAME", "HSTS"] });
  });

  it("then a value that isn't a string is refused, not coerced", () => {
    expect(parseSiteConfig(vars({ SITE_NAME: 42 }))).toEqual({ ok: false, keys: ["SITE_NAME"] });
  });
});
