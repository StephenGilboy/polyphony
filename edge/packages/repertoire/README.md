# @polyphony/repertoire

The Library's rules for the Repertoire Worker (REP-0002). Every rule is `repertoire-core`'s Rust, compiled to WASM (`crates/repertoire-wasm`, D-24, D-30); this package checks what it copies in, calls, and hands back frozen values. The Worker reads rows, calls these and writes rows. It never builds a value a rule depends on: no Lesson, Proposal or Sketch text, no hash, no security flag, no decision about who may see a Lesson.

Import it by name, in the Worker only:

```ts
import { lessons, lookup, propose, publish } from "@polyphony/repertoire";
```

Its `exports` has the `workerd` and `worker` conditions, and a `node` one (REP-0007) that loads the same WASM from disk for the deploy's scripts (judging the Owner's Library config) and staging's seed; there is no default. The raw bindings (`wasm/`, built by the gate's `edge-wasm` step and git-ignored) are never imported by path: the edge lint refuses it.

Every function returns `Result<T>`: `{ ok: true, value }` or `{ ok: false, error }`, where `error` is the binding's `BindingError` (generated from its JSON Schema), `MalformedInput` (a wrong JS type or a lone surrogate) or `Internal` (the module trapped; it was reset and the next call works). The core's own problem type is `RepertoireError`, inside a `Refused` error. Nothing throws and nothing logs.

## Call order, per Tool

The Tools are REP-0003, REP-0004 and REP-0005's; their stories own the rows and the MCP shapes. This is the order each calls this package in.

**Every call.** Read the config, the environment and the clock once per request. `checkConfig(config, environment)` checks the Owner's config (a synthetic one is refused in production); `themes(config, used, environment)` answers `repertoire.themes`: `used` is the Themes on the published Lessons `searchScope(caller)` lets the caller see, counted in SQL, most used first; the config's follow (D-401).

**Reading** (`repertoire.search`, `repertoire.read`, REP-0003):
1. Build the `CallerWire`: `subject` from verified claims (a SubjectId or `chat`), `owner` from the Worker's own `OWNER_SUBJECT_ID` deploy variable (never a caller's value), `groups: []` until REP-0011. Never build a Viewer in TypeScript: Rust works it out. `InvalidOwner` (an unset, unfilled or malformed Owner value) answers `unavailable`.
2. For `search`: `searchWords(words)` gives two MATCH strings, each to bind as one parameter: `match` (every word), and `close` (the closest Lessons, or null), run only when `match` finds nothing, in the same table with the same filters; `searchScope(caller)` names the full-text table (`public` or `all`, one of two constants in the Worker) and the Audiences to filter by in SQL before `LIMIT` (`"all"` means no filter). For `read`: the asked id.
3. Load the stored Records for those ids **and** the Lessons linked to or from them (Audience-filtered as `searchScope` says), each once.
4. `framedLessons(config, caller, ids, records, today, environment)` for a list, `framedLookup(config, caller, id, records, today, environment)` for one. A hidden Lesson is left out of the list and is `not_found` from `framedLookup`, exactly as a missing one: answer it the same way, and never say why.
5. Give a model the answer's `text` (the Library framing, then the content licence line), not your own rendering of `found`.

**Storing a Record** (REP-0003's `storeRecord`, REP-0007's seed): `indexRow(record, environment)` says what goes in each table: the Audience word, state, indexed text (none for a tombstone), Supersede ids, Theme words and whether the text also goes in the public full-text table. Compare no Audience strings yourself.

`lessons` and `lookup` (with a `ViewerWire`) stay for other callers; the Worker's reading path uses only the framed calls.

**The Reading room** (`repertoire.sketch_add`, `repertoire.sketches`, REP-0004):
1. `addSketch(config, draft, context)` with the agent's draft unchanged. Store `stored` **exactly as answered** under its `id`.
2. `sketches(stored, environment)` with the stored Sketches as kept; give a model `text` (the framing first, each Sketch naming its client).
3. On each read and on the purge, `sketchExpired(lastRead, today)` decides whether a Sketch has gone (D-348); delete it when it answers `true`.

**Proposing** (`repertoire.propose`, `repertoire.my_proposals`, REP-0004; `repertoire.import`, REP-0005):
1. `propose(config, proposal, records, used, context)` with the agent's Proposal unchanged, the stored Records of the Lessons it links to and `used`, the Themes, Source labels and Evidence sites on published Lessons the caller may see. A label that is one of them or the config's, spelled another way, is `UseKnownLabel` with the known spelling (D-450). A link to a site that is neither in `used` nor in the config is taken when its name has the shape of a new one, else refused as `site_shape` (D-451). Store `stored` exactly as answered under `reference`, with `security_change` as a column for filtering only. `context.made_by` is `import` or `propose`, by the Tool that was called and never by anything the caller sent; keep it, `title_key` and `learned_key` beside `stored`. For `propose`, `private_term` is `true` when a private term is all that is wrong: store nothing then, and say so only after every other check has passed (D-465).
2. `myProposal(config, stored, used, environment)` for each row in the agents' own list: its reference, its day and its Source label when `used` or the config has it, else `new`; `deleted` for a row whose text is gone. Never a title or text, since the list crosses projects (D-420).
3. `closeToAgents(proposals, agents, environment)` for an import: the agents' Proposals that each of `proposals` is close to, to name in the answer. `agents` is the newest 200 at most that still have their text, as `[reference, title, what_we_learned, applies_when]`. An import with the same `title_key` or `learned_key` as an agent's is refused by the Worker; an empty key matches nothing.

**Curation** (`repertoire.proposals`, `repertoire.proposal`, `repertoire.approve`, `repertoire.decline`, `repertoire.audience_set`, `repertoire.withdraw`, REP-0005):
1. `duplicateWords(stored, environment)` gives the MATCH string for the Lessons closest to a Proposal: run it against the whole full-text table (the Owner sees every Audience), `LIMIT 3`, ordered by rank then id.
2. `proposalSummary(config, stored, records, duplicates, used, beside, environment)` per row of the Owner's list, with the stored Records of the Lessons step 1 found, in that order, as `duplicates`. It answers those that share enough of the Proposal's words as `likely_duplicates` and the rest as `closest_lessons`. It has no title, text or review note, by design (Proposal lists show no agent text). `source_label` is there only when the label is known today; a new one is `new_source_label`, which gives the known labels close to it and the Proposals it is new on too, never its words (D-450). `new_sites` gives the place of each Evidence link to a new site and the known sites close to it, never its name (D-451). `themes` holds only the known Themes; `new_themes` gives the place of each other one, the known ones close to it and up to three Proposals of `beside` it is new on too. `used` is what `inUse` reads: the `{ themes, labels, sites }` on published Lessons, most used first, `sites` being the hosts their Evidence links go to (D-451); `beside` is the rest of the import batch or list page, each a reference, its Themes and its Source label.
3. `framedProposal(config, stored, records, used, environment)` for one Proposal given to a model: give it `text`, which marks each new Theme, Source label and Evidence site by `used`. `proposalView(stored, environment)` is the Proposal in full for the Owner's app-only view (REP-0013); never put it in a model's context.
4. `approvalForm(config, proposals, records, used, inPublic, origin, environment)` for one stored Proposal (`inPublic` is `used` for public Lessons alone; `origin` is `{ made_by, agents }`, from the row and as in step 3 above; an agent's is refused with `handed_in_by_agent`): send `message` and `requested_schema` as the form unchanged, and keep its item's `reference` and `stored_sha256` with the request. At the retry, publish only a Proposal whose stored bytes still have that SHA-256, through steps 7 and 8.
5. `decline(stored, reason, environment)` checks the Owner's reason word. For `not_shareable` it gives `emptied`: store it in place of `stored`, so that no text is left.
6. `audienceChange(config, storedRecord, audience, inPublic, environment)`: `narrows` gives the Record to store at once; `widens` gives the form to send, and `rewiden(config, storedRecord, audience, confirmed, inPublic, environment)` writes it after the Owner ticks `widen`: `confirmed` is `{ hash, sites }`, the form's hash and each site whose box was ticked as `{ site, kind }`, just as the form's `sites` gave them. It refuses with `site_unconfirmed` when a site that no public Lesson links to by then has no tick (D-451). At that retry ask `audienceChange` again with `inPublic` read again: when its form has `names_source` and the answered one hadn't, write nothing and show the form again, since a label no public Lesson shows would become public unnamed (D-450).
7. `approval(config, stored, audience, records, labels, environment)` at the retry, per ticked Proposal, gives the exact text under the Audience the Owner chose, its `hash`, `security_change` and `source`: `known`, `confirm` (its own box must be ticked) or `same_as` with the known label it is another spelling of. `labels` is `{ used, public, used_sites, public_sites }`, read again now. Ask it before step 4 too: a `same_as` Proposal can't be published, so make no form for it.
8. `publish(config, stored, audience, confirmed, records, labels, context)` with `confirmed` as `{ hash, security, source, sites }`: the hash from step 7, the Owner's own ticks from the form, and each site whose box was ticked as `{ site, kind }`, just as the form's item gave them (D-451). A tick in a `not_public` box doesn't cover a site that is new by now. Store `stored_record` exactly as answered under `id`. `publish` recomputes the flag over this call's config and Records, so a flag that turned on after step 7 is refused (`security_unconfirmed`), and it judges the Source label against `labels` (`source_unconfirmed`, `use_known_label`) and each site (`site_unconfirmed`): show the form again.
9. `withdraw(storedRecord, reason, today, environment)` gives the tombstone. Store it **in place of** the Lesson's Record, exactly as answered. A tombstone given again is `AlreadyWithdrawn` (checked before `reason` and `today` are read), and the first Withdrawal stands.

## Rules for the Worker

- **The `owner` Viewer comes only from Counterpoint's `Subject::owner()` on verified claims** (plan drift 4). The public chat is always `{ chat: {} }`. A Visitor is `{ visitor: { groups } }` with the Group and person Audience ids their membership rows hold, each once. This is the one trust-bearing value the Worker builds.
- **Keep stored values exactly as answered.** `stored` and `stored_record` are read back by the core's strict readers; any other spelling (re-serialised JSON, trimmed text, a changed key order) is `StoredInvalid`. A stored list is a `string[]` of those values, each Lesson id once.
- **The environment is a word from the Worker's own deploy variable** (`local`, `staging` or `production`, D-349), never a caller's value. It is how production refuses synthetic config, Proposals, Sketches and Lessons.
- **`context.random` is 16 lower-case hex digits from `crypto.getRandomValues`**, fresh per call. Never `Math.random`, a counter or a caller's value: new ids are unguessable only because these are.
- **`context.tool_names` is Cadence's full served Tool list** (`motif.tool`), never a caller's value. An empty list turns off the Tool-name net.
- **Pass `propose` only the Lessons the caller may see.** Its `security_change` tells whether a `contradicts` target is a flagged Lesson, so a hidden Lesson in `records` would tell an agent it exists.
- **Pass the Owner's own ticks to `publish`**, never a constant. The core refuses a flagged Lesson, and one with a new Source label or a new Evidence site, without its own. A box the form didn't have is `false`, and a site it didn't name is not in `sites`.
- **`today` is the server's day**, `YYYY-MM-DD`, read once per request. The core does not check that a Withdrawal is dated on or after its Lesson's published day; only the server's clock keeps that true.
- **An Audience that isn't one** answers `invalid_audience` (a word off its spelling, or over its cap) or `invalid_id` (`group:` or `person:` followed by a bad id). Treat both as "not an Audience".
- **Never log a `sample`.** A `Refused` error's problems carry paths and rules only (unknown keys by position, `#3`), so the answer to an agent about its own input is safe to send back to it and nowhere else.
- Config, Proposal, Sketch and stored text go in as the bytes the Worker was given, never parsed and re-stringified (FU-075).

## Generated types

`src/generated/` comes from `crates/repertoire-core/schema/` and `crates/repertoire-wasm/schema/`. After a schema change: `pnpm run gen`. The gate's `edge-gen` step fails on any difference.

## Tests

`test/parity.test.ts` runs repertoire-wasm's shared fixture (`crates/repertoire-wasm/tests/fixtures/repertoire_parity.json`) in place inside workerd: the same envelope text from the raw build, and the same value or error from this package's function.

The boundary tests, in workerd unless named: `security.test.ts` (every argument checked before it is copied in, seen through the glue's `TextEncoder`; one byte over any cap answers Rust's own value; a 4-byte character crossing a cap; lone surrogates and wrong JS types are `MalformedInput`; errors never echo input; nothing logs), `reset.test.ts` (a trap gives `Internal`, the real reset runs, the next call answers), `acceptance.test.ts` (the public names are a committed list; no WASM memory, module, instance or `__wbg`/`__wbindgen` name is reachable), `isolate.test.ts` (beside Counterpoint's module in one isolate), `measure.test.ts` (1,000 `lessons` and `propose` calls, timings printed) and, in Node, `node/bundle.test.ts` (wrangler's production dry-run bundles of the fixture Workers under `test/fixtures/workers/`: the WASM exports equal `exports.txt`, sizes printed, and a Worker importing the raw bindings fails to build).
