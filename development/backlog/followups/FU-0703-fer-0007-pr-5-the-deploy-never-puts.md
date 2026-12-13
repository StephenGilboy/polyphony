---
id: FU-703
picked_up_by: "Before production Owner sign-in (CAD-0005)"
status: "closed by FER-0007 PR 6a: each Worker's tagged version message carries a fingerprint of its sourced values, and a missing or different one puts them again"
---

FER-0007 PR 5: the deploy never puts a generated Worker secret that is already present (Worker secrets are write-only), so `bootstrap --rotate owner-totp` changes `POLYPHONY_OWNER_TOTP_SECRET` but Fermata keeps the old one until its secret is deleted. The same holds for every generated secret. Let a rotation mark the secret for one re-put through the guard's `secret bulk` on the next deploy (no window without it).
