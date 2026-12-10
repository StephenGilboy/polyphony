# PR notes: INFRA-0007 Staging's mail capture store (PR 2 of 5: the store)

## What was built
PR 2 of the five-PR chain under the approved plan: the store and the email() handler. The Worker stays in `held.json`, and the capture address arrives as a placeholder with PR 4, so nothing deploys or receives mail yet.
- **Domain** (`edge/workers/mail-capture/src/domain/`, pure):
  - `acceptEnvelope` runs before a byte is read. The recipient must equal the capture address exactly: the local part as is, so `capture+x@` and `Capture@` are refused, and the domain case-insensitively. `rawSize` must be within `MAX_MAIL_BYTES`.
  - `acceptMail` adds the header checks. The topmost `Authentication-Results` must have authserv-id exactly `mx.cloudflare.net` and exactly one `dmarc` result whose token is `pass`. Comments are dropped first, quoted strings refuse, and there is no DKIM-only branch. There must be exactly one `From` field holding exactly one plain address whose domain is staging's host (case aside; subdomains and look-alikes are refused).
  - `headerFields` reads the header block in order, unfolded, and refuses a malformed block or one with hundreds of fields.
  - `linksIn` keeps only `https://<staging host>/...` links from the plain-text part: default port, no userinfo, distinct, each at most `MAX_LINK_CHARS`, at most `MAX_LINKS`.
  - `captureConfig` reads `MAIL_CAPTURE_ADDRESS`. It refuses an unset or non-plain address by naming the variable, never echoing the value.
  - `limits.ts` holds the fixture's bounds (size, links, stored messages, retention).
- **Store** (`src/shell/store.ts`): `CaptureStore`, one SQLite-backed Durable Object with one fixed instance and a `captured(id, received_at, links)` table.
  - `put` sweeps expired rows, refuses `full` at `MAX_STORED`, inserts, and arms the alarm for the oldest row's expiry.
  - `take(since, now)` selects and deletes in one `transactionSync` (read once) and never returns an expired row.
  - `alarm` deletes everything past retention and re-arms, or clears the alarm when the table is empty.
- **email()** (`src/shell/email.ts`): applies the envelope check, then reads the stream bounded to `MAX_MAIL_BYTES` (a body larger than its stated size is refused), then the header checks, then parses with `postal-mime` and keeps only `linksIn` of the text part, then calls `put`.
  - Every refusal is `setReject("mail-capture: <word>")`.
  - A missing capture address throws, which Email Routing treats as a temporary refusal, before anything is read.
  - It never forwards, replies or logs.
- **wrangler.jsonc**: the `CAPTURE_STORE` Durable Object binding and its `new_sqlite_classes` migration at every level, since an env inherits no bindings. It has no OpenTofu resource and no id placeholder. The environments check passes.

## Why
This is the store's whole trust decision, kept pure and tested row by row: what counts as staging's own authenticated mail, and the one thing kept from it. The Durable Object gives an atomic read-and-delete and an alarm for retention without waiting on FU-440's D1/KV id fill.

## How it's tested
- `test/domain/accept.test.ts` (local project): accepted mail and From shapes; refused recipients (other, plus tag, local-part case, other domain, subdomain, none); size at and over the bound. Every row from the plan's table and the plan review's note 3 is covered: no field, another server, look-alike authserv-id, `dmarc=fail`/`none`, DKIM pass with DMARC fail, DKIM only, `(dmarc=pass)` in a comment, `x-dmarc=pass`, `dmarc=passed`, two dmarc results, `none`, unbalanced comment, quoted string, a forged Cloudflare pass below a failing top field, and below another server's field. Also covered: From from another domain, subdomain, look-alike suffix, two fields, none, two addresses, a group, a comment, unparseable and empty values; malformed and oversized header blocks; the address config, refused without echoing the value.
- `test/domain/links.test.ts`: staging links kept in order, de-duplicated, bounded, host case. Refused: other host, subdomain, look-alike suffix, http, a port, userinfo (including userinfo hiding another host), scheme-relative, over-long.
- `test/store/store.test.ts` (staging project, real local Durable Object): read once; only `since` onward; full at `MAX_STORED`, adding nothing; the alarm deletes an expired message unread and keeps the newer one; `take` before the alarm returns no expired row; expired rows don't keep the store full; no alarm stays armed when the table is empty.
- `test/store/email.test.ts`: accepted mail leaves only its staging link (plain and multipart). Each refusal names its fixed word, stores nothing, and reads the body only when the envelope passed: wrong recipient, over size, a body bigger than stated, a forged lower pass, another domain, two Froms, no staging link, links only in HTML, a broken header block, a full store. An unconfigured Worker throws before reading.
- Mutations checked: reading the last `Authentication-Results` fails 2 tests, keeping comments fails 1, and dropping the delete in `take` fails 19.
- Full gate run locally before pushing; suites also under `unshare -rn`, as CI runs them.

## Deviations from the approved plan
- One var, `MAIL_CAPTURE_ADDRESS`, instead of separate host and sending-domain vars. Step 5 makes staging's host the capture domain, the sending domain and the link host, so the Worker derives all three from the address, which leaves one fewer value to keep consistent. PR 4 fills it from the `mail_capture_address` output.
- Store tests live in the Workers pool (staging project) and the domain tests in the local project, not a Node project: the domain is pure either way, and the pool is the package's only runner.

## New dependencies
`postal-mime` 4.2.1: MIT-0, no dependencies, published 2026-11-10 (past pnpm's minimum release age), pinned exactly (D-16). It is the MIME parser Cloudflare's email-handler page names, and the shell uses it only to get the text part, after every header check has passed. The gate's advisories step records 0 advisories for `edge/pnpm-lock.yaml` with it.

## Blockers
Merges after PR 1 (#97), which needs Stephen's merge (D-280). This PR touches no `requirements/`.

## Follow-ups
None new.

## Surprises
- Every case from the plan's acceptance table passed on the first green run, and the mutations above confirm the tests bite.

## What slowed me down
Nothing new; the Workers pool's `cloudflare:test` and `cloudflare:workers` types are declared by hand per package (no `@cloudflare/workers-types`), so a Durable Object needs its own small declaration.
