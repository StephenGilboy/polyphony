---
id: FU-341
picked_up_by: "A story that wants the minute"
status: "open"
---

PLAT-0008 (D-205): a cache of only the verified downloads (gate tools and browser archives, checked against their pinned sha256 on use) could save up to a minute per job; it needs a new allowlisted action and a policy rule. Also consider `cache-mode: none` on the check workflow (GitHub changelog 2026-09-10) once the policy reader models it.
