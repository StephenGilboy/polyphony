# PR notes: INFRA-0007 Staging's mail capture store (PR 5 of 5: live)

## What was built
PR 5 of the five-PR chain under the approved plan: the live side, the threat-model row, the runbook. It is green whether or not the infra PR (4) has landed.
- **`addSecret`** (`development/live/lib/report.mjs`): the redactor now holds a value set that grows, and `redact.add(value)` adds to that same set. `createOutput` exposes it as `addSecret`, so a value added after the output exists is redacted on stdout, stderr, the `::error` lines and the step summary. A value under `MIN_SECRET_CHARS` (the redactor's old minimum, 4) is refused with a throw, never silently kept. `buildContext` passes it to scenarios as `ctx.addSecret`; without a report it throws a `LiveCheckError`.
- **Client** (`development/live/mail-capture/client.mjs`):
  - `takeSignInLinks(ctx, { since, deadlineMs, pollMs })` posts `{"since"}` to `/_mail-capture/take` through Access with CI's pair, polls until links arrive or the deadline passes, and registers each link with `ctx.addSecret` before returning it.
  - It fails with fixed words: "the capture store answered <status>" or "no Sign-in mail arrived before the deadline".
  - This is what FER-0003 and FER-0007's replay call (FU-463, FU-530).
- **Scenarios** (`development/live/mail-capture/index.mjs`, B21, staging):
  - `refuses-without-credentials` and `refuses-made-up-pair`: Access refuses.
  - `refuses-bad-requests` (CI's pair): GET gets 405, another path 404, a form 415, a malformed body 400, each the Worker's fixed reason.
  - `ci-takes-once`: 200, `no-store`, `nosniff`, an empty list when taking from now.
  - `forged-assertion-widens-nothing`: CI's pair plus a forged `Cf-Access-Jwt-Assertion` gets the same 200 and empty list.
  - Each targets `mail-capture` only while it is deployed, so while it is held they report "none deployed". The staging live suite (`without-need:workers-dev`) picks them up with no workflow change.
- **Docs**: threat-model row **B21** (Mail to staging's capture store to CI); runbook `development/runbooks/staging-mail-capture.md` (what it keeps, reading it, emptying it, the checks; the switching-on steps come with PR 4); live README section; FU-461 done; story paths widened.

## Why
FER-0003's sign-in replay needs the link without ever printing it. Registering it with the one redactor before any scenario sees it means no later output path can leak it. The scenarios replay B21 over the network the way OPS-0003 replays B19 and B2.

## How it's tested
- `development/scripts/tests/live/unit/mail-capture.test.mjs` (OPS-0003's fake, which now has a capture store behind staging's Access):
  - The honest world passes every scenario. Held, they report "none deployed" and send nothing.
  - Each of seven misbehaviours fails its own scenario: open without Access, GET answered, any path, any content type, any body, cacheable answers, and a forged assertion widening the take. Access admitting anyone fails both credential scenarios.
  - CI's pair goes only to staging's capture path. A stored link never reaches the output.
  - `reachability.production-routes` targets the held capture Worker.
  - The client returns a captured link that is then redacted in all four outputs. It polls to its deadline with fixed words, and names only the status on a refusal.
- `report.test.mjs` (+2): a value added after `createOutput` is redacted on each output; a short or missing value is refused.
- `runner.test.mjs`: discovery now finds the `mail-capture` component.
- Full gate run locally before pushing; suites also under `unshare -rn`, as CI runs them.

## Deviations from the approved plan
- The story's paths gain `development/live/lib/main.mjs` (passing `addSecret` into the context), `development/live/README.md`, and `development/scripts/tests/live/unit/**` (the fake, runner and report tests).
- The forged-assertion scenario checks that the take gets nothing more than CI's own (200 and an empty list from now), since Access replaces the header before the Worker. The Worker's own refusal of forged assertions is tested in workerd (PR 3).
- FU-461 is marked done here; its Email Routing rule lands with PR 4.

## New dependencies
None.

## Blockers
Merges after PR 3. Independent of PR 4.

## Follow-ups
None new.

## Surprises
- The live selector is `component:mail-capture`, not the bare name; the staging suite selects by `without-need:workers-dev`, so new components join it without a workflow change.

## What slowed me down
Nothing.
