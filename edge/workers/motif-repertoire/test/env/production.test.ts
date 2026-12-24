// Run by the "production" project: the Worker as wrangler.jsonc's
// env.production configures it. Unlike the template's Motifs, Repertoire
// serves production (REP-0003), kept off its deploy by staging-only.json; the core
// refuses a synthetic Library config there, so the test config is refused.
import { describe, expect, it } from "vitest";
import { TOOL_IMPORT, TOOL_THEMES } from "../../src/domain/manifest.ts";
import { TEST_CONFIG } from "../fixtures/config.ts";
import { direct, envWith } from "../fixtures/direct.ts";
import { DB, MISSING_ID, TOOLS, body, curateClaims, importText, motif, repertoireClaims } from "../fixtures/world.ts";
import { REFUSED, callAs, claimsNow, logsOf, received, send, sign } from "../helpers.ts";

describe("security: given the Worker running in production", () => {
  it("refuses every call while its Library config is synthetic, and the log says why", async () => {
    for (const tool of TOOLS) expect(await callAs(motif, repertoireClaims(), tool, tool === TOOL_THEMES ? "{}" : `{"id":"${MISSING_ID}"}`)).toEqual(REFUSED);
    const lines = await logsOf(() => callAs(motif, repertoireClaims(), TOOL_THEMES, "{}"));
    expect(lines.map((l) => JSON.parse(l).reason)).toEqual(["config:repertoire-config:Refused"]);
  });

  it("serves a real Library config", async () => {
    const real = TEST_CONFIG.replace('"synthetic":true', '"synthetic":false');
    expect(body(await direct(envWith({ REPERTOIRE_CONFIG: real }), TOOL_THEMES, {}))).toEqual(["ci", "merging", "security-checks", "testing"]);
  });

  it("answers a Tool nobody lists, with invalid claims, with the fixed refusal, not not_found", async () => {
    const signed = await sign(claimsNow({ audience: "echo" }), received("echo.hello", "{}"));
    expect(await send(motif, signed, received("repertoire.nobody_lists_this", "{}"))).toEqual(REFUSED);
  });
});

describe("security: given a fixture marked synthetic, when imported in production, then it is refused (D-349)", () => {
  it("stores nothing", async () => {
    const real = TEST_CONFIG.replace('"synthetic":true', '"synthetic":false');
    const r = await direct(envWith({ REPERTOIRE_CONFIG: real }), TOOL_IMPORT, { proposals: [importText({ synthetic: true })] }, curateClaims());
    expect(body<{ refused: { problems: { rule: string }[] }[] }>(r).refused.map((x) => x.problems.map((p) => p.rule))).toEqual([["synthetic_in_deployed"]]);
    expect((await DB.prepare("SELECT COUNT(*) AS n FROM proposals").first<{ n: number }>())?.n).toBe(0);
  });
});
