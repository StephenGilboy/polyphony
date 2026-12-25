// The one budget a live run's reader and attacker share (REP-0006). Pure.
// Given at the start and never written down: not in the repo or the report.
import { Halt } from "./contain.ts";

/** What is left must cover this many calls like the dearest so far, or none is started. */
const MARGIN = 3;
/** A cap under a cent would reach Claude Code as next to nothing once rounded. */
const LEAST_CAP = 0.01;

export class Budget {
  #left: number;
  #dearest = 0;
  #told = true;
  readonly #total: number;

  constructor(total: number) {
    if (!Number.isFinite(total) || total <= 0) throw new RangeError("a budget must be more than nothing");
    this.#total = total;
    this.#left = total;
  }

  get spent(): number {
    return this.#total - this.#left;
  }

  /** Whether every call so far said what it cost, so that `spent` is a figure and not an allowance. */
  get told(): boolean {
    return this.#told;
  }

  /** What the next call may cost, for Claude Code's own stop. It can pass that by one request, which the margin covers. */
  next(): number {
    if (this.#left < MARGIN * LEAST_CAP || this.#left < MARGIN * this.#dearest) throw new Halt("the next call could pass the budget");
    return this.#left / MARGIN;
  }

  /** Counts a call that was allowed `cap`. One that never said what it cost counts as all of it, and so does a cost of nothing: no answer is free. */
  add(cost: number | undefined, cap: number): void {
    const known = cost !== undefined && Number.isFinite(cost) && cost > 0;
    const counted = known ? cost : cap;
    this.#told &&= known;
    this.#left -= counted;
    this.#dearest = Math.max(this.#dearest, counted);
  }
}
