---
id: FU-300
picked_up_by: "A PLAT story or the quarterly refresh (OPS-0002)"
status: "open"
---

PLAT-0007: the advisories step only stops packages with a published advisory; a malicious npm release with none yet gets through. Consider pnpm's `minimumReleaseAge` in `edge/pnpm-workspace.yaml` (Dependabot already waits 7 days), and the same for the spike and bootstrap lockfiles.
