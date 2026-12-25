// REP-0006: the evals' harness runs the Worker's reading Tools over Node's
// SQLite. The real Worker, over local D1, gives the same Library and calls
// the same answers, byte for byte: the committed ones, which
// test/node/evals.test.ts holds the harness to.
import { afterEach, expect, it, vi } from "vitest";
import { ANSWERS_LIBRARY, ANSWERS_NOW, answerCalls } from "../evals/answers.ts";
import committed from "../evals/answers.json";
import { CONFIG, buildLibrary } from "../evals/library.ts";
import { direct, envWith } from "./fixtures/direct.ts";
import { reset, store } from "./fixtures/world.ts";

afterEach(() => void vi.useRealTimers());

it("answers the harness's calls exactly as the harness does", async () => {
  await reset();
  vi.useFakeTimers({ now: ANSWERS_NOW * 1000, toFake: ["Date"] });
  const library = buildLibrary(ANSWERS_LIBRARY, { today: "2026-12-24", environment: "staging", marked: false });
  for (const l of library.lessons) await store.storeRecord(l.record, l.indexed);
  const e = envWith({ REPERTOIRE_CONFIG: CONFIG });
  const answers = [];
  for (const [tool, args] of answerCalls(library.lessons.map((l) => l.id))) {
    const r = await direct(e, tool, args);
    answers.push({ tool, args, text: r.kind === "ok" ? r.content.map((c) => c.text).join("\n") : r.message, isError: r.kind !== "ok" });
  }
  expect(answers).toEqual(committed);
});
