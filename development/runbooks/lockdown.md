# Runbook: Lockdown, the panic button

Lockdown stops everything at once: every Grant stops working, Cadence refuses every call with a token before it reaches a Motif, and Fermata issues nothing, the Owner included, until the Owner clears it with a fresh code (D-37). The Grants page keeps working throughout, so anyone can still see and revoke their own Grants.

## Where it stands

Lockdown is being built as a chain of small PRs (FER-0009, plan `development/backlog/plans/FER-0009.md`). Today Fermata reads Lockdown on every token check and every refresh (a row in its D1, D-360), but nothing sets it yet: there is no button and no terminal command. Each PR in the chain updates this page with what it adds.

## Until the button exists

1. Sign in to the Grants page through a Grants link and take the Owner's step with a code from your authenticator or a backup code. The verified page lists every Grant.
2. Revoke each Grant that may be loose, your own included. A revoked Grant's tokens stop working on their next call.
3. If a key may be loose, follow its incident page and [secret rotation](secret-rotation.md).
