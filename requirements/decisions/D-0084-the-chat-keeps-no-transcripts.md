---
group: "2026-12-06 Overture"
---

### D-84 The chat keeps no transcripts [PROPOSED 2026-12-06; applies D-39]
The conversation lives only in the visitor's page and is sent with each turn (within D-83's limits). Overture stores no message text, Tool arguments or answers. Its one log line per turn holds request id, hashed session id, model, token counts, Tools called, outcome and duration. The page says so in one line beside the input.
*Why:* least data for the shortest time (D-39): nothing stored means nothing to leak, erase or govern. The cost is that abusive content can't be reviewed after the fact; the limits and cap bound abuse without it.
