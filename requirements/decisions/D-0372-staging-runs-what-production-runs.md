---
group: "2026-12-17 Staging runs what production runs"
---

### D-372 Staging runs what production runs, and every difference is written down [PROPOSED 2026-12-17; written by PLAT-0020; from the Owner's approval of the launch retrospective's recommendations on 2026-12-17]
- **The rule.** Every difference between staging and production in the Workers each deploys, the routes each serves, each deployed Worker's vars, bindings, generated secrets and key pairs, limits (period and what fills them), schedules and other Wrangler settings (compared whole, with environment names taken out), and the deploy config names each deploy job reads, is listed in `development/scripts/environments/parity-allowed.json` with a reason and a decision or follow-up that exists. The gate refuses a difference the file doesn't list, and an entry whose difference is gone.
- **Where it shows.** The parity report runs in the gate on every change and is printed in the production-plan job's summary, so the Owner reads it before approving a production run.
- **Routes are proved on staging.** The live checks request every route the route table gives each environment, one scenario per route and environment, and request every production route on staging too, so a production route is exercised on staging before production.
- **Every setting is known.** Each key of a Worker's env level is compared or ignored with a written reason (its name carries the environment; its routes come from the route table). A key the check doesn't know fails it and can't be excused, so a new kind of setting can't differ unseen.
- **Not compared.** Deployed values (a var the deploy fills, a limit's number, a secret, a host or an id) are never compared or printed: only names and where each value comes from. Committed values (a literal var, a setting) are compared by digest and printed only as "differs". A gap that both environments share (a setting at a Worker's local level only) is PLAT-0021's `var-names` rule, not this one.
*Why:* on launch night three of five faults came from staging running a different mix from production, and nothing compared the two.
*Alternatives:* a manual checklist before each approval (relies on memory, which is what failed); comparing GitHub Environment values (needs a token that reads environment variables, and values are secrets; a possible follow-up).
