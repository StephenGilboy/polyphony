// CAD-0014 in the Workers runtime: the closed list of Owner page calls, made
// in WASM. Every case of its three lists in fixtures/health_parity.json (written
// from native Rust) must give the same JSON through the exports.
import {
  BoundMotifs,
  type CallGate,
  carryOutCall,
  claimsFor,
  confirmationWanted,
  type HealthPolicy,
  type IsolateBreakers,
  type OwnerPageContext,
  ownerPageCall,
  type Registry,
} from "@polyphony/counterpoint";
import { describe, expect, it } from "vitest";
import parity from "./fixtures/health_parity.json";
import { value } from "./helpers";

const KIND = "lessons_review";
const DIGEST = "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad";
const plain = (x: unknown): unknown => JSON.parse(JSON.stringify(x));

/** A case of the three lists, as Rust wrote it. */
type Case = Omit<(typeof parity.could_call)[number], "ctx" | "used" | "out"> & { ctx: object; used: object; out: unknown };
const noTexts = { metaJson: undefined, requestState: undefined, inputResponsesJson: undefined };

function set(c: Case) {
  const motifs = new BoundMotifs();
  for (const m of c.manifests) value(motifs.acceptManifest("MOTIF_REPERTOIRE", m));
  const { registry, read_at } = c.gate.snapshot;
  const gate: CallGate = { lockedDown: c.gate.locked_down, snapshot: { registry: registry as Registry, readAt: read_at }, breakers: c.gate.breakers as IsolateBreakers };
  return { motifs, gate, ctx: c.ctx as OwnerPageContext, policy: c.policy as HealthPolicy };
}

describe("Owner page calls, in parity with native Counterpoint", () => {
  it("couldCall", () => {
    for (const c of parity.could_call as Case[]) {
      const { motifs, gate, policy } = set(c);
      expect(plain(motifs.couldCall(c.call, c.now, gate, policy))).toEqual(c.out);
    }
  });

  it("ownerPageCheckCall", () => {
    for (const c of parity.owner_page_check_call as Case[]) {
      const { motifs, gate, ctx, policy } = set(c);
      const r = motifs.ownerPageCheckCall(ctx, c.call, c.now, gate, policy);
      expect(plain(r.ok ? claimsFor(r.value, { argsJson: "{}", ...noTexts }) : r)).toEqual(c.out);
    }
  });

  it("carryOutCheckCall", () => {
    for (const c of parity.carry_out_check_call as Case[]) {
      const { motifs, gate, ctx, policy } = set(c);
      const r = motifs.carryOutCheckCall(ctx, c.used, c.now, gate, policy);
      const got = r.ok ? { ok: true, value: { args: r.value.argsJson, claims: value(claimsFor(r.value.call, { argsJson: r.value.argsJson, ...noTexts })) } } : r;
      expect(plain(got)).toEqual(c.out);
    }
  });
});

describe("Owner page calls from TypeScript", () => {
  it("the list says what each call is, and which one carries out a kind", () => {
    expect(value(ownerPageCall("lessons_choose"))).toEqual({ call: "lessons_choose", motif: "repertoire", tool: "repertoire.review_choose", writes: true, opens: null, carries_out: null });
    expect(value(ownerPageCall("lessons_fix")).opens).toBe(KIND);
    expect(value(carryOutCall(KIND)).call).toBe("lessons_carry_out");
  });

  it("a Motif's answer opens a Confirmation with its own digest and counts, or none", () => {
    const counts = { publish: 7, for_everyone: 6, turn_down: 2 };
    expect(value(confirmationWanted(KIND, JSON.stringify({ fixed: { digest: DIGEST, counts } })))).toEqual({ outcome: "fixed", digest: DIGEST, counts });
    expect(value(confirmationWanted(KIND, '{"not_fixed":{"why":"changed"}}'))).toEqual({ outcome: "not_fixed" });
    expect(confirmationWanted(KIND, JSON.stringify({ fixed: { digest: DIGEST, counts: { ...counts, for_everyone: 8 } } })).ok).toBe(false);
  });

  it("security: a value of another type, or a receiver that isn't a table, is refused and never thrown", () => {
    const [c] = parity.could_call as Case[];
    if (c === undefined) throw new Error("no case");
    const { motifs, gate, ctx, policy } = set(c);
    const malformed = { ok: false, error: { type: "MalformedInput" } };
    for (const bad of [undefined, null, 1, "\ud800"]) {
      expect(ownerPageCall(bad as never)).toEqual(malformed);
      expect(carryOutCall(bad as never)).toEqual(malformed);
      expect(confirmationWanted(KIND, bad as never)).toEqual(malformed);
      expect(motifs.couldCall(bad as never, c.now, gate, policy)).toEqual(malformed);
      expect(motifs.ownerPageCheckCall(ctx, bad as never, c.now, gate, policy)).toEqual(malformed);
      expect(motifs.ownerPageCheckCall(bad as never, "lessons_pile", c.now, gate, policy)).toEqual(malformed);
      expect(motifs.carryOutCheckCall(ctx, bad as never, c.now, gate, policy)).toEqual(malformed);
      expect(motifs.carryOutCheckCall(bad as never, c.used, c.now, gate, policy)).toEqual(malformed);
    }
    expect(BoundMotifs.prototype.carryOutCheckCall.call({} as never, ctx, c.used, c.now, gate, policy)).toEqual(malformed);
  });
});
