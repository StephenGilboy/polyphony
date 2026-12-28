// Fugue's own configuration, read (FUG-0003). Pure domain functions. What
// every Motif shares is tested in @polyphony/motif.
import { describe, expect, it } from "vitest";
import { parseCursorKeys, parseDuplicateKeySecret, parseFugueConfig, responsesOpen, withOwnerSubject } from "../src/domain/config.ts";

describe("Fugue's own configuration values", () => {
  it("reads the config text and the duplicate-key secret only as present, for fugue-core to check", () => {
    expect(parseFugueConfig("{}")).toEqual({ ok: true, value: "{}" });
    expect(parseFugueConfig(undefined)).toEqual({ ok: false, problem: "missing-fugue-config" });
    expect(parseFugueConfig("")).toEqual({ ok: false, problem: "missing-fugue-config" });
    expect(parseDuplicateKeySecret("x")).toEqual({ ok: true, value: "x" });
    expect(parseDuplicateKeySecret(undefined)).toEqual({ ok: false, problem: "missing-duplicate-key-secret" });
  });

  it.each<[string, unknown, string]>([
    ["no value", undefined, "missing-cursor-keys"],
    ["an empty value", "", "missing-cursor-keys"],
    ["not JSON", "keys", "malformed-cursor-keys"],
    ["a list", "[]", "malformed-cursor-keys"],
    ["no current key", JSON.stringify({ accepted: [] }), "malformed-cursor-keys"],
    ["accepted not a list", JSON.stringify({ current: { kid: "k", secret: "s" }, accepted: {} }), "malformed-cursor-keys"],
    ["a lone surrogate", '{"current":{"kid":"\ud800"},"accepted":[]}', "malformed-cursor-keys"],
  ])("refuses cursor keys with %s", (_name, text, problem) => {
    expect(parseCursorKeys(text)).toEqual({ ok: false, problem });
  });

  it("passes the cursor keys' shape on, for fugue-core to check every member", () => {
    const keys = { current: { kid: "k1", secret: "s" }, accepted: [] };
    expect(parseCursorKeys(JSON.stringify(keys))).toEqual({ ok: true, value: keys });
  });
});

describe("security: withOwnerSubject (FUG-0011: the Owner's SubjectId is OWNER_SUBJECT_ID, the one pattern for Motifs)", () => {
  const subject = `${"O".repeat(42)}A`;
  const configWithout = JSON.stringify({ frame: { about: "x" }, owner: { date_skew_secs: 300 } });

  it("puts OWNER_SUBJECT_ID into the config's owner section, keeping every other member", () => {
    const r = withOwnerSubject(configWithout, subject);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(JSON.parse(r.value)).toEqual({ frame: { about: "x" }, owner: { date_skew_secs: 300, subject } });
  });

  it("makes the owner section when the config has none, so fugue-core names what else is missing", () => {
    const r = withOwnerSubject(JSON.stringify({ frame: {} }), subject);
    expect(r.ok && JSON.parse(r.value)).toEqual({ frame: {}, owner: { subject } });
  });

  it.each([[undefined], [""], [null], [1], [["x"]]])("refuses a missing or non-text OWNER_SUBJECT_ID %j", (value) => {
    expect(withOwnerSubject(configWithout, value)).toEqual({ ok: false, problem: "missing-owner-subject" });
  });

  it("refuses a config that names owner.subject itself, whatever it holds, so there is one source", () => {
    for (const named of [subject, "someone-else", "", null]) {
      const text = JSON.stringify({ owner: { subject: named, date_skew_secs: 300 } });
      expect(withOwnerSubject(text, subject)).toEqual({ ok: false, problem: "owner-subject-in-config" });
    }
  });

  it.each([["not json"], ["[]"], ["null"], ['"text"'], ['{"owner": []}'], ['{"owner": "x"}'], ['{"owner": null}'], ['{"__proto__": {}}']])("refuses a config that isn't an object with an object owner: %s", (text) => {
    expect(withOwnerSubject(text, subject)).toEqual({ ok: false, problem: "malformed-fugue-config" });
  });

  it("never echoes the config or the subject in a problem", () => {
    const r = withOwnerSubject(JSON.stringify({ owner: { subject: "leak-me" } }), "leak-me-too");
    expect(JSON.stringify(r)).not.toContain("leak-me");
  });
});

describe("security: responsesOpen (FUG-0011, D-389)", () => {
  it("is open only for exactly the text open", () => {
    expect(responsesOpen("open")).toBe(true);
    for (const v of [undefined, null, "", "Open", "OPEN", " open", "open ", "open\n", "closed", "yes", "true", "1", 1, true]) expect(responsesOpen(v), String(v)).toBe(false);
  });
});
