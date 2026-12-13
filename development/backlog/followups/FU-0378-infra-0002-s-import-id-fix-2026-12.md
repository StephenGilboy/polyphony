---
id: FU-378
picked_up_by: "The next INFRA-0004 fix (its paths)"
status: "open"
---

INFRA-0002's import-id fix (2026-12-09): `development/scripts/deploy/lib/plan-readonly.sh` and `show-json.sh` print tofu's `.err` files with `cat`, so a provider error (whose API URLs hold the account id) reaches the public log guarded only by GitHub's masking. Print them through `infra_print_redacted` from `development/scripts/infra/lib/common.sh`, which both already source, with a scenario in `development/scripts/tests/deploy/**`.
