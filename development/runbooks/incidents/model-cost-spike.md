# Runbook: the chat's or another model caller's cost spikes

The chat (Overture), Antiphon's triage and Fugue's moderation call models. Each has its own daily cap (D-29), and one shared ceiling across all of them is coming (OPS-0008). Stephen chose budget alerts plus that ceiling, and no account-wide hard spending limit (FU-310): Cloudflare's spending limit would stop every Worker once reached, turning a cost spike into an outage.

## How you notice

- The [spend alert](../alerts.md#spend) (Cloudflare's budget alert), or an alert from Polyphony's own spend checks; what each alert means is in `development/runbooks/alerts.md`.
- A caller answers with its no-model fallback all day: its cap was reached.
- The bill or the usage page climbs faster than visits do.

## First five minutes

1. Find which caller is spending: each cap and the shared counter say which (`edge/packages/spend` (planned: OPS-0008)).
2. Don't raise a cap to restore service; the fallback is the safe state.
3. Check for a flood behind it: [spam or a flood](flood-on-antiphon-or-fugue.md).

## Contain

- Every caller stops at its own cap, and all of them at the shared ceiling, falling back to their documented no-model behaviour.
- Owner: if one Motif drives it, disable that Motif. Steps: `development/runbooks/motif-switch.md` (planned: CAD-0008).
- Owner: lower a cap or the ceiling in config, in a PR, if the configured figure proved too high.

## Recover

- Caps and the ceiling reset the next day without a deploy.
- Owner: re-enable a disabled Motif once the cause is fixed.

## Tell people

No one outside: the fallback answers stand in for the model. A longer outage of the chat: the Owner decides case by case (D-190).

## Follow up

- Was it abuse or real use? Abuse goes to `development/review/abuse-cases.md`; real use goes to a story about the cap.
- If spend went past what was agreed, that is Stephen's call on the budget (D-20).
