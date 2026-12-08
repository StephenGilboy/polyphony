// Run by the "production" project: the Worker as wrangler.jsonc's
// env.production configures it, called over a real service binding. A
// Motif serves only local and staging, so this proves the allow-list is
// wired in the shell, not only in the domain unit test. Generic: the Motif
// template carries this file with only the Motif's names changed.
import { CONTRACT_VERSION } from "@polyphony/counterpoint";
import { describe, expect, it } from "vitest";
import { __motif__Manifest } from "../../src/domain/manifest.ts";
import { REFUSED, binding, claimsNow, logsOf, result, sign } from "../helpers.ts";

const motif = binding("__Motif__Motif");
const manifest = __motif__Manifest(CONTRACT_VERSION);
const tools = manifest.tools.map((t) => t.name);
const claims = () => claimsNow({ audience: manifest.motif, scopes: [...new Set(manifest.tools.map((t) => t.required_scope))].sort() });

describe("security: given the Worker running in production", () => {
  it("refuses every call with otherwise valid claims, and the log says why", async () => {
    const signed = await sign(claims());
    for (const tool of tools) {
      expect(result(await motif.call(signed, tool, "{}"))).toEqual(REFUSED);
    }
    const lines = await logsOf(() => motif.call(signed, tools[0] ?? "", "{}"));
    expect(lines.map((l) => JSON.parse(l).reason)).toEqual(["environment"]);
  });

  it("answers a Tool nobody lists with the same refusal, not not_found", async () => {
    expect(result(await motif.call(await sign(claims()), "nobody.lists_this", "{}"))).toEqual(REFUSED);
  });
});
