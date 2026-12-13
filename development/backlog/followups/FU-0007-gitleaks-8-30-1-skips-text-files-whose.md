---
id: FU-007
picked_up_by: "Next story that changes the secrets step (INFRA-0004 owns `development/scripts/tests/gate/**`); PLAT-0003 left it, as it touches only the step list"
status: "open"
---

gitleaks 8.30.1 skips text files whose first bytes look like a binary format (`MZ`, `{\rtf`, `%!`, `!<arch>`, `FWS`/`CWS`, `LZIP`, `MSCF`, `Cr24`), and the history scan skips merge-commit diffs, so a token added while making a merge passes. Add those prefixes to `binary-files.py` and scan merge diffs (`--diff-merges=first-parent`), with a gate scenario.
