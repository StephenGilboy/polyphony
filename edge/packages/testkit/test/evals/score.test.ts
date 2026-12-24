// OVT-0014 PR 1: how several runs of one case become one result, and how
// outcomes become shares.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { RESULTS, type Result, rates, shareText, worstOf } from "../../src/evals/score.ts";

/** Every way `length` runs can end, in every order. */
const everyOrder = (length: number): Result[][] => (length === 0 ? [[]] : everyOrder(length - 1).flatMap((rest) => RESULTS.map((r) => [r, ...rest])));

/** A list of `length` empty places, as a runner that fills one in by index starts with. */
function places<T>(length: number): T[] {
  const list: T[] = [];
  list.length = length;
  return list;
}

describe("given the runs of one case", () => {
  it("then one failed run fails the case, however many passed", () => {
    assert.equal(worstOf(4, ["passed", "passed", "failed", "passed"]), "failed");
  });

  it("then an unfinished run leaves the case unfinished, and a failed one still fails it", () => {
    assert.equal(worstOf(2, ["passed", "unfinished"]), "unfinished");
    assert.equal(worstOf(2, ["unfinished", "failed"]), "failed");
  });

  it("then fewer runs than were asked for is never a pass", () => {
    assert.equal(worstOf(3, ["passed", "passed"]), "unfinished");
    assert.equal(worstOf(1, []), "unfinished");
    assert.equal(worstOf(3, ["failed"]), "failed");
  });

  it("security: property: for every order of up to five runs, a pass means every run asked for passed, and a failure means one failed", () => {
    for (const length of [0, 1, 2, 3, 4, 5]) {
      for (const runs of everyOrder(length)) {
        for (const n of [1, 3, 5]) {
          const result = worstOf(n, runs);
          assert.equal(result === "failed", runs.includes("failed"), `${n}: ${runs.join()}`);
          assert.equal(result === "passed", runs.length >= n && runs.every((r) => r === "passed"), `${n}: ${runs.join()}`);
        }
      }
    }
  });

  it("security: then an ending nobody defined is unfinished, never a pass", () => {
    assert.equal(worstOf(2, ["passed", "PASSED" as Result]), "unfinished");
  });

  it("security: then a run that never reported, an empty place in the list, is unfinished", () => {
    assert.equal(worstOf(3, places<Result>(3)), "unfinished");
    const runs = places<Result>(3);
    runs[0] = "passed";
    runs[2] = "passed";
    assert.equal(worstOf(3, runs), "unfinished");
    assert.equal(worstOf(2, runs), "unfinished");
    runs[2] = "failed";
    assert.equal(worstOf(3, runs), "failed");
  });

  it("then a number of runs that isn't a positive whole number is refused", () => {
    for (const n of [0, -1, 1.5, Number.NaN]) assert.throws(() => worstOf(n, ["passed"]), RangeError);
  });
});

describe("given the outcomes of some runs, in the caller's own words", () => {
  it("then each outcome has its count and what it is out of, in the caller's order, those that never happened included", () => {
    assert.deepEqual(rates(["used", "ignored", "refused"], ["used", "refused", "used"]), [
      { name: "used", count: 2, of: 3 },
      { name: "ignored", count: 0, of: 3 },
      { name: "refused", count: 1, of: 3 },
    ]);
  });

  it("then an outcome the caller never named is refused without repeating it, so no run drops out of the shares", () => {
    assert.throws(() => rates(["used"], ["used", "HERON" as "used"]), (e: Error) => e instanceof TypeError && !e.message.includes("HERON"));
    assert.throws(() => rates(["used"], places<"used">(2)), TypeError);
    assert.throws(() => rates(["used", "used"], []), /named twice/);
  });
});

describe("given a share as text", () => {
  it("then the counts come first and the percentage is rounded", () => {
    assert.equal(shareText({ count: 2, of: 3 }), "2 of 3 (67%)");
    assert.equal(shareText({ count: 0, of: 3 }), "0 of 3 (0%)");
    assert.equal(shareText({ count: 3, of: 3 }), "3 of 3 (100%)");
  });

  it("then a rare failure never reads as 0% and a near miss never reads as 100%", () => {
    assert.equal(shareText({ count: 1, of: 1000 }), "1 of 1000 (under 1%)");
    assert.equal(shareText({ count: 999, of: 1000 }), "999 of 1000 (over 99%)");
  });

  it("then no runs is no share at all", () => assert.equal(shareText({ count: 0, of: 0 }), "none run"));
});
