---
group: "2026-12-06 fit review"
---

### D-26 Fermata's Grants are the OAuth library's records, not an event stream [DECIDED 2026-12-06, amends architecture's event sourcing]
`workers-oauth-provider` already stores Grants and tokens and can list and revoke them. Fermata uses that store as the state of a Grant. Fermata adds two small D1 tables: last-used per Grant (D-09) and an append-only audit log (granted, refreshed, revoked, expired, with Subject, client and Scopes) that the Owner's view and the connection page read.
*Why:* an event-sourced Grant fold beside the library's own store would be two sources of truth for the one thing that must never disagree: whether a token is still good. Event sourcing earns its keep where an entity's history is the product; here the history is an audit trail, so it is kept as one, not as the state.
