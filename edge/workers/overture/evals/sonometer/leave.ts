// What the comparison (OVT-0019) makes on disk goes away with it, also when it is
// interrupted: a `finally` doesn't run after a signal.
const SIGNALS = { SIGINT: 130, SIGTERM: 143, SIGHUP: 129 } as const;
const left = new Set<() => void>();
let listens = false;

/** Runs `remove` when it is called, or when a signal ends the process before that. */
export function goesWithUs(remove: () => void): () => void {
  if (!listens) {
    listens = true;
    for (const [signal, code] of Object.entries(SIGNALS)) {
      process.once(signal, () => {
        for (const it of left) it();
        process.exit(code);
      });
    }
  }
  left.add(remove);
  return () => {
    left.delete(remove);
    remove();
  };
}
