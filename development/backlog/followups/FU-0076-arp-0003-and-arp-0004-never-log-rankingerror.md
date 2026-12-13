---
id: FU-076
picked_up_by: "ARP-0003, ARP-0004"
status: "open"
---

ARP-0003 and ARP-0004 never log `RankingError.sample`: it is a capped, escaped slice of the caller's own input, which may be personal. Paths and rules may be logged.
