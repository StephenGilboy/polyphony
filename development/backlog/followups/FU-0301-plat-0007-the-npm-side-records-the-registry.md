---
id: FU-301
picked_up_by: "Whoever sees the `tools` step fail on the npm audit"
status: "open"
---

PLAT-0007: the npm side records the registry's answer from `/-/npm/v1/security/advisories/bulk`. If npm retires or changes that endpoint, the `tools` step fails loudly; the fallback is osv-scanner's offline database (one tool for both ecosystems, but a large npm download on every run).
