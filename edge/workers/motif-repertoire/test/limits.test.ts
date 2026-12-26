// REP-0021 PR 1: Repertoire's own numbers against the core's. What each one
// does is curation.test.ts's and approval.test.ts's.
import { describe, expect, it } from "vitest";
import coreLimits from "../../../../crates/repertoire-core/src/limits.rs?raw";
import { MAX_IMPORT_PROPOSALS, MAX_OPEN_PROPOSALS } from "../src/domain/limits.ts";

describe("the most Proposals one import takes", () => {
  it("is within the core's own ceiling, which sizes the lists an import passes to it", () => {
    const ceiling = /pub const MAX_IMPORT_BATCH: usize = (\d+);/.exec(coreLimits)?.[1];
    expect(Number(ceiling)).toBeGreaterThanOrEqual(MAX_IMPORT_PROPOSALS);
  });
});

describe("the most open Proposals agents may have (REP-0004)", () => {
  it("always leaves room for one whole import", () => {
    const most = /pub const MAX_AGENT_OPEN_PROPOSALS: u32 = (\d+);/.exec(coreLimits)?.[1];
    expect(Number(most)).toBe(MAX_OPEN_PROPOSALS - MAX_IMPORT_PROPOSALS);
  });
});
