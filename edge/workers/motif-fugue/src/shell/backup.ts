// What Fugue copies (OPS-0005, D-396): its D1 and R2 hold the only copy of
// what it publishes (D-376). D1 goes first, so the floor it holds is never
// above the index copied after it.
import { BackupError, type Declaration, type Pointer, fromBase64Url } from "@polyphony/backup";
import { INDEX_KEY, PAGE_INDEX_KEY, pageKey, postKey } from "../domain/storage-keys.ts";

/** A signed index names every version it serves; each must be in the same copy. Nothing here trusts it: a restore verifies it as every read does. */
function names(key: string, list: "posts" | "pages", floor: string, history: string, keyOf: (version: string) => string): Pointer {
  const read = <T>(text: string, of: (payload: { generation: unknown } & Record<string, { slug: string; version: string }[]>) => T): T => {
    try {
      return of(JSON.parse(new TextDecoder().decode(fromBase64Url(text.split(".")[2] ?? ""))));
    } catch {
      // The parser's own error would quote the stored text.
      throw new BackupError("a signed index can't be read");
    }
  };
  const says = (text: string) => read(text, (p) => {
    if (!Number.isSafeInteger(p.generation)) throw new Error("no generation");
    return { generation: p.generation as number, items: (p[list] as { slug: string; version: string }[]).map(({ slug, version }) => ({ slug, version })) };
  });
  return { key, floor: { store: "d1", table: floor, read: says, history }, targets: (text) => read(text, (p) => (p[list] as { version: string }[]).map((e) => keyOf(e.version))) };
}

const READERS = "readers' rows wait until Fugue can forget (FUG-0009)";
const SHORT = "short-lived: a sending limit's record";

export const backup: Declaration = {
  component: "motif-fugue",
  stores: [
    {
      store: "d1",
      kind: "d1",
      binding: "DB",
      tables: [
        "notes", "feed_log", "index_state", "search", "search_posts", "search_notes", "search_state",
        "post_drafts", "post_history", "page_drafts", "page_history", "page_index_state", "draft_codes",
      ],
      seeded: ["index_state", "page_index_state", "search_state"],
      leftOut: { responses: READERS, reactions: READERS, votes: READERS, muted_senders: READERS, sends: SHORT, drop_counts: SHORT, duplicate_keys: SHORT, confirmations: "short-lived: a question the Owner has minutes to answer", draft_links: "short-lived: a link works for a day, and a new one is one call away" },
    },
    {
      store: "posts",
      kind: "r2",
      binding: "POSTS",
      prefixes: ["index/", "pages/", "posts/"],
      pointers: [names(INDEX_KEY, "posts", "index_state", "post_history", postKey), names(PAGE_INDEX_KEY, "pages", "page_index_state", "page_history", pageKey)],
      leftOut: {},
    },
  ],
  secrets: ["FUGUE_INDEX_SIGNING_KEY"],
  secretsLeftOut: {
    BACKUP_SIGNING_KEY: "derived from the Owner's recovery key by the deploy (D-397)",
    CADENCE_VERIFYING_KEYS: "public, and made by the deploy",
    FUGUE_INDEX_VERIFYING_KEYS: "public, worked out from FUGUE_INDEX_SIGNING_KEY",
    FUGUE_DUPLICATE_KEY_SECRET: "protects only short-lived keys",
    FUGUE_CURSOR_KEYS: "protects only a reader's place in the Feed",
  },
};
