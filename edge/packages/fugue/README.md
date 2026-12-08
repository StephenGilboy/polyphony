# @polyphony/fugue

Fugue's Publishing rules for Workers and for the publish command
(FUG-0002). Every decision is made by `fugue-core`'s own Rust, compiled to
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
  cursorKeys)` and `acceptVerifiedPostIndex(verifiedText, environment)`.
  Each gives a handle. Make a new index handle when a new index is signed.
- **The two secrets** come from two Worker secrets: the duplicate-key
  secret, and the Feed cursor keys (`{ current: { kid, secret }, accepted:
  [...] }`). Each secret is 32 bytes in unpadded base64url. A set that uses
  the same bytes twice is refused (`SameKeyBytes`), so one secret can't
  serve both. Neither can be read back from the handle.
- **`acceptVerifiedPostIndex` takes only text the shell has already
  verified against the signing key** (D-112). Until FU-355 moves the
  signature envelope into this package, that check is FUG-0003's and
  FUG-0004's; this entry trusts its caller for it.
- Calls marked P in the plan (`acceptPost`, `publicPost`, `acceptResponse`,
  `voteChange`, `pollTallies`, `textMarkdown`) take the index handle, the
  slug and the Post's stored text, and re-accept the Post in Rust each time.
  A version the index doesn't list is refused.

### `latest`: two phases, one query handle

1. `latestQuery(cursor, now, environment, keys, config)` gives `range`,
   `limit`, `restarted` and a single-use `query` handle. Fetch at most
   `limit + 1` entries in `range`, newest first.
2. `latestPage(query, fetched, index)` gives the page and the next cursor.
   It takes no cursor or `now` of its own: the handle holds phase one's.

Make and spend the handle within one request. A handle used twice, forged
or missing gives `MalformedInput`.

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
  a pair given twice, or any pair without an index is refused. Rust appends
  the listed Posts not in `logged`.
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
or picked. Request text goes in unchanged, never parsed and re-stringified.

Handles are frozen plain objects whose state sits in module-private
`WeakMap`s: a copy, spread, `Object.create` or `Proxy` of one is refused.
Values come back deep-frozen. The raw bindings (`wasm/`, built by the
gate's `edge-wasm` step) are not exported, and `edge-lint` refuses a
relative import of them from any `src/`. Test fixtures live in
`test/fixtures/`, for tests only; the bundle test checks that a Worker's
production bundle holds none.
