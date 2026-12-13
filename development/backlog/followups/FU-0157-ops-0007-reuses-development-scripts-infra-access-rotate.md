---
id: FU-157
picked_up_by: "OPS-0007"
status: "open"
---

OPS-0007 reuses `development/scripts/infra/access-rotate.sh` (rotate, `--leaked`, `--renew`) and the expiry guard with `access_expiry_warning_days` for the Access service tokens, rather than building a second pair.
