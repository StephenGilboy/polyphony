// The one security-headers module (acceptance 6, security 4; D-86, D-262).
import { describe, expect, it } from "vitest";
import { ALLOW, CHAT_CSP, CSP, HSTS_VALUE, assetHeaders, composedHeaders, draftHeaders, errorHeaders, pageHeaders, securityHeaders } from "../../src/domain/headers.ts";

const directives = (csp: string) => new Map(csp.split(";").map((d) => d.trim().split(/\s+/)).map(([k, ...v]) => [k ?? "", v.join(" ")]));

describe("given the security headers", () => {
  it("then the CSP allows no inline script or style, no framing, nothing fetched but our own files", () => {
    const d = directives(CSP);
    expect(d.get("default-src")).toBe("'none'");
    expect(d.get("script-src")).toBe("'self'");
    expect(d.get("style-src")).toBe("'self'");
    expect(d.get("img-src")).toBe("'self'");
    expect(d.get("connect-src")).toBe("'none'");
    expect(d.get("base-uri")).toBe("'none'");
    expect(d.get("form-action")).toBe("'none'");
    expect(d.get("frame-ancestors")).toBe("'none'");
    expect(d.get("require-trusted-types-for")).toBe("'script'");
    expect(d.get("trusted-types")).toBe("'none'");
    expect(CSP).not.toMatch(/unsafe-|data:|blob:|\*|https?:/);
  });

  it("then nosniff, no referrer, a narrow permissions policy and same-origin opener are always sent", () => {
    for (const hsts of [true, false]) {
      const h = securityHeaders(hsts);
      expect(h["content-security-policy"]).toBe(CSP);
      expect(h["x-content-type-options"]).toBe("nosniff");
      expect(h["referrer-policy"]).toBe("no-referrer");
      expect(h["cross-origin-opener-policy"]).toBe("same-origin");
      const pp = h["permissions-policy"] ?? "";
      for (const f of ["camera=()", "microphone=()", "geolocation=()", "payment=()", "usb=()", "clipboard-read=()", "clipboard-write=(self)"]) expect(pp).toContain(f);
      expect(Object.keys(h).every((k) => k === k.toLowerCase())).toBe(true);
    }
  });

  it("then HSTS is one year without includeSubDomains or preload when on, and absent when off (D-262)", () => {
    expect(HSTS_VALUE).toBe("max-age=31536000");
    expect(securityHeaders(true)["strict-transport-security"]).toBe("max-age=31536000");
    expect(securityHeaders(false)["strict-transport-security"]).toBeUndefined();
  });

  it("then the Home page's two forms vary on Accept and say their type", () => {
    expect(pageHeaders("html", true)["content-type"]).toBe("text/html; charset=utf-8");
    expect(pageHeaders("markdown", true)["content-type"]).toBe("text/markdown; charset=utf-8");
    for (const f of ["html", "markdown"] as const) {
      expect(pageHeaders(f, true)["vary"]).toBe("Accept");
      expect(pageHeaders(f, true)["cache-control"]).toBe("public, max-age=0, must-revalidate");
    }
  });

  it("then assets and errors carry the same security headers", () => {
    expect(assetHeaders("text/css; charset=utf-8", true)).toMatchObject({ ...securityHeaders(true), "content-type": "text/css; charset=utf-8" });
    expect(errorHeaders(false)).toMatchObject({ ...securityHeaders(false), "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" });
    expect(ALLOW).toBe("GET, HEAD");
  });

  it("then no header sets a cookie (security 6)", () => {
    for (const h of [pageHeaders("html", true), assetHeaders("text/css", true), errorHeaders(true)]) expect(Object.keys(h)).not.toContain("set-cookie");
  });
});

describe("given the chat page's headers (OVT-0006)", () => {
  it("security: then its CSP adds only Turnstile's origin for scripts and frames and the site itself for fetches; Trusted Types still refuse every HTML sink", () => {
    const d = directives(CHAT_CSP);
    expect(d.get("script-src")).toBe("'self' https://challenges.cloudflare.com");
    expect(d.get("frame-src")).toBe("https://challenges.cloudflare.com");
    expect(d.get("connect-src")).toBe("'self'");
    expect(d.get("img-src")).toBe("'self'");
    for (const k of ["default-src", "style-src", "img-src", "base-uri", "form-action", "frame-ancestors", "require-trusted-types-for", "trusted-types"]) expect(d.get(k), k).toBe(directives(CSP).get(k));
    expect(CHAT_CSP).not.toMatch(/unsafe-|data:|blob:|\*|http:/);
  });

  it("then only the chat page gets it; every other page keeps the strict one", () => {
    expect(pageHeaders("html", true, "chat")["content-security-policy"]).toBe(CHAT_CSP);
    expect(pageHeaders("html", true)["content-security-policy"]).toBe(CSP);
  });
});

describe("given a composed page (OVT-0010, D-384)", () => {
  const headers = (page: "ok" | "paused", degraded: boolean, status: 200 | 503) => composedHeaders("markdown", true, { page, degraded, status }, 45);

  it("then a whole page has a page's own headers, and one that shows less than it should is never kept", () => {
    expect(headers("ok", false, 200)).toEqual(pageHeaders("markdown", true));
    for (const h of [headers("ok", true, 200), headers("paused", false, 200)]) expect(h).toEqual({ ...pageHeaders("markdown", true), "cache-control": "no-store" });
  });

  it("then a 503 says when to come back", () => {
    for (const h of [headers("ok", true, 503), headers("ok", false, 503), headers("paused", false, 503)]) expect(h).toEqual({ ...pageHeaders("markdown", true), "cache-control": "no-store", "retry-after": "45" });
  });

  it("then only a home page says whether it shows the home Page (OVT-0011)", () => {
    const page = { page: "ok", degraded: false, status: 200 } as const;
    for (const source of ["page", "none"] as const) expect(composedHeaders("html", true, page, 45, source)).toEqual({ ...composedHeaders("html", true, page, 45), "polyphony-home-source": source });
    expect(composedHeaders("html", true, page, 45)).not.toHaveProperty("polyphony-home-source");
  });
});

// FUG-0019 (D-463)
describe("security: given a draft's page", () => {
  it("then nothing keeps it, search engines stay away, no referrer is sent, no script runs and nothing can frame it", () => {
    const h = draftHeaders(true);
    expect(h["cache-control"]).toBe("no-store, no-transform");
    expect(h["x-robots-tag"]).toBe("noindex, nofollow");
    expect(h["referrer-policy"]).toBe("no-referrer");
    expect(h).not.toHaveProperty("retry-after");
    const [page, draft] = [directives(CSP), directives(h["content-security-policy"] ?? "")];
    expect(draft.get("script-src")).toBe("'none'");
    expect(draft.get("frame-ancestors")).toBe("'none'");
    // All else is the page CSP's.
    expect(new Map(draft).set("script-src", "'self'")).toEqual(page);
    expect(draftHeaders(false, 30)).toMatchObject({ "retry-after": "30", "x-robots-tag": "noindex, nofollow" });
  });
});
