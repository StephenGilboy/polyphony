# Staging's mail capture store

Staging's live checks sign in through the real flow (D-46), which means reading the Sign-in link Fermata mails. The capture store is how they read it, and nothing else (INFRA-0007, D-280; threat model B21).

## What it is

- One capture address on staging's own host. Email Routing hands mail for that address, and only that address, to the `polyphony-mail-capture-staging` Worker.
- The Worker accepts a message only if all of these hold. Anything else is refused with a fixed word and leaves nothing behind.
  - It was sent to the capture address exactly.
  - It is small.
  - Cloudflare's own receiving check, the topmost `Authentication-Results` field, says DMARC passed.
  - It has exactly one From address, on staging's host.
- It keeps only the links in the plain-text part that point at staging's host, a few per message. Nothing else of the message is stored.
- Storage is one Durable Object, `CaptureStore`. It holds a bounded number of messages and refuses more. A take reads and deletes, so each link is read once. Its alarm deletes every message a few minutes after it arrived, read or not. The bounds are in `edge/workers/mail-capture/src/domain/limits.ts`.
- Only CI reads it: `POST /_mail-capture/take` with `{"since": <ms>}`, through Access, with CI's service token. The Worker re-checks the Access assertion and admits CI's client id only. The Owner, the owner token and the agents' token get the same 403.
- It never exists on production. It is listed in `NEVER_PRODUCTION`, so the environments check and the deploy refuse it there, and `reachability.production-routes` checks that nothing answers on its path.

## Reading it from a live scenario

Use `takeSignInLinks` from `development/live/mail-capture/client.mjs`. It polls until a message arrives or its deadline passes. It registers every link with the report's redactor before returning it, so no output prints a link. Pass `since` as the time just before you asked Fermata to send.

## Emptying it

Nothing to do. Every message is gone a few minutes after it arrived, read or not, and a full store only refuses new mail until then. There is no other way in: no command or dashboard step reads or empties it.

## The live checks

`mail-capture.*` in `development/live/mail-capture/index.mjs` run with the staging live suite. While the Worker is held they report "none deployed".

## Switching it on

Three pieces, each made once and then kept (decided Dec 10):

1. **Email Routing's DNS and the Email Sending subdomain on staging's host: the bootstrap.** It makes them with your token, through a one-off token it deletes again, and records the host as staging's variable `POLYPHONY_STAGING_MAIL_HOST` (`development/runbooks/bootstrap.md`, step 1). CI's deploy token can't: that needs Zone Settings Write, which on the shared zone would reach production. The bootstrap refuses, changing nothing, while Email Routing is off on the zone's apex: onboarding the apex is yours (FU-135).
2. **The Worker: the staging deploy.** It is in `development/scripts/deploy/staging-only.json`, so every staging run deploys it, with its capture address (`{{mail-capture-address}}`, from staging's state) and the Access facts filled in. Production never gets it: the deploy skips it there and the guard refuses any wrangler command for it with `--env production` (FU-532).
3. **The routing rule: OpenTofu, staging root only** (`infra/roots/staging/mail-capture.tf`, `infra/modules/mail-capture`). One literal rule, the capture address to `polyphony-mail-capture-staging`, made with the deploy token's Email Routing Rules Write. The rule is made only once the account lists the Worker, and the staging pipeline applies before it deploys, so:
   - the **first** staging run after the infra PR deploys the Worker but makes no rule;
   - the **second** staging run makes the rule (FU-531). Until then the scheduled drift check shows the rule as a pending change: that is expected. Run the staging workflow by hand to clear it sooner.

The capture address is `capture@<staging's host>` (a fixed word; senders are authenticated anyway). Staging sends from its own host (`mail_sending_domain`); Fermata's side is FER-0003's (FU-530).

### Order, the first time

The bootstrap's mail step ships in the infra PR, and the rule can only be made once staging's host has Email Routing, so:

1. Owner: run the read-only pre-flight. It changes nothing; it checks that the apex's mail is Cloudflare's (MX and SPF, FU-135) and that staging's deploy token spec has Email Routing Rules Write, prints every gap in one list, and only when there is none keeps the apex's MX and SPF in the file you name:
   `node development/scripts/infra/lib/mail-preflight.mjs --apex <apex> --host <staging host> --save ~/mail-apex-before.json`
   Workers Paid is already on (decided Dec 10). Fix every gap it lists, then run it again until it says ready.
2. Owner: merge the infra PR. Its staging run deploys the Worker and makes no rule yet.
3. Owner: from `main`, run the bootstrap (`development/runbooks/bootstrap.md`) before the next staging run. Its mail step says how many pieces it enabled on staging's host. If a staging run gets there first, its apply fails on the rule and makes nothing; run the bootstrap, then run the staging workflow again.
4. Owner: run the pre-flight again against the kept file:
   `node development/scripts/infra/lib/mail-preflight.mjs --apex <apex> --host <staging host> --before ~/mail-apex-before.json`
   Public DNS answers from caches, so wait one TTL (the `dig` answer's second column, in seconds) after the bootstrap before this check.
   **Any change on the apex stops the chain:** it names the change; put the records back and tell the build thread. Staging's own records are on staging's host only.
   Until the bootstrap has run, the scheduled drift check also reports staging's variable `POLYPHONY_STAGING_MAIL_HOST` as missing: that is expected, and the bootstrap writes it.
5. The next staging run makes the rule. After it, the scheduled drift check is clean and `mail-capture.ci-takes-once` passes in the staging live run.

### Turning it off

Remove the rule (revert the infra PR's `mail-capture.tf`) and move `mail-capture` from `staging-only.json` back to `held.json`, in one PR. Staging's Email Routing DNS can stay: with no rule, mail to the capture address reaches no Worker. Nothing kept needs deleting: every message expires within minutes.
