---
id: FU-610
picked_up_by: "PLAT-0007"
status: "open"
---

The Owner's scripts (bootstrap, `check.sh --only tools`, `access-token.sh`) run on his Mac with macOS's bash 3.2 and his own gh, but CI only runs them under Linux's newer bash and gh. Two faults reached him first on Dec 11: an empty array unbound under `set -u` in `tools.sh`, and gh 2.106.1 refusing to print Actions logs. Run the Owner-facing suites on a hosted macOS runner (with `/bin/bash`), at least nightly.
