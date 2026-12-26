// What is Tonic's own in the call rules and the configuration (TON-0002): its
// bounds, the Unavailable answer and the frame. Pure domain functions. What
// every Motif shares is tested in @polyphony/motif.
import { callShapeOk, maxArgsBytes } from "@polyphony/motif/domain";
import { describe, expect, it } from "vitest";
import { ARG_BYTES, UNAVAILABLE, unavailableFor } from "../src/domain/call.ts";
import { parseTonicFrame } from "../src/domain/config.ts";
import { FRAME } from "./fixtures/config.ts";

describe("the call's shape", () => {
  const ok = (tool: string, args: string) => callShapeOk("c", tool, args, maxArgsBytes(ARG_BYTES, tool));

  it("is three strings with arguments within 4 KiB of UTF-8", () => {
    const max = 4096;
    expect(maxArgsBytes(ARG_BYTES, "tonic.search")).toBe(max);
    expect(ok("t", "{}")).toBe(true);
    expect(ok("t", "a".repeat(max))).toBe(true);
    expect(ok("t", "a".repeat(max + 1))).toBe(false);
    // 2 bytes each in UTF-8: half as many characters reach the bound.
    expect(ok("t", "é".repeat(max / 2))).toBe(true);
    expect(ok("t", "é".repeat(max / 2 + 1))).toBe(false);
  });

  it("is 260 KiB for tonic.draft_profile, and for no other name", () => {
    const max = 260 * 1024;
    expect(ok("tonic.draft_profile", "a".repeat(max))).toBe(true);
    expect(ok("tonic.draft_profile", "a".repeat(max + 1))).toBe(false);
    for (const tool of ["tonic.show_draft", "tonic.Draft_profile", "constructor", "__proto__"]) expect(ok(tool, "a".repeat(4097)), tool).toBe(false);
  });
});

describe("the Unavailable answer", () => {
  it("is one fixed result whatever the reason, and keeps only a well-formed kid for the log", () => {
    expect(UNAVAILABLE).toEqual({ kind: "err", code: "unavailable", message: "unavailable" });
    expect(unavailableFor("pointer:signature", "publish-1")).toEqual({ result: UNAVAILABLE, outcome: "unavailable", reason: "pointer:signature", kid: "publish-1" });
    expect(unavailableFor("storage", null).result).toEqual(unavailableFor("parse:roles[0].title:too_long", null).result);
    expect(unavailableFor("version:unknown-kid", "<script>").kid).toBeNull();
  });
});

describe("parseTonicFrame (TONIC_FRAME)", () => {
  it("reads owner, about and source through TON-0001's parseFrame", () => {
    const r = parseTonicFrame(JSON.stringify(FRAME));
    expect(r.ok && r.value).toEqual(FRAME);
  });

  it.each<[string, unknown, string]>([
    ["no value", undefined, "missing-frame"],
    ["an empty value", "", "missing-frame"],
    ["not JSON", "{", "malformed-frame"],
    ["an array", "[]", "malformed-frame"],
    ["a missing member", JSON.stringify({ owner: FRAME.owner, about: FRAME.about }), "malformed-frame"],
    ["an extra member", JSON.stringify({ ...FRAME, licence: "x" }), "malformed-frame"],
    ["a __proto__ member", `{"owner":"a","about":"b","source":"https://x.example.org/","__proto__":{}}`, "malformed-frame"],
    ["an owner that isn't text", JSON.stringify({ ...FRAME, owner: 1 }), "frame:owner:wrong_type"],
    ["a lone surrogate", `{"owner":"\ud800","about":"b","source":"https://x.example.org/"}`, "malformed-frame"],
  ])("refuses %s, by name", (_what, text, problem) => {
    expect(parseTonicFrame(text)).toEqual({ ok: false, problem });
  });

  it("names the field and the rule parseFrame gives, never the value", () => {
    const r = parseTonicFrame(JSON.stringify({ ...FRAME, source: "http://secret-host.example.org/" }));
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.problem.startsWith("frame:source:")).toBe(true);
    expect(r.problem).not.toContain("secret-host");
  });
});
