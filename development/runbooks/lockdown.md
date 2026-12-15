# Runbook: Lockdown, the panic button

Lockdown stops everything at once: every Grant stops working, Cadence refuses every call with a token before it reaches a Motif, and Fermata issues nothing, the Owner included, until the Owner clears it with a fresh code (D-37). The Grants page keeps working throughout, so anyone can still see and revoke their own Grants.

## Where it stands

Lockdown is being built as a chain of small PRs (FER-0009, plan `development/backlog/plans/FER-0009.md`). Fermata reads Lockdown on every token check and every refresh (a row in its D1, D-360), refuses every route that issues while it is on, and the Owner's verified Grants page has the panic button and the clear. Revoking every Grant on a press, the mail about a press or a clear, and the terminal command come in the next PRs of the chain. Each PR updates this page with what it adds.

## Press the panic button

1. Sign in to the Grants page through a Grants link and take the Owner's step with a code from your authenticator or a backup code.
2. The verified page shows "Lockdown" first. Enter one more fresh code and press the button. The press ends every Pending owner hold and every unused OAuth Sign-in link in the same write.
3. Until revoke-all lands, revoke each Grant that may be loose from the same page, your own included. A revoked Grant's tokens stop working on their next call.
4. If a key may be loose, follow its incident page and [secret rotation](secret-rotation.md).

To clear, take the Owner's step again and use the same section with a fresh code. A press when Lockdown is already on, or a clear when it is off, spends no code and says so.

## What people see during Lockdown

- Cadence answers every call with a token 503 "lockdown".
- Fermata answers `/oauth/authorize`, `/oauth/owner-grant` and an OAuth Sign-in link with a "Sign-ins are paused" page, and `/oauth/token` and `/oauth/register` with `{"error":"locked"}`, all 503 with Retry-After. The gate looks at the route, not the method, so a browser's OPTIONS preflight to `/oauth/token` or `/oauth/register` gets the same 503 without CORS headers: a browser-based client sees a CORS failure rather than the JSON.
- The metadata, the Grants page and a Grants link still answer, so anyone can see and revoke their own Grants.
