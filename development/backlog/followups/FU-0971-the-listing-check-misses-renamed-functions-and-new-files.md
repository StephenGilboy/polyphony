---
id: FU-971
picked_up_by: "Its own fix PR"
status: "open"
---

Two gaps that FU-960's third code review found in the check that names listing calls (`unlisted` in `development/scripts/tests/affected/cases.py`). No script has either today.

- **Some listing functions pass under another name.** `import { glob as g } from "node:fs/promises"`, `import { cp as copy }`, a bare `cp(src, dst)`, `glob.glob` handed to `map` or kept in a variable, `os.fwalk`, and `find` run from JavaScript with `execFileSync`. PLAT-0023's plan and `development/runbooks/local-gate.md` say the check names every other form, which is slightly more than is true.
- **It judges the files that are in a folder now, not a new one.** A path split where the planner can't follow, such as `join(REPO, "edge/workers", "fermata", "src/domain/audit")`, passes when other lines name every file there, and a new file then runs no suite. Only that folder and `crates/subject-id/vectors` are like that today. Ask the same about a made-up new file in the folder.
