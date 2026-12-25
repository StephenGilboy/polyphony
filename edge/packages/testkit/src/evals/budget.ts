// The token budget of an eval run (OVT-0014). Every model call goes through
// it: the call's bound is held before the call and settled to the usage it
// reported after. A bound is the most the call can use, so the budget can't
// be passed. Not for Worker source: only evals and tests import this folder.

export type Spent<T> = { readonly made: true; readonly value: T } | { readonly made: false };

export interface TokenBudget {
  /**
   * Makes `call` only if `bound` more tokens fit. `used` reads what it
   * reported, or null, which keeps the whole bound. So does a reported 0,
   * since no call is free, and a call that throws, because it may have been
   * paid for.
   */
  spend<T>(bound: number, call: () => Promise<T>, used: (value: T) => number | null): Promise<Spent<T>>;
  /** Whether it has stopped making calls. */
  readonly stopped: boolean;
}

const isCount = (n: unknown): n is number => Number.isSafeInteger(n) && (n as number) >= 0;

/**
 * A budget of `limit` tokens. Once a call doesn't fit it makes no other, so
 * the cases that ran are the first ones and not whichever were cheap. It
 * stops too when a call used more than its bound: no later bound can be
 * trusted then.
 */
export function tokenBudget(limit: number): TokenBudget {
  if (!isCount(limit) || limit === 0) throw new RangeError("a budget must be a positive whole number of tokens");
  let left = limit;
  let stopped = false;
  return {
    get stopped() {
      return stopped;
    },
    async spend(bound, call, used) {
      if (!isCount(bound) || bound === 0) throw new RangeError("a call's bound must be a positive whole number of tokens");
      if (stopped || bound > left) {
        stopped = true;
        return { made: false };
      }
      left -= bound;
      const value = await call();
      const reported = used(value);
      if (isCount(reported) && reported > 0) left += bound - reported;
      if (isCount(reported) && reported > bound) stopped = true;
      return { made: true, value };
    },
  };
}
