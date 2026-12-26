---
id: FU-1053
picked_up_by: null
status: "open"
---

FU-1052's rule is text: nothing stops an agent that breaks it, and nothing notices a public test left open. Two small additions, to be planned together:

1. **Ask before the command runs.** A committed agent settings file with "ask" rules for the usual tunnel programs and for a direct Worker deploy. It stops accidents only: a script or another program gets past it, and it covers only sessions that load the repo's settings.
2. **Notice a leftover.** The scheduled drift check lists the account's Workers and fails on one whose name starts with `public-test-`. It sees only that account and only tests named as the runbook says, never a tunnel. Check first that the drift check's read-only token may list Workers; a wider token needs the Owner's bootstrap.

Recommendation: 2 first, since a forgotten address is likelier than a refused rule. The PR that builds either adds the boundary (internet to a short public test) to `development/threat-model.md` with its proof in `development/threat-proofs.toml`.
