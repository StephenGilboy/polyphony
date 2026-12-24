---
id: FU-843
picked_up_by: "PLAT-0024"
status: "done: this PR"
---

Each mitigation cell in development/threat-model.md should name the test or config that proves it (a test name, a config key, a ruleset), and a check should fail when a named proof no longer exists, so the model can't drift into a list of intentions (LRN-0048, FU-727). Source: 2026-12-21 research refresh (OpenAI, Towards safety cases for frontier AI training, 2026-09-28).

Checked against `main` at d5cfd01 (2026-12-23): still open. Planned as PLAT-0024.
