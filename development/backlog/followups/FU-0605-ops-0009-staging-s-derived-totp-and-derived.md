---
id: FU-605
picked_up_by: "FER-0007 / FER-0008"
status: "closed by FER-0007 PR 6b: the rotation no longer refuses; the deploy it dispatches puts the derived secrets again, since their source fingerprint changed (PR 6a)"
---

OPS-0009: staging's `derived-totp` and `derived-backup-codes` secret kinds (D-170) derive from staging's state passphrase, so a passphrase rotation must replace them in the Workers that hold them. No manifest row uses them today, and `state-rotate.yml` refuses while any `derived-*` row exists. When FER-0007 or FER-0008 adds one, teach the rotation to overwrite those Worker secrets with the newly derived values through the guard's `secret bulk` (no window without them), and lift the refusal.
