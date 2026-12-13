---
id: FU-009
picked_up_by: "Next story that changes the secrets step (INFRA-0004 owns `development/scripts/tests/gate/**`); PLAT-0003 left it, as it touches only the step list"
status: "open"
---

`binary-files.py` prints a traceback instead of a clear refusal for undecodable paths and gitlinks (it fails closed either way).
