---
id: FU-137
picked_up_by: "OPS-0002"
status: "open"
---

The quarterly refresh covers `tofu` and `tofu-provider-cloudflare`: new rows in `tools.table` (sha256 from each release's SHA256SUMS, after checking its cosign or GPG signature) and the roots' `.terraform.lock.hcl` (`zh:` = those zip sha256, `h1:` from `tofu providers lock -fs-mirror=<all four zips>`); the infra step fails if they disagree.
