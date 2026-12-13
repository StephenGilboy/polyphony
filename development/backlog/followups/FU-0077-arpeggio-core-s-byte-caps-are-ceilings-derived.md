---
id: FU-077
picked_up_by: "ARP-0003, ARP-0004"
status: "open"
---

`arpeggio-core`'s byte caps are ceilings derived from the count and length limits (about 48 KiB Rubric, 17 MiB Options, 19 MiB Board), not wire caps: Tool arguments are capped at 64 KiB, a D1 value near 2 MB and a Worker isolate at 128 MB. ARP-0003/0004 measure `check_board` on a Board at the limits for memory as well as CPU, store a Board per item (an Option or score per row) rather than as one blob, and say how a Tool reaches "Options and Criteria at the core's limits". If a Board at the limits doesn't fit, lower the dominant term here (`MAX_OPTIONS` × `MAX_SCORES` × `MAX_EVIDENCE_CHARS`, about 15 MiB) rather than add a second, shell-only limit.
