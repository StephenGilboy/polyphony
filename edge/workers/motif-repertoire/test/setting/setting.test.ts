// REP-0004 PR 3 (D-465): whether agents can hand Lessons in is read once, when
// the Worker starts. The real bundle, started once for each value.
import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { CURATION_TOOLS, TOOL_PROPOSE, TOOL_READ, TOOL_SEARCH, TOOL_THEMES } from "../../src/domain/manifest.ts";
import { TEST_OWNER } from "../fixtures/config.ts";
import { type MotifRpc, callAs, claimsNow } from "../helpers.ts";
import { SETTINGS } from "./values.ts";

type Bound = MotifRpc & { manifest(): Promise<string> };
const bound = (binding: string) => (env as unknown as Record<string, Bound>)[binding] as Bound;
const CLOSED_TOOLS = [TOOL_THEMES, TOOL_SEARCH, TOOL_READ, ...CURATION_TOOLS];
const agent = () => claimsNow({ audience: "repertoire", subject: TEST_OWNER, scopes: ["repertoire:propose"] });

describe.each(SETTINGS)("security: given REPERTOIRE_PROPOSE is $value ($binding)", ({ binding, open }) => {
  it(`then the manifest ${open ? "has repertoire.propose beside" : "has only"} the other Tools`, async () => {
    const { tools } = JSON.parse(await bound(binding).manifest()) as { tools: { name: string }[] };
    expect(tools.map((t) => t.name)).toEqual(open ? [...CLOSED_TOOLS, TOOL_PROPOSE] : CLOSED_TOOLS);
  });

  it(`then a call by name ${open ? "reaches the Tool" : "is refused as a Tool that doesn't exist, before any storage"}`, async () => {
    const r = await callAs(bound(binding), agent(), TOOL_PROPOSE, JSON.stringify({ proposal: "{}" }));
    // Open, it gets as far as its storage, which has no tables here.
    expect(r).toEqual(open ? { kind: "err", code: "unavailable", message: "unavailable" } : { kind: "err", code: "not_found", message: "not found" });
    expect(await callAs(bound(binding), agent(), "repertoire.nobody_lists_this", "{}")).toEqual({ kind: "err", code: "not_found", message: "not found" });
  });
});
