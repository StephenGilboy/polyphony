// INFRA-0007 security 3: which mail the capture store accepts. Pure.
import { describe, expect, it } from "vitest";
import { acceptEnvelope, acceptMail, cloudflareSaysDmarcPass, fromDomain, headerFields } from "../../src/domain/accept.ts";
import { captureConfig } from "../../src/domain/config.ts";
import { MAX_MAIL_BYTES } from "../../src/domain/limits.ts";
import { CAPTURE_ADDRESS, CF_PASS, CONFIG, HOST, rawMail } from "../fixtures/mail.ts";

function decide(parts: Parameters<typeof rawMail>[0], to = CAPTURE_ADDRESS, rawSize = 1000) {
  return acceptMail({ to, rawSize, headers: headerFields(rawMail(parts)) }, CONFIG);
}

describe("given mail from staging, authenticated by Cloudflare, to the capture address", () => {
  it("then it is accepted", () => expect(decide({})).toEqual({ accept: true }));
  it("then a From with only an address, or a quoted name, is accepted too", () => {
    expect(decide({ from: [`sign-in@${HOST}`] })).toEqual({ accept: true });
    expect(decide({ from: [`"Polyphony, staging" <sign-in@${HOST}>`] })).toEqual({ accept: true });
    expect(decide({ from: [`Polyphony <sign-in@STAGING.example.test>`] })).toEqual({ accept: true });
  });
});

describe("security: given a recipient other than the capture address exactly", () => {
  it.each([
    ["a different local part", `other@${HOST}`],
    ["a plus tag", `capture+x@${HOST}`],
    ["the local part in another case", `Capture@${HOST}`],
    ["another domain", "capture@example.test"],
    ["a subdomain", `capture@mail.${HOST}`],
    ["no domain", "capture"],
  ])("when it arrives with %s, then it is refused before anything is read", (_, to) => {
    expect(acceptEnvelope({ to, rawSize: 10 }, CONFIG)).toEqual({ accept: false, reason: "unknown_recipient" });
  });
  it("when the domain differs only in case, then it is accepted", () => {
    expect(acceptEnvelope({ to: "capture@Staging.Example.Test", rawSize: 10 }, CONFIG)).toEqual({ accept: true });
  });
});

describe("security: given an oversized message", () => {
  it("when its size is at the bound, then it passes the envelope check", () => {
    expect(acceptEnvelope({ to: CAPTURE_ADDRESS, rawSize: MAX_MAIL_BYTES }, CONFIG)).toEqual({ accept: true });
  });
  it("when its size is over the bound, then it is refused before anything is read", () => {
    expect(acceptEnvelope({ to: CAPTURE_ADDRESS, rawSize: MAX_MAIL_BYTES + 1 }, CONFIG)).toEqual({ accept: false, reason: "too_large" });
  });
});

describe("security: given mail whose topmost Authentication-Results is not Cloudflare's DMARC pass", () => {
  const refused = { accept: false, reason: "not_authenticated" };
  it.each([
    ["no Authentication-Results", []],
    ["another server's field", ["mx.example.test; dmarc=pass header.from=staging.example.test"]],
    ["a look-alike authserv-id", ["mx.cloudflare.net.evil.test; dmarc=pass"]],
    ["dmarc=fail", ["mx.cloudflare.net; dkim=pass header.d=staging.example.test; dmarc=fail"]],
    ["dmarc=none", ["mx.cloudflare.net; dmarc=none"]],
    ["a DKIM pass with dmarc=fail (no DKIM-only branch)", ["mx.cloudflare.net; dkim=pass header.d=staging.example.test; dmarc=fail"]],
    ["a DKIM pass and no dmarc result", ["mx.cloudflare.net; dkim=pass header.d=staging.example.test; spf=pass"]],
    ["dmarc=pass only in a comment", ["mx.cloudflare.net; dkim=fail (dmarc=pass)"]],
    ["x-dmarc=pass", ["mx.cloudflare.net; x-dmarc=pass"]],
    ["dmarc=passed", ["mx.cloudflare.net; dmarc=passed"]],
    ["two dmarc results", ["mx.cloudflare.net; dmarc=pass; dmarc=fail"]],
    ["the result 'none' for the whole field", ["mx.cloudflare.net; none"]],
    ["an unbalanced comment", ["mx.cloudflare.net; dmarc=pass (oops"]],
    ["a quoted string", ['mx.cloudflare.net; dmarc=pass reason="x"']],
    ["a dmarc=fail on top and a forged Cloudflare pass below", ["mx.cloudflare.net; dmarc=fail", CF_PASS]],
    ["a forged Cloudflare pass below another server's field", ["mx.example.test; dmarc=fail", CF_PASS]],
  ])("when it carries %s, then it is refused", (_, authResults) => {
    expect(decide({ authResults })).toEqual(refused);
  });
  it("when the authserv-id has a version number, then a pass is still read", () => {
    expect(cloudflareSaysDmarcPass("mx.cloudflare.net 1; dmarc=pass")).toBe(true);
  });
  it("when the authserv-id differs only in case, then a pass is still read", () => {
    expect(cloudflareSaysDmarcPass("MX.Cloudflare.NET; DMARC=Pass")).toBe(true);
  });
});

describe("security: given mail authenticated by Cloudflare whose From isn't one address on staging's host", () => {
  const refused = { accept: false, reason: "wrong_sender" };
  it.each([
    ["another domain", ["Polyphony <sign-in@example.test>"]],
    ["a subdomain of staging's host", [`Polyphony <sign-in@mail.${HOST}>`]],
    ["a look-alike suffix", [`Polyphony <sign-in@${HOST}.evil.test>`]],
    ["two From fields", [`sign-in@${HOST}`, `sign-in@${HOST}`]],
    ["no From field", []],
    ["one From with two addresses", [`sign-in@${HOST}, other@${HOST}`]],
    ["a group", [`team: sign-in@${HOST};`]],
    ["a comment in the address", [`sign-in@${HOST} (staging)`]],
    ["an unparseable value", ["<<>>"]],
    ["an empty value", [""]],
  ])("when it has %s, then it is refused", (_, from) => {
    expect(decide({ from })).toEqual(refused);
  });
});

describe("security: given a header block that isn't plain RFC 5322", () => {
  it("when a line is neither a field nor a continuation, then the mail is refused as unreadable", () => {
    expect(acceptMail({ to: CAPTURE_ADDRESS, rawSize: 10, headers: headerFields("Authentication-Results: x\r\nnot a header\r\n\r\nbody") }, CONFIG)).toEqual({
      accept: false,
      reason: "unreadable",
    });
  });
  it("when the block starts with a continuation, then it can't be read", () => {
    expect(headerFields(" folded\r\nFrom: a@b.test\r\n\r\n")).toBeNull();
  });
  it("when a field is folded, then it is read unfolded in order", () => {
    expect(headerFields("Authentication-Results: mx.cloudflare.net;\r\n\tdmarc=pass\r\nFrom: a@b.test\r\n\r\nbody: not a header")).toEqual([
      { name: "authentication-results", value: "mx.cloudflare.net; dmarc=pass" },
      { name: "from", value: "a@b.test" },
    ]);
  });
  it("when there are hundreds of fields, then it can't be read", () => {
    expect(headerFields(Array.from({ length: 500 }, (_, i) => `X-F${i}: v`).join("\r\n"))).toBeNull();
  });
});

describe("given the From domain reader", () => {
  it("lower-cases the domain and keeps nothing else", () => expect(fromDomain("Name <a@Staging.Example.Test>")).toBe(HOST));
});

describe("given the capture address configuration", () => {
  it("when it is a plain lower-case address, then it is read", () => {
    expect(captureConfig({ MAIL_CAPTURE_ADDRESS: CAPTURE_ADDRESS })).toEqual({ ok: true, config: CONFIG });
  });
  it.each([
    ["unset", undefined],
    ["empty", ""],
    ["two addresses", `a@${HOST},b@${HOST}`],
    ["upper case", `Capture@${HOST}`],
    ["a plus tag", `capture+x@${HOST}`],
    ["no host", "capture@"],
    ["a bare word", "capture"],
  ])("when it is %s, then it is refused naming the variable, not the value", (_, value) => {
    const r = captureConfig({ MAIL_CAPTURE_ADDRESS: value });
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.reason).toMatch(/^MAIL_CAPTURE_ADDRESS /);
      if (typeof value === "string" && value !== "") expect(r.reason).not.toContain(value);
    }
  });
});
