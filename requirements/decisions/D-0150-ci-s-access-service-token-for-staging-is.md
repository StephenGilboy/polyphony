---
group: "2026-12-07 Deploy pipeline"
---

### D-150 CI's Access service token for staging is read from staging state, never stored as a GitHub secret [PROPOSED 2026-12-07; amends D-47's credentials line; closes FU-158; written by INFRA-0004]
CI's Access service-token pair for staging is read from encrypted staging state, with staging's read-only state credential and passphrase, in the `staging-live` job only (`development/scripts/infra/access-token.sh ci --github-env`, which masks both values). It is never stored as a GitHub secret.
*Why:* the pair already lives in staging state (INFRA-0005). Copying it into a GitHub secret would need either an unapproved job that writes GitHub secrets or a manual sync after every rotation.
*Alternatives:* D-47 as written, with a `bootstrap.sh --sync-access` step Stephen runs after each rotation (a manual step, and a second copy to protect).
