---
id: FU-105
picked_up_by: "INFRA-0004"
status: "closed: INFRA-0004's deploy runs wrangler only through the guard (the policy refuses `wrangler` in workflows) and checks each bound KV, D1 and R2 name before deploying; the drift check doesn't repeat it"
---

INFRA-0004's deploy script runs every `wrangler` command through the guard (`node -- development/scripts/environments/wrangler.mjs <worker> ...`, with the `--`), its workflow policy refuses any other `wrangler` call, and before a deploy it looks up each bound KV id and D1 `database_id` (the deploy uses the id, the offline check reads the name) and each R2 bucket's name through the API and refuses unless it is `polyphony-...-<env>` (the residual the offline check can't see); the drift check can do the same.
