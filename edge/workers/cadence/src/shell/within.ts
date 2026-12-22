// One bounded wait (CAD-0002): a Motif call, Fermata's Lockdown answer, a
// registry read. The callee isn't cancelled (bindings take no AbortSignal);
// a late answer is ignored.

/** What `within` rejects with when its time is up. Its class says so, never its message, which a callee's own error could copy. */
export class TimedOut extends Error {
  constructor(what: string) {
    super(`${what} timed out`);
  }
}

/** Rejects with `<what> timed out` after `ms` unless `p` settles first. */
export function within<T>(p: Promise<T>, ms: number, what: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new TimedOut(what)), ms);
  });
  return Promise.race([p, timeout]).finally(() => clearTimeout(timer));
}
