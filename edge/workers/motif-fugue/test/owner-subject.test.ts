// FUG-0011: Fugue takes the Owner's SubjectId from the plain OWNER_SUBJECT_ID
// var (filled from {{owner-subject-id}}, as Fermata and Cadence are), never
// from FUGUE_CONFIG. Missing, or named in FUGUE_CONFIG too, every call is
// refused before anything is read, and the log names the problem only.
import { beforeEach, describe, expect, it } from "vitest";
import { CONFIG, CONFIG_TEXT, OWNER_SUBJECT } from "./fixtures/config.ts";
import { body, callLogged, fugueClaims, fugueWith, motif, postText, reset } from "./fixtures/world.ts";
import { REFUSED, sign } from "./helpers.ts";

beforeEach(reset);

const OWNER_SCOPES = ["fugue:read", "fugue:read_private", "fugue:write"];

describe("acceptance: the Owner is the OWNER_SUBJECT_ID var", () => {
  it("given the test env, then FUGUE_CONFIG names no owner.subject and the Owner's Tools answer OWNER_SUBJECT_ID's Subject", async () => {
    expect(Object.hasOwn(JSON.parse(CONFIG_TEXT).owner as object, "subject")).toBe(false);
    const signed = await sign(fugueClaims({ subject: OWNER_SUBJECT, scopes: OWNER_SCOPES }));
    const r = JSON.parse(await motif.call(signed, "fugue.drafts", "{}")) as Parameters<typeof body>[0];
    expect(body(r)).toEqual({ drafts: [] });
  });

  it("given another OWNER_SUBJECT_ID, then the old Owner is refused and the new one served", async () => {
    const other = `${"P".repeat(42)}A`;
    const m = fugueWith({ OWNER_SUBJECT_ID: other });
    const old = await sign(fugueClaims({ subject: OWNER_SUBJECT, scopes: OWNER_SCOPES }));
    expect(JSON.parse(await m.call(old, "fugue.drafts", "{}"))).toEqual(REFUSED);
    const now = await sign(fugueClaims({ subject: other, scopes: OWNER_SCOPES }));
    expect((JSON.parse(await m.call(now, "fugue.drafts", "{}")) as { kind: string }).kind).toBe("ok");
  });
});

describe("security: a missing or doubled Owner SubjectId refuses every call", () => {
  it.each([
    ["missing", { OWNER_SUBJECT_ID: undefined }, "config:missing-owner-subject"],
    ["empty", { OWNER_SUBJECT_ID: "" }, "config:missing-owner-subject"],
    ["also in FUGUE_CONFIG", { FUGUE_CONFIG: JSON.stringify({ ...CONFIG, owner: { subject: OWNER_SUBJECT, date_skew_secs: 300 } }) }, "config:owner-subject-in-config"],
    ["FUGUE_CONFIG not an object", { FUGUE_CONFIG: "[]" }, "config:malformed-fugue-config"],
  ])("given OWNER_SUBJECT_ID %s, then fugue.latest is refused and the log names only the problem", async (_name, over, reason) => {
    const m = fugueWith(over);
    const { result, line, raw } = await callLogged(m, "fugue.latest");
    expect(result).toEqual(REFUSED);
    expect(line["reason"]).toBe(reason);
    expect(raw).not.toContain(OWNER_SUBJECT);
  });

  it("given a valid OWNER_SUBJECT_ID that fugue-core refuses as a Subject, then refused with fugue-core's reason", async () => {
    const { result, line } = await callLogged(fugueWith({ OWNER_SUBJECT_ID: "not a subject" }), "fugue.latest");
    expect(result).toEqual(REFUSED);
    expect(String(line["reason"])).toMatch(/^config:fugue-config:/);
    void postText;
  });
});
