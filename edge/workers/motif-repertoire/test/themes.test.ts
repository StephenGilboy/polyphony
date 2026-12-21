// REP-0003 acceptance: repertoire.themes lists the configured vocabulary.
import { beforeEach, describe, expect, it } from "vitest";
import { TOOL_THEMES } from "../src/domain/manifest.ts";
import { body, call, CHAT, OWNER, reset } from "./fixtures/world.ts";

beforeEach(reset);

describe("repertoire.themes", () => {
  it("given a config with a Theme vocabulary and no Lessons, when called, then it lists the vocabulary", async () => {
    expect(body(await call(TOOL_THEMES))).toEqual(["ci", "merging", "security-checks", "testing"]);
  });

  it("answers the chat and the Owner the same vocabulary", async () => {
    expect(body(await call(TOOL_THEMES, {}, CHAT))).toEqual(body(await call(TOOL_THEMES, {}, OWNER)));
  });
});
