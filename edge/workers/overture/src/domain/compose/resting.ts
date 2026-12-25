// Resting (OVT-0010, D-384): which Copy keys this isolate isn't reading
// again yet, and which request is the one trying. Pure but for its own
// table: every time comes in as a value, in milliseconds. A key rests after
// a failed read, and while a request holds it, so a flood of requests while
// a Motif is down makes one refresh per key. The home page and the other
// pages rest apart (D-442): a read may fail because its own count is used
// up, which says nothing about the other's.

/** A request, as the one that may hold a key. */
export type Holder = symbol;

/** `holder` is the request trying the key, until the rest's time passes: one that died can't hold a key for good. */
interface Entry {
  readonly until: number;
  readonly holder: Holder | null;
}

/** A later page's key can hold a slug a visitor chose (FUG-0010), so the table has an end. */
export const MAX_RESTING = 256;

export class RestingKeys {
  /** In the order they were last set, the oldest first. */
  readonly #entries = new Map<string, Entry>();
  readonly #holdMs: number;
  readonly #retryMs: number;

  constructor(times: { readonly refreshDeadlineMs: number; readonly retrySecs: number }) {
    this.#retryMs = times.retrySecs * 1000;
    this.#holdMs = times.refreshDeadlineMs + this.#retryMs;
  }

  rests(key: string, now: number): boolean {
    const e = this.#entries.get(key);
    return e !== undefined && now < e.until;
  }

  /** Whether the key has failed before and its rest is over, so that one request should take it before it reads. */
  due(key: string, now: number): boolean {
    return this.#entries.has(key) && !this.rests(key, now);
  }

  /** Holds the key for `holder` from now, if it doesn't rest or is already theirs, and there is room. */
  take(key: string, holder: Holder, now: number): boolean {
    if (this.rests(key, now) && !this.#holds(key, holder)) return false;
    return this.#set(key, { until: now + this.#holdMs, holder }, now);
  }

  /** Ends a holder's hold after its last read: a failure rests for the retry time, anything else is forgotten. */
  end(key: string, holder: Holder, failed: boolean, now: number): void {
    if (!this.#holds(key, holder)) return;
    if (failed) this.#set(key, { until: now + this.#retryMs, holder: null }, now);
    else this.#entries.delete(key);
  }

  /** Ends a hold that learned nothing: the next request takes the key. */
  giveBack(key: string, holder: Holder, now: number): void {
    if (this.#holds(key, holder)) this.#set(key, { until: now, holder: null }, now);
  }

  /** Rests a key nobody holds after a failed read. One that rests already keeps its time, and with no room it doesn't rest. */
  rest(key: string, now: number): void {
    if (!this.rests(key, now)) this.#set(key, { until: now + this.#retryMs, holder: null }, now);
  }

  #holds(key: string, holder: Holder): boolean {
    return this.#entries.get(key)?.holder === holder;
  }

  #set(key: string, entry: Entry, now: number): boolean {
    if (!this.#entries.has(key) && this.#entries.size >= MAX_RESTING) {
      const free = [...this.#entries].find(([, e]) => e.holder === null || e.until <= now);
      if (free === undefined) return false;
      this.#entries.delete(free[0]);
    }
    this.#entries.delete(key);
    this.#entries.set(key, entry);
    return true;
  }
}

/** An isolate's Resting tables: the home page's, and the one every other page shares. */
export type RestingTables = Readonly<Record<"home" | "path", RestingKeys>>;

export const restingTables = (times: ConstructorParameters<typeof RestingKeys>[0]): RestingTables => ({ home: new RestingKeys(times), path: new RestingKeys(times) });
