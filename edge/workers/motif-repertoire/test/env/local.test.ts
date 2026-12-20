// Run by the "local" project: the Worker as wrangler.jsonc's top level
// configures it (POLYPHONY_ENVIRONMENT local), called over a real service
// binding.
import { describe, expect, it } from "vitest";
import { TOOL_THEMES } from "../../src/domain/manifest.ts";
import { body, call } from "../fixtures/world.ts";

describe("given the Worker in local", () => {
  it("serves a call with valid claims", async () => {
    expect(body(await call(TOOL_THEMES))).toEqual(["ci", "merging", "security-checks", "testing"]);
  });
});
