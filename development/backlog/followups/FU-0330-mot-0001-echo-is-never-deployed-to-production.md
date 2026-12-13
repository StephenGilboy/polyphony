---
id: FU-330
picked_up_by: "INFRA-0004"
status: "closed: INFRA-0004 (post-approval, PR #47): production skips each Worker on `development/scripts/deploy/staging-only.json` (Echo on it), and the live probe and workers.dev lookup with it; a name on the list that isn't a Worker stops the deploy"
---

MOT-0001: Echo is never deployed to production (Glossary), but INFRA-0004's deploy deploys every `edge/workers/*` to staging and, after approval, to production, and the environments checker requires an `env.production` block. Add a staging-only Worker list in `development/scripts/deploy/` (Echo on it) that the production deploy skips. Until then a production approval deploys an Echo that refuses every call (it serves only `local` and `staging`).
