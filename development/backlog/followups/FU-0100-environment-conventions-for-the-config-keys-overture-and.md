---
id: FU-100
picked_up_by: "OVT-0003 (chat bindings), ANT-0003 (`ratelimits`), ANT-0004 (`ai`, queue consumer, cap Durable Object), ANT-0005 (`send_email`)"
status: "open"
---

Environment conventions for the config keys Overture and Antiphon need, each added to `development/scripts/environments/lib/rules.mjs` with its rule, a refusing fixture mutation and a README row: `ratelimits` (each `namespace_id` unique across environments like other ids; limit numbers stay out of the repo per D-06/D-83, which may mean the `simple` block can't live in `wrangler.jsonc` as is); `ai` (binding name only, the same in every environment, no resource); `assets` (`directory` inside the Worker's directory, binding name the same in every environment); the cap's Durable Object (class bound per environment, no `script_name` into another environment, `migrations` per environment); queue `consumers` (queue name ends in its environment); `send_email` (see FU-101). Until each lands the checker refuses it as an unknown key. OVT-0001 added `assets` (directory inside the Worker's, the same binding at every level, `run_worker_first`, `html_handling` and `not_found_handling` written out, no `_headers` or `_redirects`).
