// OVT-0005 acceptance 1 and security 2: the chat session cookie's name,
// attributes and value shape. The mac is checked in the shell
// (test/chat/session.test.ts); here, what reaches it at all.
import { describe, expect, it } from "vitest";
import { SESSION_COOKIE, sessionCookieOf, sessionLive, setCookie, signedPart } from "../../src/domain/chat/session.ts";

const ID = "A".repeat(22);
const MAC = `${"b".repeat(42)}c`;
const VALUE = `v1.${ID}.1900000000.${MAC}`;

describe("given a new chat session", () => {
  it("then its cookie is __Host-overture-chat, HttpOnly, Secure, SameSite=Strict, Path=/, living the session's length, with no Domain", () => {
    expect(SESSION_COOKIE).toBe("__Host-overture-chat");
    expect(setCookie(VALUE, 1800)).toBe(`__Host-overture-chat=${VALUE}; HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=1800`);
    expect(setCookie(VALUE, 1800)).not.toMatch(/domain=/i);
  });

  it("then the mac covers the version, the id and the expiry", () => {
    expect(signedPart(ID, 1900000000)).toBe(`v1.${ID}.1900000000`);
  });
});

describe("given a Cookie header", () => {
  it("then exactly one well-formed session cookie is read, among others", () => {
    expect(sessionCookieOf(`a=b; ${SESSION_COOKIE}=${VALUE}; c=d`)).toEqual({ id: ID, expiry: 1900000000, signed: `v1.${ID}.1900000000`, mac: MAC });
  });

  it.each([
    ["no header", null],
    ["no session cookie", "a=b"],
    ["two session cookies", `${SESSION_COOKIE}=${VALUE}; ${SESSION_COOKIE}=${VALUE}`],
    ["another version", `${SESSION_COOKIE}=v2.${ID}.1900000000.${MAC}`],
    ["a short id", `${SESSION_COOKIE}=v1.${ID.slice(1)}.1900000000.${MAC}`],
    ["a short mac", `${SESSION_COOKIE}=v1.${ID}.1900000000.${MAC.slice(1)}`],
    // FU-833: the unused low bits of the last character set (atob would ignore them).
    ["a mac whose last character sets unused bits", `${SESSION_COOKIE}=v1.${ID}.1900000000.${MAC.slice(0, -1)}d`],
    ["an id whose last character sets unused bits", `${SESSION_COOKIE}=v1.${ID.slice(0, -1)}B.1900000000.${MAC}`],
    ["a padded mac", `${SESSION_COOKIE}=v1.${ID}.1900000000.${MAC.slice(1)}=`],
    ["a leading-zero expiry", `${SESSION_COOKIE}=v1.${ID}.01900000000.${MAC}`],
    ["a negative expiry", `${SESSION_COOKIE}=v1.${ID}.-1.${MAC}`],
    ["an extra part", `${SESSION_COOKIE}=${VALUE}.x`],
    ["the name without __Host-", `overture-chat=${VALUE}`],
  ])("security: then %s reads as no session", (_label, header) => {
    expect(sessionCookieOf(header)).toBeNull();
  });

  it("then a session is live only before its expiry", () => {
    expect(sessionLive(100, 99)).toBe(true);
    expect(sessionLive(100, 100)).toBe(false);
    expect(sessionLive(100, 101)).toBe(false);
  });
});
