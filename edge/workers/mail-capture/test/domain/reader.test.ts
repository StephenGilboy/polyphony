// INFRA-0007 security 1, 2 and 5: who may read the capture store, and how
// a take is asked for. Pure.
import { describe, expect, it } from "vitest";
import { MAX_CLOCK_SKEW_MS, MAX_TAKE_BODY_BYTES, RETENTION_MS } from "../../src/domain/limits.ts";
import { TAKE_PATH, admit, readerConfig, takeBody, takeHead, takeSince } from "../../src/domain/reader.ts";

const CI = "ci-synthetic.access";
const NOW = 1_800_000_000_000;
const head = (over: Partial<Parameters<typeof takeHead>[0]> = {}) =>
  takeHead({ method: "POST", path: TAKE_PATH, contentType: "application/json", contentLength: "20", ...over });

describe("given a take request's head", () => {
  it("when it is a POST of JSON to the take path, then it passes", () => expect(head()).toBeNull());
  it("when the media type names utf-8, then it passes", () => expect(head({ contentType: "application/json; charset=UTF-8" })).toBeNull());
  it.each([
    ["another path", { path: "/_mail-capture" }, 404, "not_found"],
    ["a path below take", { path: `${TAKE_PATH}/x` }, 404, "not_found"],
    ["GET", { method: "GET" }, 405, "method_not_allowed"],
    ["no media type", { contentType: null }, 415, "unsupported_media_type"],
    ["a form", { contentType: "application/x-www-form-urlencoded" }, 415, "unsupported_media_type"],
    ["a JSON look-alike", { contentType: "application/jsonp" }, 415, "unsupported_media_type"],
    ["a declared body over the bound", { contentLength: String(MAX_TAKE_BODY_BYTES + 1) }, 413, "too_large"],
    ["a malformed length", { contentLength: "1e3" }, 413, "too_large"],
  ])("when it has %s, then it is refused with a fixed answer", (_, over, status, error) => {
    expect(head(over)).toEqual({ ok: false, status, error });
  });
});

describe("given a take request's body", () => {
  it("when it is exactly {since} within retention, then it is read", () => {
    expect(takeBody(JSON.stringify({ since: NOW - 1000 }), NOW)).toEqual({ ok: true, since: NOW - 1000 });
  });
  it.each([
    ["not JSON", "since=1"],
    ["an array", "[1]"],
    ["null", "null"],
    ["no since", "{}"],
    ["another key too", JSON.stringify({ since: NOW, all: true })],
    ["a string since", JSON.stringify({ since: String(NOW) })],
    ["a fractional since", JSON.stringify({ since: NOW + 0.5 })],
  ])("when it is %s, then it is refused", (_, body) => {
    expect(takeBody(body, NOW)).toEqual({ ok: false, status: 400, error: "bad_request" });
  });
});

describe("security: given a since outside what the store can hold", () => {
  it("when it is older than retention, then it is refused", () => {
    expect(takeSince(NOW - RETENTION_MS - 1, NOW)).toEqual({ ok: false, status: 400, error: "since_out_of_range" });
  });
  it("when it is ahead of now beyond clock skew, then it is refused", () => {
    expect(takeSince(NOW + MAX_CLOCK_SKEW_MS + 1, NOW)).toEqual({ ok: false, status: 400, error: "since_out_of_range" });
  });
  it("when it is at the edges, then it is read", () => {
    expect(takeSince(NOW - RETENTION_MS, NOW).ok).toBe(true);
    expect(takeSince(NOW + MAX_CLOCK_SKEW_MS, NOW).ok).toBe(true);
  });
});

describe("security: given who Access admitted", () => {
  it("when it is CI's own service token, then it may read", () => expect(admit({ kind: "ServiceToken", client_id: CI }, CI)).toBe(true));
  it.each([
    ["the Owner", { kind: "User" as const, email: "owner@example.test" }],
    ["the owner token", { kind: "ServiceToken" as const, client_id: "owner-synthetic.access" }],
    ["the agents' token", { kind: "ServiceToken" as const, client_id: "agent-synthetic.access" }],
    ["a token whose id only starts like CI's", { kind: "ServiceToken" as const, client_id: `${CI}x` }],
  ])("when it is %s, then it may not", (_, identity) => expect(admit(identity, CI)).toBe(false));
});

describe("given the reader's configuration", () => {
  const ok = { ACCESS_TEAM_DOMAIN: "https://team.cloudflareaccess.example.test", ACCESS_AUD: "aud-1", ACCESS_CI_CLIENT_ID: CI };
  it("when all three facts are well formed, then it is read", () => {
    expect(readerConfig(ok)).toEqual({ teamDomain: ok.ACCESS_TEAM_DOMAIN, aud: "aud-1", ciClientId: CI });
  });
  it.each([
    ["no team", { ...ok, ACCESS_TEAM_DOMAIN: undefined }],
    ["an http team", { ...ok, ACCESS_TEAM_DOMAIN: "http://team.example.test" }],
    ["no audience", { ...ok, ACCESS_AUD: "" }],
    ["no CI client id", { ...ok, ACCESS_CI_CLIENT_ID: undefined }],
    ["an unfilled placeholder", { ...ok, ACCESS_CI_CLIENT_ID: "{{access-ci-client-id}}" }],
    ["a client id that isn't a service token's", { ...ok, ACCESS_CI_CLIENT_ID: "ci" }],
  ])("when it has %s, then nobody reads", (_, vars) => expect(readerConfig(vars)).toBeNull());
});
