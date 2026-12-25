---
id: FU-1034
picked_up_by: "later"
status: "open"
---

`development/scripts/lib/merge_reach.py` follows the JavaScript and TypeScript files a shell root starts, but not a `.sh` or `.py` file outside `ROOTS` that it starts or sources (found in FU-817's review, 2026-12-25). Nothing is open today: the only two are `development/scripts/check.sh` and `development/scripts/lib/tools.sh`, both named in `deploy/setup.sh`, and no fix PR may change either. Refuse a shell root that names a script outside `ROOTS` and outside a short list of those two, and follow `.mts`, `.cts` and `.cjs` like the other endings. Until then the docstring's list of shapes the walk can't see should name this one.
