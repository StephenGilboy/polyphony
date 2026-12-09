// A reader that fails for a reason outside our pages (it would not start, or
// would not reach the web content) is tried once more, then reported as an
// outside cause, never as a page finding (ACC-0003, acceptance 7).

import type { OutsideCause } from "../results.ts";

/** A reader failure outside our pages, after its one retry. */
export class ReaderOutside extends Error {
  override readonly cause: OutsideCause;

  constructor(cause: OutsideCause, message: string) {
    super(`${cause}: ${message}`);
    this.name = "ReaderOutside";
    this.cause = cause;
  }
}

export interface RetryOptions {
  /** Wait between the two tries. */
  readonly waitMs: number;
  /** Where the first failure is noted (a test annotation, a log line). */
  readonly note: (message: string) => void;
  /** Run between the tries: quit the reader, close the browser. */
  readonly recover: () => Promise<void>;
}

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** Runs `fn`; if it throws, recovers, waits and runs it once more; a second failure is ReaderOutside. */
export async function withOneRetry<T>(cause: OutsideCause, fn: () => Promise<T>, opts: RetryOptions): Promise<T> {
  try {
    return await fn();
  } catch (first) {
    opts.note(`${cause}, first try: ${message(first)}`);
    await opts.recover().catch((e: unknown) => opts.note(`recovery after ${cause}: ${message(e)}`));
    if (opts.waitMs > 0) await new Promise((r) => setTimeout(r, opts.waitMs));
    try {
      return await fn();
    } catch (second) {
      throw new ReaderOutside(cause, `failed twice; last: ${message(second)}`);
    }
  }
}
