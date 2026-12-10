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

Email Routing for staging's host and the routing rule come with the chain's infra PR, which also adds the steps here: a read-only pre-flight first, then the before-and-after apex MX and SPF check, and the second-run note (FU-536).
