---
id: FU-544
picked_up_by: "The next story that changes `development/live/` (INFRA-0007's owner)"
status: "open"
---

INFRA-0008: three mail-capture live scenarios (`refuses-bad-requests`, `ci-takes-once`, `forged-assertion-widens-nothing`) need CI's own pair, and the reader refuses the agents' pair by design, so `run.sh staging --select without-need:workers-dev` from an agent session fails 3 of 21 (acceptance 1 run, 2026-12-12). Give those scenarios a need that only CI's job meets (for example `ci-pair`), so an agent selects `without-need:ci-pair` and gets a green run, and say so in `development/live/README.md`.
