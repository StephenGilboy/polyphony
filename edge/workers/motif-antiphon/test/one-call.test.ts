// Claims for one call (CTR-0011, D-409), over a real service binding: this
// Motif passes on every value it receives, so claims made for one call
// answer that call and no other.
import { namedCall } from "@polyphony/testkit/claims";
import { beforeEach, describe, expect, it } from "vitest";
import { OWNER, antiphonClaims, motif, reset } from "./fixtures/world.ts";
import { REFUSED, logsOf, oneCall, received, send, sign } from "./helpers.ts";

beforeEach(() => reset());

describe("security: claims signed for one call", () => {
  const call = { tool: "antiphon.my_messages", argsJson: '{}', metaJson: '{"a":1}', requestState: "state", inputResponsesJson: '{"b":{}}' };

  it("answer that call, and the same call with only its arguments", async () => {
    const { signed } = await oneCall(call, "antiphon.intake", antiphonClaims());
    expect((await send(motif, signed, call)).kind).toBe("ok");
    const plain = received(call.tool, call.argsJson);
    const alone = await sign(antiphonClaims(), received(call.tool, call.argsJson));
    expect((await send(motif, alone, plain)).kind).toBe("ok");
    expect(await send(motif, alone, call)).toEqual(REFUSED);
  });

  it("are refused with any one value changed, dropped or moved, with the fixed refusal", async () => {
    const { signed, others } = await oneCall(call, "antiphon.intake", antiphonClaims());
    for (const [what, other] of others) expect(await send(motif, signed, other), what).toEqual(REFUSED);
  });

  it("for a call to another Motif are refused as that, not only as the wrong call", async () => {
    // Counterpoint signs none that name one Motif as audience and another's Tool, so these name that Motif's own.
    const signed = await sign(antiphonClaims({ audience: "other", scopes: ["other:read"] }), { ...call, tool: "other.tool" });
    const lines = await logsOf(async () => expect(await send(motif, signed, call)).toEqual(REFUSED));
    expect(JSON.parse(lines[0] ?? "")).toMatchObject({ outcome: "refused", reason: "WrongAudience" });
  });

  it("leave neither the arguments nor the digest in the log when refused", async () => {
    const { signed, others } = await oneCall(call, "antiphon.intake", antiphonClaims());
    const digest = (await namedCall(call.tool, call)).sha256;
    for (const [what, other] of others) {
      const lines = await logsOf(() => send(motif, signed, other));
      expect(lines.length, what).toBe(1);
      expect(JSON.parse(lines[0] ?? ""), what).toMatchObject({ outcome: "refused", reason: "WrongCall" });
      expect(lines[0], what).not.toContain(digest);
      expect(lines[0], what).not.toContain(call.requestState + "x");
    }
  });

  it("are refused as the wrong call for an Owner Tool too, before anyone asks who the caller is", async () => {
    const read = { ...call, tool: "antiphon.vocabulary" };
    const owner = await oneCall(read, "antiphon.vocabulary_set", antiphonClaims(OWNER));
    expect((await send(motif, owner.signed, read)).kind).toBe("ok");
    const visitor = await oneCall(read, "antiphon.vocabulary_set", antiphonClaims({ ...OWNER, subject: `${"P".repeat(42)}w` }));
    for (const { signed, others } of [owner, visitor]) {
      for (const [what, other] of others) {
        const lines = await logsOf(async () => expect(await send(motif, signed, other), what).toEqual(REFUSED));
        expect(JSON.parse(lines[0] ?? ""), what).toMatchObject({ outcome: "refused", reason: "WrongCall" });
      }
    }
  });
});
