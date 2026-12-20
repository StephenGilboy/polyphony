// OVT-0007 PR 2: the Owner's pre-flight for POLYPHONY_OVERTURE_CHAT reads the
// three environments and names every gap in one list, never a value, with the
// deploy's own check (overtureChatProblem). An unreadable variable is never
// reported as missing.
import { test } from "node:test";
import assert from "node:assert/strict";
import { CALLABLE_CODES } from "../../../../../edge/workers/overture/src/domain/chat/models.ts";
import { chatConfigGaps } from "../../../deploy/lib/chat-config-check.mjs";

const CHAT = JSON.stringify({
  session_seconds: 1801,
  limits: { message_chars: 2001, history_turns: 11, history_chars: 12001, tool_result_chars: 4001, tool_calls: 3, output_tokens: 1001 },
  caps: Object.fromEntries(CALLABLE_CODES.map((c) => [c, { requests: 101, tokens: 50001 }])),
  per_network: { limit: 17, period: 60 },
  per_session: { limit: 7, period: 10 },
});
const ok = (value = CHAT) => ({ status: "ok", value });

test("given a sound value in staging, production and its production-plan mirror, there is no gap", () => {
  assert.deepEqual(chatConfigGaps({ staging: ok(), production: ok(), "production-plan": ok() }), []);
});

test("given several gaps, each environment's are all named in one list, and no value is printed", () => {
  const bad = JSON.stringify({ ...JSON.parse(CHAT), session_seconds: 1, per_network: { limit: 17, period: 30 } });
  const gaps = chatConfigGaps({ staging: { status: "missing" }, production: ok(bad), "production-plan": { status: "unreadable" } });
  assert.equal(gaps.length, 4, gaps.join("\n"));
  assert.match(gaps[0], /^staging: POLYPHONY_OVERTURE_CHAT is not set/);
  assert.match(gaps[1], /^production: .*session_seconds/);
  assert.match(gaps[2], /^production: .*per_network/);
  assert.match(gaps[3], /^production-plan: .*can't be read with this token.*not the same as missing/);
  for (const n of ["1801", "2001", "50001", "17"]) assert.ok(!gaps.join("\n").includes(n), "a gap quotes a value");
});

test("given production-plan's mirror differing from production's, it says to run the bootstrap", () => {
  const other = JSON.stringify({ ...JSON.parse(CHAT), session_seconds: 1802 });
  const gaps = chatConfigGaps({ staging: ok(), production: ok(), "production-plan": ok(other) });
  assert.equal(gaps.length, 1);
  assert.match(gaps[0], /production-plan: .* differs from production's; run the bootstrap/);
  assert.ok(!gaps[0].includes("1802"));
});
