# infra

What Polyphony owns in Cloudflare outside wrangler, as OpenTofu (D-47,
INFRA-0002). Workers, routes and bindings are wrangler's (INFRA-0003).

- `roots/staging`, `roots/production`, `roots/shared`: one state each, in the
  R2 bucket `polyphony-tfstate-<root>`, encrypted client-side and locked with
  a lock object beside it. Staging and production call the same modules and
  differ in `terraform.tfvars` and in what only staging has (its DNS record,
  and its Access application, `modules/access`, from INFRA-0005). `shared`
  holds what both use:
  the state buckets.
- `modules/`: `dns`, `zone-facts` (read only), `turnstile`, `email`,
  `storage`, `access` (staging only). Every name is
  `polyphony-<component>-<environment>`.
- `spikes/`: INFRA-0001's throwaway route-precedence spike, and INFRA-0005's
  OQ-14 probe kit (`access-coexistence`).

Account-private values (account and zone ids, the state passphrase, any
allowlist or limit) come only from `TF_VAR_*` environment secrets (D-06).

Run through `development/scripts/infra/` only: `infra-plan.sh <root>
[--drift]` and `infra-apply.sh <root> <planfile>`; for staging's Access
service tokens, `access-token.sh` and `access-rotate.sh`
(`development/runbooks/staging-access.md`). They install the provider
from the gate's checksum-pinned mirror and never contact a registry. Applies
run only in CI (INFRA-0004); agents never apply.
