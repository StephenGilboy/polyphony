---
id: FU-303
picked_up_by: "A PLAT story, or the first PR that wants a config dependency"
status: "closed: PLAT-0007 round 3 compares every effective setting with pnpm's defaults except a short allow-list, so any `configDependencies` is refused"
---

PLAT-0007: the advisories step refuses tracked `.pnpmfile.*` files and any effective `pnpmfile`/hook setting that differs from pnpm's defaults, but pnpm's plugin surface is wider: `configDependencies` can install config packages that bring their own hooks and settings before `config list` sees them. Decide whether to refuse `configDependencies` in `pnpm-workspace.yaml` too, or record pnpm's resolved config after them.
