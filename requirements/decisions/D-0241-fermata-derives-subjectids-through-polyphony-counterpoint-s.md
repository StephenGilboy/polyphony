---
group: "2026-12-09 Publishing the Profile (TON-0003)"
---

### D-241 Fermata derives SubjectIds through `@polyphony/counterpoint`'s Web Crypto pair; the pepper never enters WASM [PROPOSED 2026-12-09; written by FER-0001; applies D-207 and D-25; settles FU-367's "Counterpoint or Fermata's shell"]
- `importSubjectPepper(text)` accepts only the pepper's one spelling (43 characters of unpadded base64url, 32 bytes, unused bits zero) and imports it as a non-extractable HMAC-SHA256 key; `deriveSubjectId(address, key)` normalises with Counterpoint (D-197), computes the HMAC in Web Crypto and encodes with Counterpoint's `subjectIdFromDigest`, answering the normalised address with the SubjectId so a caller stores and mails only that form.
- This is D-207's Fermata engine: it runs `crates/subject-id/vectors/subject-id.json` in workerd. Fermata checks at its first request that the configured Owner email derives to the configured Owner SubjectId, and serves nothing if not.
*Why:* one exported function means no caller can derive without normalising, and a second Worker or a test uses the same engine; the pepper stays in Web Crypto (D-25).
*Alternatives:* the HMAC in Fermata's shell only (a second copy for anyone else who needs it); the pepper's bytes into WASM and the HMAC in Rust (the secret in WASM memory, against D-25).
