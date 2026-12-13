---
id: FU-403
picked_up_by: "A CTR story, with FU-365"
status: "open"
---

TON-0002 borrows Counterpoint's `createVerifyingKeys` (with a fixed `https://tonic-publish-keys.invalid/...` label in the issuer slot) to vet and import its publish keys. Give Counterpoint a named constructor for content-signing keys (no issuer), sharing FU-365's vetter, and move Tonic to it.
