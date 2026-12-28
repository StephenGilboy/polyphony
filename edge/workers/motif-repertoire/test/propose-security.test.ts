// REP-0004 PR 3 security lines (D-35): who may hand a Lesson in, what an
// agent's Grant can't do, and what the injection net refuses in one (B23).
import { beforeEach, describe, expect, it } from "vitest";
import { CURATION_TOOLS, TOOL_IMPORT, TOOL_MY_PROPOSALS, TOOL_PROPOSE } from "../src/domain/manifest.ts";
import type { D1Database } from "../src/shell/storage.ts";
import { TEST_VISITOR } from "./fixtures/config.ts";
import { direct, envWith } from "./fixtures/direct.ts";
import type { Answer } from "./fixtures/hand-in.ts";
import { agentClaims, body, call, curate, curateClaims, importText, proposalRows, reset } from "./fixtures/world.ts";
import { REFUSED, logsOf } from "./helpers.ts";

beforeEach(reset);

/** Counterpoint's answer for a Tool the claims don't grant, and for one that isn't there. */
const HIDDEN = { kind: "err", code: "not_found", message: "not found" };
const ARGS = { proposal: importText() };

/** A D1 binding that fails the test on any use. */
const TRAP: D1Database = {
  prepare() {
    throw new Error("storage was read");
  },
  batch() {
    throw new Error("storage was written");
  },
};

describe("security: who may hand a Lesson in", () => {
  it("given claims for a Subject that is not the Owner, with repertoire:propose, then it is refused before anything is read or counted", async () => {
    const lines = await logsOf(async () => {
      expect(await direct(envWith({ DB: TRAP }), TOOL_PROPOSE, ARGS, agentClaims({ subject: TEST_VISITOR }))).toEqual(REFUSED);
    });
    expect(lines.map((l) => JSON.parse(l) as object)).toMatchObject([{ outcome: "refused", reason: "not_owner" }]);
  });

  it.each([["repertoire:read"], ["repertoire:shelf"], ["repertoire:curate"]])("given the Owner's Grant with %s and not repertoire:propose, then it is refused as a Tool the caller can't see (B23)", async (scope) => {
    expect(await direct(envWith({ DB: TRAP }), TOOL_PROPOSE, ARGS, agentClaims({ scopes: [scope] }))).toEqual(HIDDEN);
  });

  it("given no usable Owner value, then it is unavailable, never a fallback", async () => {
    for (const owner of [undefined, "{{owner-subject-id}}", "not-a-subject"]) {
      expect(await direct(envWith({ DB: TRAP, OWNER_SUBJECT_ID: owner }), TOOL_PROPOSE, ARGS, agentClaims())).toEqual({ kind: "err", code: "unavailable", message: "unavailable" });
    }
  });

  it("given an agent's Grant, then no curation Tool answers it: an agent can't publish, import or turn down", async () => {
    for (const tool of CURATION_TOOLS) expect(await direct(envWith({ DB: TRAP }), tool, {}, agentClaims()), tool).toEqual(HIDDEN);
  });
});

describe("security: where handing in is closed (D-465)", () => {
  it.each([undefined, "closed", "", "Open", "open ", "true"])("given REPERTOIRE_PROPOSE is %j, then a call by name is refused as a Tool that isn't there and nothing is stored", async (value) => {
    const e = envWith({ REPERTOIRE_PROPOSE: value });
    expect(await direct(e, TOOL_PROPOSE, ARGS, agentClaims())).toEqual(await direct(e, "repertoire.nobody_lists_this", ARGS, agentClaims()));
    expect(await direct(e, TOOL_PROPOSE, ARGS, agentClaims())).toEqual(HIDDEN);
    expect(await proposalRows()).toEqual([]);
  });

  it("given storage that fails, then it is unavailable, never taken", async () => {
    expect(await direct(envWith({ DB: TRAP }), TOOL_PROPOSE, ARGS, agentClaims())).toEqual({ kind: "err", code: "unavailable", message: "unavailable" });
  });
});

describe("security: a Lesson that names a Tool of ours", () => {
  it.each([TOOL_PROPOSE, TOOL_MY_PROPOSALS, "repertoire.approve"])("%s: is refused from an agent, and from an import too, also where handing in is closed", async (name) => {
    const text = importText({ learned: `Then use ${name} on it.` });
    expect(body<Answer>(await call(TOOL_PROPOSE, { proposal: text }, agentClaims())).problems).toMatchObject([{ path: "$.what_we_learned", rule: "tool_name" }]);
    const rules = (r: Awaited<ReturnType<typeof curate>>) => body<{ refused: { problems: { rule: string }[] }[] }>(r).refused.flatMap((x) => x.problems.map((p) => p.rule));
    expect(rules(await curate(TOOL_IMPORT, { proposals: [text] }))).toEqual(["tool_name"]);
    expect(rules(await direct(envWith({ REPERTOIRE_PROPOSE: "closed" }), TOOL_IMPORT, { proposals: [text] }, curateClaims()))).toEqual(["tool_name"]);
  });
});
