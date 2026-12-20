---
group: "2026-12-20 Fugue on production (FUG-0011)"
---

### D-389 Fugue's readers' Tools are closed in production until moderation, the Owner's Response Tools, retention and the spend ceiling are live [PROPOSED 2026-12-20; written by FUG-0011; applies D-113, D-118]
- **The switch.** Fugue's `FUGUE_RESPONSES` var is `open` in local and staging and `closed` in production; any other value, or none, is closed.
- **Closed.** `fugue.respond`, `fugue.react`, `fugue.vote`, `fugue.my_responses` and `fugue.withdraw` stay listed and answer one fixed refusal, "Responses aren't open on this blog yet.", after the claims and Scope checks and before any sender, storage or Queue use. Nothing is stored, queued or counted, and the log line carries no Subject, argument or text.
- **Opening.** FUG-0015 sets it to `open` in production once FUG-0006, FUG-0007, FUG-0009 and OPS-0008 are merged; it decides whether a `fugue:respond` Grant made while closed needs fresh consent.
*Why:* until those exist, a production Response would be kept with nothing to moderate, read or purge it (FU-785), and D-118's retention promises would not hold. Publishing and reading don't need them.
*Alternatives:* wait for all of them before any production release (Stephen can't publish for days); hide the Tools while closed (the Tool set would differ by environment); per-environment Scope liveness in Counterpoint (larger; the longer-term fix).
