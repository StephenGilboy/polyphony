// Copies (OVT-0010, D-384): the last good answer of each Panel, in this data
// centre's Cache API, in a named cache of the environment's own. An entry's
// address is this deploy's origin and the Panel's `copyKey`, never anything
// of the request, and only this file reads or writes that cache: a visitor
// asking for the same address gets a 404 from the router. Nothing here
// throws except a store or a remove that failed, so its caller can log it.
import type { Copy } from "../../domain/compose/page.ts";

/** The entry's format: it moves when `{made_at, value}` does. */
const FORMAT = "v1";

export interface CopyStore {
  /** The entries found for `keys` within `waitMs`; one that is missing, late or unreadable is left out. */
  find(keys: Iterable<string>, waitMs: number): Promise<Map<string, Copy>>;
  put(key: string, copy: Copy): Promise<void>;
  remove(key: string): Promise<void>;
}

export function copyStore(environment: string, origin: string, staleSecs: number): CopyStore {
  const open = () => caches.open(`overture-copies-${FORMAT}-${environment}`);
  const address = (key: string) => `${origin}/copies/${FORMAT}/${encodeURIComponent(key)}`;
  return {
    async find(keys, waitMs) {
      const found = new Map<string, Copy>();
      let timer: ReturnType<typeof setTimeout> | undefined;
      const late = new Promise<void>((resolve) => {
        timer = setTimeout(resolve, waitMs);
      });
      const all = (async () => {
        const cache = await open();
        await Promise.all(
          [...keys].map(async (key) => {
            const copy = copyOf(await cache.match(address(key)).then((r) => r?.text()).catch(() => undefined));
            if (copy !== null) found.set(key, copy);
          }),
        );
      })().catch(() => undefined);
      await Promise.race([all, late]);
      clearTimeout(timer);
      // Its own map, so an entry that arrives late can't join a page already being built.
      return new Map(found);
    },
    async put(key, copy) {
      await (await open()).put(address(key), new Response(copyText(copy), { headers: { "content-type": "application/json", "cache-control": `public, max-age=${staleSecs}` } }));
    },
    async remove(key) {
      await (await open()).delete(address(key));
    },
  };
}

/** A Copy as it is kept. */
export const copyText = ({ madeAt, value }: Copy): string => JSON.stringify({ made_at: madeAt, value });

/** A kept Copy read back: null if it is none. */
export function copyOf(text: string | undefined): Copy | null {
  if (text === undefined) return null;
  try {
    const e = JSON.parse(text) as { made_at?: unknown; value?: unknown } | null;
    return typeof e?.made_at === "number" && Number.isSafeInteger(e.made_at) && e.made_at >= 0 && "value" in e ? { madeAt: e.made_at, value: e.value } : null;
  } catch {
    return null;
  }
}
