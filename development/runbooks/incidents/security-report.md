# Runbook: a security report arrives

Someone reports a vulnerability through GitHub's private vulnerability reporting, as `SECURITY.md` asks. This page follows `SECURITY.md`'s goals (D-190) and its "For maintainers" section for a report that landed in public.

## How you notice

- GitHub notifies the maintainers of a new draft security advisory from a reporter.
- A report lands in a public issue, pull request or discussion instead: follow `SECURITY.md`'s "For maintainers: a report that landed in public" first, then this page.

## First five minutes

1. Read it in the advisory; keep every detail there, never in a public issue, PR, commit message or chat.
2. Acknowledge the reporter in the advisory within 7 days, sooner if you can: thank them and say what happens next.
3. If it looks like a token or key is already loose, start that page now ([a leaked Grant or Owner token](leaked-grant-or-owner-token.md)).

## Contain

- Reproduce it, and share a first assessment within 30 days with the reporter: confirmed or not, how severe, what is affected.
- If it is being used against production now, the Owner may turn on Lockdown ([from the terminal](../lockdown.md#from-the-terminal), which needs no code) or disable a Motif while the fix is made.

## Recover

- Once it is confirmed, deploy a fix and publish the advisory as fast as its severity demands, within 90 days at most of confirming it; if a fix needs longer, tell the reporter and agree the advisory date with them.
- Build the fix in the advisory's temporary private fork, with a test that would have caught it, then merge it through the usual review.
- Owner: publish the advisory once the fix is deployed, with the fixed version set so Dependabot alerts point at it, and request a CVE from the advisory if one is wanted. Publishing deletes the private fork.

## Tell people

- The reporter: at each step above, in the advisory.
- Everyone: the published GitHub security advisory is the announcement (D-190). Credit the reporter in it if they'd like, as `SECURITY.md` offers. There is no bounty.

## Follow up

- Add the attack to `development/review/abuse-cases.md` and its boundary to `development/threat-model.md`.
- If the gate could have caught it, file a follow-up or a story for the check.
