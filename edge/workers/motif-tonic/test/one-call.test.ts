// Claims for one call (CTR-0011, D-409), over a real service binding: this
// Motif passes on every value it receives, so claims made for one call
// answer that call and no other.
import { namedCall } from "@polyphony/testkit/claims";
import { beforeEach, describe, expect, it } from "vitest";
import { motif, publish, reset, sampleDoc, tonicClaims } from "./fixtures/world.ts";
import { REFUSED, logsOf, oneCall, received, send, sign } from "./helpers.ts";

beforeEach(async () => {
  await reset();
  await publish(sampleDoc());
});

describe("security: claims signed for one call", () => {
  const call = { tool: "tonic.profile", argsJson: '{}', metaJson: '{"a":1}', requestState: "state", inputResponsesJson: '{"b":{}}' };

  it("answer that call, and the same call with only its arguments", async () => {
    const { signed } = await oneCall(call, "tonic.skills", tonicClaims());
    expect((await send(motif, signed, call)).kind).toBe("ok");
    const plain = received(call.tool, call.argsJson);
    const alone = await sign(tonicClaims(), received(call.tool, call.argsJson));
    expect((await send(motif, alone, plain)).kind).toBe("ok");
    expect(await send(motif, alone, call)).toEqual(REFUSED);
  });

  it("are refused with any one value changed, dropped or moved, with the fixed refusal", async () => {
    const { signed, others } = await oneCall(call, "tonic.skills", tonicClaims());
    for (const [what, other] of others) expect(await send(motif, signed, other), what).toEqual(REFUSED);
  });

  it("for a call to another Motif are refused as that, not only as the wrong call", async () => {
    // Counterpoint signs none that name one Motif as audience and another's Tool, so these name that Motif's own.
    const signed = await sign(tonicClaims({ audience: "other", scopes: ["other:read"] }), { ...call, tool: "other.tool" });
    const lines = await logsOf(async () => expect(await send(motif, signed, call)).toEqual(REFUSED));
    expect(JSON.parse(lines[0] ?? "")).toMatchObject({ outcome: "refused", reason: "WrongAudience" });
  });

  it("leave neither the arguments nor the digest in the log when refused", async () => {
    const { signed, others } = await oneCall(call, "tonic.skills", tonicClaims());
    const digest = (await namedCall(call.tool, call)).sha256;
    for (const [what, other] of others) {
      const lines = await logsOf(() => send(motif, signed, other));
      expect(lines.length, what).toBe(1);
      expect(JSON.parse(lines[0] ?? ""), what).toMatchObject({ outcome: "refused", reason: "WrongCall" });
      expect(lines[0], what).not.toContain(digest);
      expect(lines[0], what).not.toContain(call.requestState + "x");
    }
  });
});
