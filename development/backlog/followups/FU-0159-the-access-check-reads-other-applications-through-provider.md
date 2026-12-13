---
id: FU-159
picked_up_by: "The next change to `development/scripts/infra/lib/access-assert.mjs`, or a provider bump"
status: "open"
---

The Access check reads other applications through provider 5.30.0, whose application view of a policy has no `service_token_tag` selector; reusable policies are read in full, but an application-only (inline) policy that admits by tag can't be seen and is only reported. Read `/accounts/<id>/access/apps` through the API (like `zone-facts.mjs` reads Page Rules), or move to a provider version that exposes it.
