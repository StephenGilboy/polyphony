---
group: "2026-12-06 hardening"
---

### D-40 Open-source hygiene [DECIDED 2026-12-06 by Stephen; mechanics PROPOSED]
- `SECURITY.md`: report vulnerabilities through GitHub private vulnerability reporting, not issues; what's in scope; a response-time goal; no bounty.
- Every GitHub Action pinned to a full commit SHA (already in PLAT-0002); workflows default to read-only permissions.
- Dependabot opens weekly update PRs for Cargo, npm and GitHub Actions, keeping exact pins. Updates go through the gate and review like any change; nothing auto-merges.
- Stephen turns on, in repo settings: private vulnerability reporting, secret scanning with push protection, branch protection on `main` (PRs only, gate required, no force pushes). These are HUMAN items in PLAT-0005.
*Why:* a public repo is a public attack surface (B8); the cheapest controls are the platform's own.
