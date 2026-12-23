# Runbook: Visitors' personal data exposed

Fermata, Antiphon and Fugue keep personal data: Visitors' email addresses, Messages and Responses (D-39, D-99, D-118). This page is for when any of it may have reached someone who shouldn't have it: through a bug, a leaked token, a log, or a backup.

## How you notice

- A Visitor, a reporter or an agent sees someone else's data in an answer, a log or a page.
- An incident on another page (a leaked token, staging reachable, the Owner's inbox) turns out to have reached personal data.

## First five minutes

1. Stop the exposure: if a bug serves it, turn on Lockdown or disable the Motif. For Lockdown, start with the terminal command, which needs no authenticator or backup code: [Lockdown from the terminal](../lockdown.md#from-the-terminal). It leaves the public pages up, so if a public page shows the data, that page needs its own fix.
2. Don't copy the data anywhere to "look at it later": note which kinds of data, whose, roughly how many people, and when, without the data itself.
3. Agents: never repeat the data in a PR, issue, follow-up or chat; describe it.

## Contain

- Fix the cause in a PR with a test, through the private advisory fork if it is a vulnerability ([a security report](security-report.md)).
- Owner: if a log holds the data, delete those log lines or let their retention expire early, and check the logger's allowlist.
- Rotate whatever let it out (a token, a key), on its own page.

## Recover

- Confirm the data is no longer served or stored where it leaked.
- If a Visitor's Grant could be misused with what leaked, revoke it; they reconnect.

## Tell people

- The Visitors whose data was exposed: the Owner decides how to tell them, case by case (D-190). Say what leaked, when, and what was done.
- Owner: check whether a law where you or the affected people live requires notifying a regulator or the people themselves, and by when; this page doesn't say, because it depends on where they are.

## Follow up

- Add the path the data took to `development/threat-model.md`, and the case to `development/review/abuse-cases.md`.
- If retention was longer than it needed to be, file a follow-up to shorten it.
