---
id: FU-101
picked_up_by: "ANT-0005 with INFRA-0004"
status: "open"
---

D-94's generated deploy config: Antiphon's `send_email` `destination_address` is a placeholder in `wrangler.jsonc` and the deploy writes the real address into a generated config. The guard (`development/scripts/environments/wrangler.mjs`) already generates one per call for D-104's hosts (`lib/rules.mjs` `deployConfigFor`, written beside `wrangler.jsonc` and removed after); ANT-0005 adds `send_email` to the allowlist with a placeholder rule and fills the address there from a named variable the same way. A caller's `--config` stays refused.

Four entries in `development/threat-proofs.toml` wait on Antiphon's email too (ANT-0005): a flood is held with one alert (B13), and in B14 links and addresses are defanged, a summary can't carry a link or speak to a reader, and the daily cap holds against faked urgency. The rules and their tests are in `antiphon-core`; no Worker sends the email yet. The inbox already defangs a summary when it reads one, but no test through the Worker shows it. When the email lands, name tests that go through the Worker for them, beside the one that mail goes only to the Owner's address.
