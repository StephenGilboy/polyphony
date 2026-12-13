---
id: FU-625
picked_up_by: "INFRA-0005 follow-up"
status: "closed: --leaked renews, a rotation needs --grace, edits refuse a version with no expiry; a later provider not checked (5.30.0 is pinned)"
---

`access-rotate.sh <ci\|owner\|agent>` without `--grace`, and with `--leaked`, writes an `access_secret_versions` entry with no `access_previous_secret_expires_at` entry, which Cloudflare provider 5.30.0 refuses ("Invalid Attribute Combination"; staging run 48934042858, 2026-12-12). Make those forms renew the token (or refuse and point at `--renew`), update the unit and infra tests and the leak section of staging-access.md (its dashboard-rotation step 3 has the same gap), and check whether a later provider accepts the field left out, as Cloudflare's API does for an immediate revoke.
