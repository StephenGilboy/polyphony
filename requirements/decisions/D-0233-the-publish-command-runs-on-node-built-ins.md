---
group: "2026-12-09 Publishing the Profile (TON-0003)"
---

### D-233 The publish command runs on Node built-ins and Tonic's domain alone [PROPOSED 2026-12-09; written by TON-0003]
`edge/packages/tonic/scripts/publish-profile.ts` imports only `node:` built-ins (Web Crypto, `fetch`, `node:fs`) and `@polyphony/tonic`'s domain by relative path, and runs with plain `node` (type stripping), so the content source's job that holds the key checks out Polyphony at a full commit SHA and installs nothing: no package manager, no lifecycle scripts, no third-party code beside the key.
*Why:* the job holding the publish key is the one place a malicious dependency would turn into new words on the site.
*Alternatives:* `pnpm install` of the edge workspace with scripts disabled (still loads third-party code into the key's process); Wrangler's `kv` commands (an install, and no metadata-plus-value read).
