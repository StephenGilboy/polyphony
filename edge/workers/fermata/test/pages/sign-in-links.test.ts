// FER-0003 PR 2 (D-266): the pure rules of Sign-in links: the browser
// cookie, which request may consume a link, and a link's token.
import { describe, expect, it } from "vitest";
import { BROWSER_COOKIE, browserCookie, browserTokenOf, consentOf, linkTokenOf, sameOrigin } from "../../src/domain/sign_in/links.ts";

const TOKEN = "A".repeat(42) + "E";

describe("security: the browser cookie (D-266)", () => {
  it("then it is __Host-, Secure, HttpOnly, Lax and lasts exactly the link's lifetime", () => {
    expect(browserCookie(TOKEN, 420)).toBe(`${BROWSER_COOKIE}=${TOKEN}; Max-Age=420; Secure; HttpOnly; SameSite=Lax; Path=/`);
  });

  it("then exactly one well-formed cookie is read; two, a malformed one or none read as no browser", () => {
    expect(browserTokenOf(`a=1; ${BROWSER_COOKIE}=${TOKEN}; b=2`)).toBe(TOKEN);
    for (const bad of [null, "", `${BROWSER_COOKIE}=${TOKEN}; ${BROWSER_COOKIE}=${TOKEN}`, `${BROWSER_COOKIE}=short`, `${BROWSER_COOKIE}= ${TOKEN}`, `x${BROWSER_COOKIE}=${TOKEN}`]) {
      expect(browserTokenOf(bad), String(bad)).toBeNull();
    }
  });
});

describe("security: which POST is same-origin (D-266)", () => {
  const origin = "https://auth.example.test";
  it("then an Origin must equal this origin, whatever Sec-Fetch-Site says", () => {
    expect(sameOrigin(origin, origin, null)).toBe(true);
    expect(sameOrigin(origin, "https://attacker.example.test", "same-origin")).toBe(false);
    expect(sameOrigin(origin, "null", "same-origin")).toBe(false);
  });

  it("then without an Origin only Sec-Fetch-Site same-origin passes; cross-site, same-site, none or a missing header are refused", () => {
    expect(sameOrigin(origin, null, "same-origin")).toBe(true);
    for (const site of ["cross-site", "same-site", "none", null]) expect(sameOrigin(origin, null, site), String(site)).toBe(false);
  });
});

describe("given a link's path", () => {
  it("then only one segment of 43 base64url characters is a token", () => {
    expect(linkTokenOf(`/oauth/link/${TOKEN}`)).toBe(TOKEN);
    for (const bad of ["/oauth/link/", `/oauth/link/${TOKEN}/x`, `/oauth/link/${TOKEN}A`, `/oauth/link/${"A".repeat(42)}B`, `/oauth/links/${TOKEN}`]) expect(linkTokenOf(bad), bad).toBeNull();
  });
});

describe("security: what a consent form says (FER-0017, FER-0026)", () => {
  it("then an approval carries the page it came from, the Scopes that page showed and the code as typed, and Deny needs none of them", () => {
    expect(consentOf("page=agents&shown=fugue%3Aread+tonic%3Aread&code=123456&decision=approve")).toEqual({ kind: "approve", page: "agents", shown: "fugue:read tonic:read", code: "123456" });
    expect(consentOf("page=private&code=&decision=approve")).toEqual({ kind: "approve", page: "private", shown: null, code: "" });
    expect(consentOf("page=plain&decision=approve")).toEqual({ kind: "approve", page: "plain", shown: null, code: "" });
    expect(consentOf("decision=approve")).toEqual({ kind: "approve", page: null, shown: null, code: "" });
    for (const deny of ["decision=deny", "page=private&code=1&code=2&decision=deny"]) expect(consentOf(deny), deny).toEqual({ kind: "deny" });
  });

  it("then a Scope in any other field is never read", () => {
    expect(consentOf("page=plain&decision=approve&scope=fugue%3Awrite&scopes=fugue%3Awrite")).toEqual({ kind: "approve", page: "plain", shown: null, code: "" });
  });

  it("then a repeated field or an unknown value says nothing", () => {
    for (const bad of [
      "",
      "page=agents&code=123456",
      "decision=Approve",
      "decision=approve&decision=approve",
      "decision=approve&decision=deny",
      "page=private&code=123456&code=123456&decision=approve",
      "page=agents&shown=tonic%3Aread&shown=tonic%3Aread&code=123456&decision=approve",
      "page=question&agents=yes&decision=approve",
      "page=Agents&decision=approve",
      "page=plain&page=plain&decision=approve",
      "page=plain&page=agents&decision=approve",
      "page=&decision=approve",
    ]) expect(consentOf(bad), bad).toBeNull();
  });
});
