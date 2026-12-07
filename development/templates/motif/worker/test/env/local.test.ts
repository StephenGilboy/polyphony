// Run by the "local" project: the Worker as wrangler.jsonc's top level
// configures it (POLYPHONY_ENVIRONMENT local), called over a real service
// binding. Generic: the Motif template carries this file with only the
// Motif's names changed.
import { CONTRACT_VERSION } from "@polyphony/counterpoint";
import { describe, expect, it } from "vitest";
import { __motif__Manifest } from "../../src/domain/manifest.ts";
import { binding, claimsNow, result, sign } from "../helpers.ts";

const motif = binding("__Motif__Motif");
const manifest = __motif__Manifest(CONTRACT_VERSION);
const first = manifest.tools[0];
const claims = () => claimsNow({ audience: manifest.motif, scopes: [first?.required_scope ?? ""] });

describe("given the Worker in local", () => {
  it("serves a call with valid claims", async () => {
    const r = result(await motif.call(await sign(claims()), first?.name ?? "", "{}"));
    expect(r.kind).toBe("ok");
  });
});
