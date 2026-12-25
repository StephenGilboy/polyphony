// OVT-0014 PR 3: a call that could pass the token budget isn't made.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { type TokenBudget, tokenBudget } from "../../src/evals/budget.ts";

/** Spends `bound` on a call that reports `used`; says whether the call was made. */
const spend = async (b: TokenBudget, bound: number, used: number | null) => {
  let calls = 0;
  const r = await b.spend(bound, async () => ++calls, () => used);
  assert.equal(calls, r.made ? 1 : 0);
  return r.made;
};

describe("given a token budget", () => {
  it("then a call whose bound just fits is made, and one that could pass it isn't", async () => {
    assert.equal(await spend(tokenBudget(100), 100, 1), true);
    assert.equal(await spend(tokenBudget(100), 101, 1), false);
  });

  it("then a call is settled to what it reported, so the rest can be used", async () => {
    const b = tokenBudget(100);
    assert.equal(await spend(b, 90, 10), true);
    assert.equal(await spend(b, 90, 10), true);
    assert.equal(await spend(b, 81, 10), false);
  });

  for (const unsound of [null, 0, -1, 1.5, Number.NaN]) {
    it(`then a call that reported ${unsound} keeps its whole bound`, async () => {
      const b = tokenBudget(100);
      assert.equal(await spend(b, 60, unsound), true);
      assert.equal(await spend(b, 41, 0), false);
    });
  }

  it("then a call that throws keeps its whole bound, because it may have been paid for", async () => {
    const b = tokenBudget(100);
    await assert.rejects(b.spend(60, () => Promise.reject(new Error("lost")), () => 0));
    assert.equal(await spend(b, 41, 0), false);
  });

  it("then two calls at once can't both use the same room", async () => {
    const b = tokenBudget(100);
    assert.deepEqual(await Promise.all([spend(b, 60, 1), spend(b, 60, 1)]), [true, false]);
  });

  it("then after a call that didn't fit it makes no other, however small", async () => {
    const b = tokenBudget(100);
    assert.equal(b.stopped, false);
    assert.equal(await spend(b, 101, 1), false);
    assert.equal(b.stopped, true);
    assert.equal(await spend(b, 1, 1), false);
  });

  it("then a call that used more than its bound ends the run: no bound can be trusted after it", async () => {
    const b = tokenBudget(1000);
    assert.equal(await spend(b, 10, 11), true);
    assert.equal(b.stopped, true);
    assert.equal(await spend(b, 1, 1), false);
  });

  it("then a limit or a bound that isn't a positive whole number is refused", async () => {
    for (const n of [0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY]) {
      assert.throws(() => tokenBudget(n), RangeError);
      await assert.rejects(spend(tokenBudget(100), n, 1), RangeError);
    }
  });
});
