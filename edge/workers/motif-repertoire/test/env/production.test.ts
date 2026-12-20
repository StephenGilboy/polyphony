// Run by the "production" project: the Worker as wrangler.jsonc's
// env.production configures it. Unlike the template's Motifs, Repertoire
// serves production (REP-0003), held from the deploy by held.json; the core
// refuses a synthetic Library config there, so the test config is refused.
import { describe, expect, it } from "vitest";
import { TOOL_THEMES } from "../../src/domain/manifest.ts";
import { TEST_CONFIG } from "../fixtures/config.ts";
import { direct, envWith } from "../fixtures/direct.ts";
import { MISSING_ID, TOOLS, body, motif, repertoireClaims } from "../fixtures/world.ts";
import { REFUSED, claimsNow, logsOf, result, sign } from "../helpers.ts";

describe("security: given the Worker running in production", () => {
  it("refuses every call while its Library config is synthetic, and the log says why", async () => {
    const signed = await sign(repertoireClaims());
    for (const tool of TOOLS) expect(result(await motif.call(signed, tool, tool === TOOL_THEMES ? "{}" : `{"id":"${MISSING_ID}"}`))).toEqual(REFUSED);
    const lines = await logsOf(() => motif.call(signed, TOOL_THEMES, "{}"));
    expect(lines.map((l) => JSON.parse(l).reason)).toEqual(["config:repertoire-config:Refused"]);
  });

  it("serves a real Library config", async () => {
    const real = TEST_CONFIG.replace('"synthetic":true', '"synthetic":false');
    expect(body(await direct(envWith({ REPERTOIRE_CONFIG: real }), TOOL_THEMES, {}))).toEqual(["ci", "merging", "security-checks", "testing"]);
  });

  it("answers a Tool nobody lists, with invalid claims, with the fixed refusal, not not_found", async () => {
    expect(JSON.parse(await motif.call(await sign(claimsNow({ audience: "echo" })), "nobody.lists_this", "{}"))).toEqual(REFUSED);
  });
});
