---
group: ""
---

### D-17 Tool names are `<motif>.<tool>` [PROPOSED 2026-12-06]
Lowercase, matching `^[a-z][a-z0-9_]*\.[a-z][a-z0-9_]*$` (e.g. `tonic.work_history`). Cadence routes a call by the part before the dot. The walking skeleton checks that Claude Code and one other client accept dotted names (CAD-0001); if one doesn't, a new entry changes the separator.
*Why:* routing needs no lookup table, and two Motifs can't collide.
