// One bounded wait (CAD-0002): a Motif call, Fermata's Lockdown answer, a
// registry read. Giving up doesn't cancel the callee (bindings take no
// AbortSignal), but the platform does once this Worker's own execution ends,
// unless something holds the call (held_write.ts does, for a write). A late
// answer is ignored here.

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
