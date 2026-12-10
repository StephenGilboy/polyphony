// INFRA-0007 acceptance 3: only staging's links are kept. Pure.
import { describe, expect, it } from "vitest";
import { MAX_LINK_CHARS, MAX_LINKS } from "../../src/domain/limits.ts";
import { linksIn } from "../../src/domain/links.ts";
import { HOST, SIGN_IN } from "../fixtures/mail.ts";

describe("given the plain-text part of an accepted message", () => {
  it("when it holds a Sign-in link, then only that link is kept", () => {
    expect(linksIn(`Hello,\r\nSign in: ${SIGN_IN}\r\nThanks, and see https://${HOST}/help.`, HOST)).toEqual([SIGN_IN, `https://${HOST}/help`]);
  });
  it("when a link repeats, then it is kept once", () => expect(linksIn(`${SIGN_IN} ${SIGN_IN}`, HOST)).toEqual([SIGN_IN]));
  it("when it holds more staging links than the bound, then the first ones are kept", () => {
    const many = Array.from({ length: MAX_LINKS + 3 }, (_, i) => `https://${HOST}/l/${i}`);
    expect(linksIn(many.join("\n"), HOST)).toEqual(many.slice(0, MAX_LINKS));
  });
  it("when the host differs only in case, then the link is kept, lower-cased", () => {
    expect(linksIn("https://Staging.Example.Test/x", HOST)).toEqual([`https://${HOST}/x`]);
  });
});

describe("security: given links that don't point at staging's own host over https", () => {
  it.each([
    ["another host", "https://example.test/sign-in?code=1"],
    ["a subdomain", `https://mail.${HOST}/sign-in`],
    ["a look-alike suffix", `https://${HOST}.evil.test/sign-in`],
    ["plain http", `http://${HOST}/sign-in`],
    ["a port", `https://${HOST}:8443/sign-in`],
    ["userinfo", `https://user@${HOST}/sign-in`],
    ["userinfo hiding another host", `https://${HOST}@example.test/sign-in`],
    ["a scheme-relative link", `//${HOST}/sign-in`],
    ["an over-long link", `https://${HOST}/${"a".repeat(MAX_LINK_CHARS)}`],
  ])("when the text holds %s, then nothing is kept", (_, link) => {
    expect(linksIn(`Sign in: ${link}`, HOST)).toEqual([]);
  });
  it("when the text holds only words, then nothing is kept", () => expect(linksIn("no links here", HOST)).toEqual([]));
});
