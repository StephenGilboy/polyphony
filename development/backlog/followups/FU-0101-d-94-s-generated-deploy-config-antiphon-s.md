---
id: FU-101
picked_up_by: "ANT-0005 with INFRA-0004"
status: "open"
---

D-94's generated deploy config: Antiphon's `send_email` `destination_address` is a placeholder in `wrangler.jsonc` and the deploy writes the real address into a generated config. The guard (`development/scripts/environments/wrangler.mjs`) already generates one per call for D-104's hosts (`lib/rules.mjs` `deployConfigFor`, written beside `wrangler.jsonc` and removed after); ANT-0005 adds `send_email` to the allowlist with a placeholder rule and fills the address there from a named variable the same way. A caller's `--config` stays refused.
