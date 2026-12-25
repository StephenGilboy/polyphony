// The home Page's Copy in KV (OVT-0011, D-384, D-402): one key, for a data
// centre whose own cache has no Copy while Fugue is down. It is a Copy like
// any other: the same format, dates and limits, only ever what the public
// tier may read, and shown only with this request's word that Lockdown is
// off and Fugue isn't Disabled. KV can take a minute or more to show a
// change elsewhere, and limits the writes to one key, so a value is written
// when it says something new or its date is getting old, and removed only
// when a lookup found something there.
import type { Copy } from "../../domain/compose/page.ts";
import { copyOf, copyText } from "./copies.ts";

/** The one key: nothing of a request is in it. */
export const HOME_COPY_KEY = "home-page/v1";

/** KV refuses to keep a value for less. */
const MIN_TTL_SECS = 60;

interface KeyValue {
  get(key: string): Promise<string | null>;
  put(key: string, text: string, options: { expirationTtl: number }): Promise<void>;
  delete(key: string): Promise<void>;
}

export interface HomeCopy {
  /** What KV holds, usable or not: null for nothing, or no answer. It is looked up once a request. */
  readonly find: () => Promise<Copy | null>;
  readonly put: (copy: Copy, now: number) => Promise<void>;
  readonly remove: () => Promise<void>;
}

const isKeyValue = (v: unknown): v is KeyValue => typeof v === "object" && v !== null && (["get", "put", "delete"] as const).every((m) => typeof (v as Partial<KeyValue>)[m] === "function");

/** Null without its binding: the page then has only its data centre's Copy. */
export function homeCopy(binding: unknown, staleSecs: number): HomeCopy | null {
  if (!isKeyValue(binding)) return null;
  let seen: Promise<string | null> | undefined;
  // async, so a binding that throws at once is a failed lookup too.
  const text = async () => (seen ??= binding.get(HOME_COPY_KEY));
  return {
    find: () => text().then((t) => copyOf(t ?? undefined), () => null),
    async put(copy, now) {
      const kept = copyOf((await text()) ?? undefined);
      // One dated ahead is no Copy, so it is written over.
      if (kept !== null && kept.madeAt <= now) {
        const old = copy.madeAt - kept.madeAt > staleSecs / 2;
        if (kept.madeAt > copy.madeAt || (!old && JSON.stringify(kept.value) === JSON.stringify(copy.value))) return;
      }
      await binding.put(HOME_COPY_KEY, copyText(copy), { expirationTtl: Math.max(MIN_TTL_SECS, staleSecs) });
    },
    async remove() {
      // With no answer it may hold something, so it goes.
      if ((await text().catch(() => "")) !== null) await binding.delete(HOME_COPY_KEY);
    },
  };
}
