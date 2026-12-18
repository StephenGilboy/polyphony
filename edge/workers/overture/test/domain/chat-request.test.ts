// OVT-0005 security 1: a chat request from another origin, over plain HTTP,
// with another method, or with a form or text content type is refused
// before anything is parsed, counted or sent anywhere; so is a body over
// its size limit.
import { describe, expect, it } from "vitest";
import { type GateInput, gate, parseJson } from "../../src/domain/chat/request.ts";

const ORIGIN = "https://example.com";
const ok: GateInput = { method: "POST", protocol: "https:", origin: ORIGIN, contentType: "application/json", contentLength: "20" };
const at = (over: Partial<GateInput>) => gate({ ...ok, ...over }, ORIGIN, 100);

describe("given a request to a chat route", () => {
  it("then a same-origin POST of JSON within the size limit goes on, with UTF-8 named or not", () => {
    for (const contentType of ["application/json", "application/json; charset=utf-8", "application/json;charset=utf-8", "Application/JSON; Charset=UTF-8"]) expect(at({ contentType })).toEqual({ ok: true });
    expect(at({ contentLength: null })).toEqual({ ok: true });
    expect(at({ contentLength: "100" })).toEqual({ ok: true });
  });

  it.each(["GET", "HEAD", "PUT", "OPTIONS", "post"])("security: then %s is refused", (method) => {
    expect(at({ method })).toEqual({ ok: false, refusal: "method" });
  });

  it.each([null, "null", "https://evil.example", "http://example.com", "https://example.com:8443", "https://sub.example.com", "https://example.com/"])("security: then Origin %s is refused", (origin) => {
    expect(at({ origin })).toEqual({ ok: false, refusal: "origin" });
  });

  it("security: then plain HTTP is refused, even from the right origin", () => {
    expect(at({ protocol: "http:" })).toEqual({ ok: false, refusal: "origin" });
  });

  it.each([null, "", "text/plain", "application/x-www-form-urlencoded", "multipart/form-data; boundary=x", "charset=utf-8", "; charset=utf-8", "application/json; charset=latin1", "application/json; charset=utf-8; x=y", "application/jsonx", "application/json-seq", "text/json"])(
    "security: then content type %s is refused",
    (contentType) => {
      expect(at({ contentType })).toEqual({ ok: false, refusal: "content-type" });
    },
  );

  it.each(["101", "99999999999", "-1", "1e3", " 5", "abc"])("security: then a Content-Length of %s is refused as too large", (contentLength) => {
    expect(at({ contentLength })).toEqual({ ok: false, refusal: "too-large" });
  });
});

describe("given a body", () => {
  it("then only valid UTF-8 holding valid JSON parses", () => {
    expect(parseJson(new TextEncoder().encode('{"a":1}'))).toEqual({ a: 1 });
    expect(parseJson(new TextEncoder().encode("{"))).toBeUndefined();
    expect(parseJson(new Uint8Array([0x7b, 0xff, 0x7d]))).toBeUndefined();
  });
});
