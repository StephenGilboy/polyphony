---
id: FU-1053
picked_up_by: null
status: "open"
---

FU-1052's rule is text: nothing stops an agent that breaks it, and nothing notices a tunnel left open. To be planned:

1. **Ask before the command runs.** A committed agent settings file with "ask" rules for the usual tunnel programs and for a direct Worker deploy. It stops accidents only: a script or another program gets past it, and it covers only sessions that load the repo's settings.
2. **A narrower login, if an agent ever needs Stephen's Cloudflare account for a test.** Today none does: `development/runbooks/public-test.md` uses a temporary account that isn't his. Cloudflare can limit a token to chosen Workers, but only ones that already exist; creating one needs access to all of them (Cloudflare's Workers authorization docs, read 2026-12-26). So it would be an empty Worker Stephen makes once, and a token for that Worker alone.

Recommendation: 1, after the temporary account has been tried once with Stephen's OK. The PR that builds it adds the boundary (internet to a short public test) to `development/threat-model.md`, with its proof in `development/threat-proofs.toml`.
