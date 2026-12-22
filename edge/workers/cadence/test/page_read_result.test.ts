// CAD-0011: how one read ends, as the plan's table, one row at a time. Only a
// clear no is `refused`, because `refused` makes Overture delete its Copy;
// anything the page read doesn't know is `failed`.
import type { CounterpointError } from "@polyphony/counterpoint";
import { describe, expect, it } from "vitest";
import { type ReadEnd, readResultOf } from "../src/domain/page_read.ts";
import { SECRET, err, ok } from "./page_read_world.ts";

const from = (e: ReadEnd) => {
  const r = readResultOf(e);
  return `${r.read.type}:${r.code}`;
};
const answer = (text: unknown, kind = "fugue.read"): ReadEnd => ({ end: "answer", kind, text });
const check = (type: string, held = true): ReadEnd => ({ end: "not_allowed", error: { type } as CounterpointError, held });
const text = (t: string) => JSON.stringify({ kind: "ok", content: [{ type: "text", text: t }] });
const frame = { about: "a", licence: {}, source: "s" };

describe("how a read ends (security: failed unless it is a clear no)", () => {
  it.each<[string, ReadEnd, string]>([
    ["an accepted answer", answer(ok({ ...frame, body: { blocks: [], slug: "s", title: "t" } })), "answered:ok"],
    ["not_found", answer(err("not_found")), "refused:not_found"],
    ["invalid_arguments", answer(err("invalid_arguments")), "refused:invalid_arguments"],
    ["an answer in the kind's not-found shape", answer(ok({ ...frame, body: { message: "gone" } })), "refused:not_found"],
    ["the Motif's fixed refusal", answer(err("internal", "refused")), "opaque:opaque"],
    ["internal with any other message", answer(err("internal", "Refused")), "failed:motif_error"],
    ["unavailable, even saying refused", answer(err("unavailable", "refused")), "failed:motif_error"],
    ["a Scope the set lacks", check("ScopeNotGranted"), "refused:not_offered"],
    ["an unknown Tool of a held manifest", check("UnknownTool"), "refused:not_offered"],
    ["an unknown Tool with no manifest held", check("UnknownTool", false), "failed:unrouted"],
    ["a Motif that can't take calls", check("MotifUnavailable"), "failed:motif_unavailable"],
    ["a snapshot past its age", check("RegistryUnavailable"), "failed:registry_unavailable"],
    ["an error added to Counterpoint later", check("SomethingNew"), "failed:internal"],
    ["Lockdown from the call check", check("LockedDown"), "failed:internal"],
    ["no binding", { end: "unrouted" }, "failed:unrouted"],
    ["the deadline before the call", { end: "deadline", sent: false }, "failed:deadline"],
    ["the deadline during the call", { end: "deadline", sent: true }, "failed:deadline"],
    ["a thrown call", { end: "transport" }, "failed:transport"],
    ["a signing failure", { end: "internal" }, "failed:internal"],
    ["an end nobody wrote down", { end: "later" } as unknown as ReadEnd, "failed:internal"],
    ["text that isn't JSON", answer("not json"), "failed:internal"],
    ["an answer that isn't text", answer({ kind: "err", code: "not_found" }), "failed:internal"],
    ["null", answer("null"), "failed:internal"],
    ["an unknown code", answer(err("gone_for_good")), "failed:internal"],
    ["not_found with an unknown member", answer(JSON.stringify({ kind: "err", code: "not_found", message: "m", extra: 1 })), "failed:internal"],
    ["an unknown kind", answer(ok({}), "fugue.nope"), "failed:internal"],
    ["a kind that reads nothing", answer(ok({}), "site.chat"), "failed:reads_nothing"],
    ["two texts", answer(JSON.stringify({ kind: "ok", content: [{ type: "text", text: "{}" }, { type: "text", text: "{}" }] })), "failed:not_one_text"],
    ["over the kind's cap", answer(text("x".repeat(1048577)), "fugue.latest"), "failed:too_large"],
    ["nested too deep", answer(text("[".repeat(40) + "]".repeat(40))), "failed:too_deep"],
    ["inner text that isn't JSON", answer(text("<b>hi</b>")), "failed:not_json"],
    ["a repeated key", answer(text('{"about":1,"about":2}')), "failed:repeated_key"],
    ["not an object", answer(text("[]")), "failed:not_object"],
    ["an unknown member", answer(ok({ ...frame, body: {}, more: 1 })), "failed:unknown_member"],
    ["a missing member", answer(ok({ about: "a" })), "failed:missing_member"],
    ["a body of neither shape", answer(ok({ ...frame, body: { title: "t" } })), "failed:body_shape"],
    ["items that aren't a list", answer(ok({ ...frame, body: { items: 1 } }), "fugue.latest"), "failed:items_not_array"],
    ["too many items", answer(ok({ ...frame, body: { items: Array(101).fill({}) } }), "fugue.latest"), "failed:too_many_items"],
  ])("%s", (_, end, want) => {
    expect(from(end)).toBe(want);
  });

  it("a request for the person's input is failed, never a form", () => {
    const form = { kind: "input_required", request_state: "s", requests: { confirm: { message: SECRET, fields: { ok: { type: "boolean", title: "Publish" } } } } };
    const r = readResultOf(answer(JSON.stringify(form)));
    expect(`${r.read.type}:${r.code}`).toBe("failed:input_required");
    expect(JSON.stringify(r)).not.toContain(SECRET);
  });

  it("only an accepted answer carries a value, and no end carries a Motif's error text", () => {
    for (const e of [answer(err("internal")), answer(err("not_found")), answer(text(SECRET)), check("UnknownTool")]) {
      const r = readResultOf(e);
      expect(r.value).toBeUndefined();
      expect(JSON.stringify(r)).not.toContain(SECRET);
    }
  });
});
