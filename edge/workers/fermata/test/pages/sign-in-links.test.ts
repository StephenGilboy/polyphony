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

describe("security: what a consent form says (FER-0017)", () => {
  const approve = (page: string | null, choice: string | null) => ({ kind: "approve", page, choice });
  it("then an approval carries the page it came from and one answer, and Deny needs neither", () => {
    expect(consentOf("page=question&agents=yes&decision=approve")).toEqual(approve("question", "agents"));
    expect(consentOf("page=question&agents=no&decision=approve")).toEqual(approve("question", "asked"));
    expect(consentOf("page=question&decision=approve")).toEqual(approve("question", null));
    expect(consentOf("page=plain&decision=approve")).toEqual(approve("plain", null));
    expect(consentOf("decision=approve")).toEqual(approve(null, null));
    for (const deny of ["decision=deny", "page=plain&agents=yes&agents=no&decision=deny"]) expect(consentOf(deny), deny).toEqual({ kind: "deny" });
  });

  it("then a repeated field, an unknown value or an answer on a page without the question says nothing", () => {
    for (const bad of [
      "",
      "page=question&agents=yes",
      "decision=Approve",
      "decision=approve&decision=approve",
      "decision=approve&decision=deny",
      "page=question&agents=yes&agents=yes&decision=approve",
      "page=question&agents=YES&decision=approve",
      "page=question&agents=&decision=approve",
      "page=plain&page=plain&decision=approve",
      "page=&decision=approve",
      "page=plain&agents=no&decision=approve",
    ]) expect(consentOf(bad), bad).toBeNull();
  });
});
