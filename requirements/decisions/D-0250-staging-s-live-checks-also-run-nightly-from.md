---
group: "2026-12-09 Publishing the Profile (TON-0003)"
---

### D-250 Staging's live checks also run nightly, from their own workflow in the `staging-live` environment [PROPOSED 2026-12-09; written by OPS-0003; amends INFRA-0004's workflow policy (D-47, D-126's narrow-widening pattern) and D-172's "production-plan checks drift.yml is enabled"]
- `.github/workflows/live-nightly.yml` is a third workflow that may name an environment, and it may name only `staging-live` (staging's read-only state credential and passphrase; no API token, D-150). Its triggers are `schedule` and `workflow_dispatch` without inputs; every job runs on `main` only (`if: github.ref == 'refs/heads/main'`); its `run:` lines call only the reviewed deploy scripts, as in `deploy.yml`. It has no concurrency group, so a pending nightly can never cancel a pending deploy.
- `production-plan` refuses while `live-nightly.yml` is disabled, as it does for `drift.yml` (GitHub disables a public repo's scheduled workflows after 60 days without activity).
- A red nightly does not block promotion by itself (promotion counts only `staging-live` in `deploy.yml` push runs on `main`, D-172); the next merge's `staging-live` meets the same drift or expired credential.
*Why:* the story asks that drift and expiring credentials show up without a merge; the merge-time run alone can stay green for weeks while a CI Access token expires.
*Alternatives:* the nightly in `drift.yml` (weekly, and mixing its read-only Cloudflare credentials with `staging-live`'s widens both); no nightly until Fermata (loses the expiring-credential signal now).
