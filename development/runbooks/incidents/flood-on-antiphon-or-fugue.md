# Runbook: spam or a flood on Antiphon or Fugue

Many Messages to Antiphon, or Responses to Fugue, arrive at once: spam, abuse, or one sender in a loop. Each has limits in config: per sender, a daily cap, and Antiphon's flood mode (D-83, D-97); Fugue drops hate and spam (D-114).

## How you notice

- Antiphon's one "flood" alert: it has switched to flood mode, so per-Message emails stop and Digests carry on (D-97).
- "The switchboard is full today": the daily cap on stored Messages was reached.
- The [spend alert](../alerts.md#spend) or the [Worker errors alert](../alerts.md#worker-errors); what each alert means is in `development/runbooks/alerts.md`.

## First five minutes

1. Don't raise a limit to let the flood through. The limits are doing their job; the question is whether real people are being refused.
2. Note when it started, which Motif, and whether senders are signed-in Visitors or chat visitors.
3. Agents: summarise what the Owner sees; never read Message text out to anyone else.

## Contain

- Owner: if one Subject is the source, block it (Antiphon's Known or Blocked list) or revoke its Grant.
- Owner: if the Motif itself is being abused, disable it until the flood stops; Cadence then refuses its Tools and the rest keeps working: [switch a Motif off](../motif-switch.md#switch-a-motif-off). If more than one Motif is hit, or that isn't enough, use [Lockdown from the terminal](../lockdown.md#from-the-terminal).
- If a Grant or the Owner's token is part of it, follow [a leaked Grant or Owner token](leaked-grant-or-owner-token.md).

## Recover

- Flood mode ends by itself when the rate falls; the daily cap resets the next day without a deploy.
- Owner: enable a disabled Motif once quiet ([switch it on again](../motif-switch.md#switch-it-on-again)), clear Lockdown if you turned it on ([Lockdown](../lockdown.md)), and check that a test send works.
- Spam that got stored is deleted through the Motif's own Owner Tools, not by hand in the database.

## Tell people

People refused during the flood got the fixed "full today" answer. A wider outage: the Owner decides case by case whether to say anything (D-190).

## Follow up

- Was a limit too loose or too tight? Change the figure in config in a PR, with the reason in the PR, never in the repo's prose.
- Add the sender pattern to `development/review/abuse-cases.md` if it is new.
