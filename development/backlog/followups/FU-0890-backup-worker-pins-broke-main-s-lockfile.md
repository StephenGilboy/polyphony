---
id: FU-890
picked_up_by: "Its own fix PR"
status: "done: this PR"
---

`pnpm install --frozen-lockfile` fails on `main` at d5cfd01 (no entry for `@types/node@26.6.11`), so every PR's `fetch` step fails. #501 added `edge/workers/backup` pinning `@types/node` 26.6.11, `@cloudflare/vitest-plugin` 1.10.3 and `wrangler` 4.171.0. #497, branched before #501 merged, moved every other package to 26.6.12, 1.11.3 and 4.173.1 and dropped the old versions' lockfile entries. Each PR was green on its own. Their squash merges combined into a lockfile that names versions it no longer holds.
