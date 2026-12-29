# @polyphony/fugue

Fugue's Publishing rules for Workers and for the publish command
(FUG-0002, FUG-0003). Every decision is made by `fugue-core`'s own Rust, compiled to
WASM (`crates/fugue-wasm`); this package only checks what it copies in,
calls, and wraps what comes back (D-24, D-30, D-110). Wire types in
`src/generated/` come from `fugue-core`'s and `fugue-wasm`'s JSON Schemas:
never edit them, run `pnpm run gen`.

## Loading it

`package.json`'s `exports` has one entry, `.`, with three conditions in
this order and no `default`:

- `workerd` and `worker` (`src/worker.ts`): wrangler and the Workers pool
  import the `.wasm` file as a compiled module.
- `node` (`src/node.ts`): compiles the same file from disk with `node:fs`,
  for the publish command (FUG-0004). Run it on the pinned Node
  (`.node-version`), on the main thread or in `node:worker_threads`. A Node
  Web Worker (which matches `worker`) is not supported.

There is no `default`, because wrangler always matches one and would pull
the Node entry and `node:fs` into a Worker. A bundler with none of these
conditions fails to resolve the package instead. `src/` runs under Node's
type stripping, so it uses erasable syntax only. Import the package through
its `workspace:*` link and never pass `--preserve-symlinks`: Node refuses to
strip types under `node_modules`. A consumer's `tsconfig.json` sets
`"customConditions": ["workerd"]` (or `["node"]`) so TypeScript resolves the
same entry, as this package's own does.

## Call order

- **`now`** is a parameter, in Unix seconds. Read it once per request and
  pass that value to every call for the request.
- **Once per isolate:** `loadConfig(text)`, `createKeys(duplicateKeySecret,
  cursorKeys)` and `await createIndexVerifyingKeys(keys)`. Each gives a
  handle.
- **The two secrets** come from two Worker secrets: the duplicate-key
  secret, and the Feed cursor keys (`{ current: { kid, secret }, accepted:
  [...] }`). Each secret is 32 bytes in unpadded base64url. A set that uses
  the same bytes twice is refused (`SameKeyBytes`), so one secret can't
  serve both. Neither can be read back from the handle.

### The signed Post index

- `createIndexVerifyingKeys([{ kid, publicKey }])` takes each Ed25519
  public key as 32 bytes. The core judges the set first (an empty set, a
  repeated kid or key, a weak, small-order or non-canonical key are
  refused, and then nothing is imported); each accepted key is then
  imported into Web Crypto from the same bytes, verify only. The handle
  shows only `kids()`.
- `await verifyPostIndex(signedText, indexKeys, environment, floor)` gives
  the index handle. Rust splits `fugue-post-index-v1.<kid>.<payload>.<sig>`
  in its strict form, Web Crypto checks the signature with the key the kid
  names (D-25), and only then Rust accepts the payload: a known kid, the
  index for `environment`, and a generation at least `floor`. `floor` is
  the highest generation accepted anywhere, 0 for none yet. A refusal is
  the core's: `malformed_envelope`, `unknown_key`, `bad_signature`,
  `wrong_environment`, `index_went_back`.
- `indexAtLeast(index, floor)` is the same floor rule for a handle this
  isolate already holds. Run it on every call that serves a cached index:
  on `index_went_back`, drop the handle and verify the stored index again.
- There is no way to make an index handle from unsigned text (FU-355).
- Calls marked P in the plan (`acceptPost`, `publicPost`, `acceptResponse`,
  `voteChange`, `pollTallies`, `textMarkdown`) take the index handle, the
  slug and the Post's stored text, and re-accept the Post in Rust each time.
  A version the index doesn't list is refused.

### `latest`: two phases, one query handle

1. `latestQuery(cursor, now, environment, keys, config)` gives `range`,
   `limit`, `restarted` and a single-use `query` handle. Fetch at most
   `limit + 1` entries in `range`, newest first.
2. `latestPage(query, fetched, index, posts, notes)` gives the page and
   the next cursor. `posts` holds `{ slug, text }`, the stored text of
   each Post the fetched entries name; `notes` holds the `notes` rows of
   the Notes they name, `{ id, body, body_sha256, published }`. Each Post
   is re-accepted against the index: a version it doesn't list is refused,
   and a listed Post left out fails the page (`missing_version`). A Note
   row whose body doesn't hash to its `body_sha256`, that the core refuses
   or that isn't published is passed over, never served. It takes no
   cursor or `now` of its own: the handle holds phase one's.

Make and spend the handle within one request. A handle used twice, forged
or missing gives `MalformedInput`.

### Search

- `searchWords(words)` gives the FTS5 MATCH string, one parameter: every
  word quoted, `"` doubled. Empty, over-long, control characters and too
  many words are refused. Nothing here builds SQL.
- `searchBatch(config)` is how many rows one sync window reads and adds,
  and how many hits a page shows (the config's page size).
- `searchSync(index, after, stored, config)`: `stored` is the indexed
  Posts' `{ slug, version }` rows after `after`, in slug order, `LIMIT`
  the batch. It gives `remove`, `add` (at most a batch) and `next_after`
  (where the next window starts; `null` starts again).
  `postSearchText(index, slug, text)` is each added Post's text.
- `noteSearchSync(after, notes, indexed, config)` is the same for Notes:
  `notes` is the `notes` rows' `{ id, body_sha256, published }` and
  `indexed` the indexed Notes' `{ id, body_sha256 }`, each after `after`
  in id order, `LIMIT` the batch. `noteSearchRow(body, bodySha256,
  config)` is each added Note's text, refused if the body doesn't hash to
  its stored hash or the core refuses it.
- `searchPage(hits, index, posts, notes, config)` takes the matched rows
  `{ kind, key, version }` in rank order and keeps a Post hit only if the
  index lists it at that version and its text is in `posts`, and a Note
  hit only if its row is published, hashes to its stored hash (the one it
  was indexed at) and passes the core's checks. Without an index, pass
  `undefined` and no Posts: only Notes can come back.

### Moderation: one gate per Response

1. `moderationGate(facts, senderKey, config)`, with the Response's
   `sender_key` from `acceptResponse` and the shell's counts, gives
   `run_models` and a single-use `gate` handle holding the facts it saw.
2. Run the models only if `run_models` is true.
3. `moderate(gate, senderKey, safety?, sorter?)` is the one call that gives
   a Disposition. It decides on the gate's facts, never new ones, and a
   gate made for another `sender_key` gives `GateMismatch`. A model output
   over its cap is passed as missing, which the core Holds.

Make and spend each gate within one request, for one Response.

### `feedAppend`: what to append, in what order

- `logged` is the `(slug, feed_revision)` pairs the feed log already holds
  for **this index's own Posts at their listed `feed_revision`**: one
  storage read keyed on the index's pairs (`index.index.posts`). A pair the
  index doesn't list, a pair for an older `feed_revision` of a listed slug,
  a pair given twice, or any pair without an index is refused. Pass the pairs
  of Posts that are off (`discoverable: false`) too: they are known, and
  leaving them out isn't the shell's job. Rust appends the discoverable
  Posts not in `logged`.
- One call takes at most `limits().items.feed_append.notes` Notes and as
  many featured Responses (`WIRE_APPEND_ITEMS`, a binding ceiling). With
  more pending, send them in batches in feed-time order, oldest first. Pass
  as each batch's `tail` the last entry the previous batch appended, and
  pass the index (so its Posts) **only with the last batch**; earlier
  batches use `feedAppend(undefined, [], notes, featured, tail, now)`. Seq
  and feed time then never go back.

## Errors and values

Every call returns `{ ok: true, value }` or `{ ok: false, error }`, and
nothing here throws or logs. `error.type` is one of `Refused` (the core's
problems), `WireShape` (a wire input's path, never its content),
`TooLarge` (a wire input or array over its cap, path only),
`QueryMismatch`, `GateMismatch`, `SameKeyBytes`, `MalformedInput` (not a
string, a lone surrogate, a wrong or spent handle) and `Internal` (a WASM
failure: the module is reset, handles are rebuilt and the next call
answers).

Every string is checked before it is copied into WASM, against the cap
`limits()` lists by entry and argument; an array is checked by length
before it is stringified. Over a cap, the answer is the core's own error,
or a path-only `TooLarge`. Over the featured-row ceiling, `publicPost` and
`featuredList` refuse with `TooLarge` and return nothing: no row is dropped
or picked. `limits().items.public_post` also lists `answers.reactions` and
`answers.polls`: the most grouped Reaction and Poll counts the core can
take. A shell reads one row more than each and, if it gets it, shows no
Post, so a tally is never cut short.
Request text goes in unchanged, never parsed and re-stringified.

Handles are frozen plain objects whose state sits in module-private
`WeakMap`s: a copy, spread, `Object.create` or `Proxy` of one is refused.
Values come back deep-frozen. The raw bindings (`wasm/`, built by the
gate's `edge-wasm` step) are not exported, and `edge-lint` refuses a
relative import of them from any `src/`. Test fixtures live in
`test/fixtures/`, for tests only; the bundle test checks that a Worker's
production bundle holds none.
