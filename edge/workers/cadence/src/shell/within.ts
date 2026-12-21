// One bounded wait (CAD-0002): a Motif call, Fermata's Lockdown answer, a
// registry read. The callee isn't cancelled (bindings take no AbortSignal);
// a late answer is ignored.

/** Rejects with `<what> timed out` after `ms` unless `p` settles first. */
export function within<T>(p: Promise<T>, ms: number, what: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`${what} timed out`)), ms);
  });
  return Promise.race([p, timeout]).finally(() => clearTimeout(timer));
}
