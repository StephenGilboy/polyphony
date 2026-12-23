# Runbook: Lockdown, the panic button

Lockdown stops everything at once: every Grant stops working, Cadence refuses every call with a token before it reaches a Motif, and Fermata issues nothing, the Owner included, until the Owner clears it with a fresh code (D-37). The Grants page keeps working throughout, so anyone can still see and revoke their own Grants.

## Where it stands

Lockdown is built (FER-0009, D-360). Fermata reads it on every token check and every refresh, refuses every route that issues while it is on, revokes every Grant after a press on the Grants page, and mails the Owner about every switch, web or terminal. There are two ways to switch it: the Grants page (below) and, when that page can't be reached, `lockdown.sh` from your terminal. The Grants-page path was drilled on staging on 2026-12-16: on and cleared about a minute apart, both emails arrived, and the Owner's Grant showed "Revoked by the site owner".

## Press the panic button

1. Sign in to the Grants page through a Grants link and take the Owner's step with a code from your authenticator or a backup code.
2. The verified page shows "Lockdown" first. Enter one more fresh code and press the button. The press ends every Pending owner hold and every unused OAuth Sign-in link in the same write.
3. Fermata then revokes every Grant, your own included, and mails you that Lockdown is on. Reload the page: within a minute every Grant shows "Revoked by the site owner". Revoked Grants stay listed, as a record; they are not removed. Revoke by hand any that still show as live.
4. If a key may be loose, follow its incident page and [secret rotation](secret-rotation.md).

To clear, take the Owner's step again and use the same section with a fresh code. A press when Lockdown is already on, or a clear when it is off, spends no code and says so.

## From the terminal

Use this when the Grants page can't be reached, or your authenticator and backup codes are gone. Holding the Cloudflare account is the factor, so no Owner code is asked (D-36). You need the repository with `pnpm install` run in `edge/`, a wrangler login (or `CLOUDFLARE_API_TOKEN`) that can write the environment's D1, and `gh` logged in so the script can read the environment's `POLYPHONY_OWNER_SUBJECT_ID` (or set that variable yourself).

Owner:

```sh
development/scripts/lockdown/lockdown.sh on production
```

It refuses on CI and without a terminal, checks the SubjectId's shape before it builds any SQL, then sends one SQL text with `wrangler d1 execute polyphony-fermata-production --remote`: the Lockdown row, its Audit entry and, for `on`, the end of every Pending owner hold and unused OAuth Sign-in link. It prints the newest Lockdown row after. If wrangler refuses (for example Lockdown is already on), it says Lockdown is unchanged. D1's documentation doesn't say whether a multi-statement `--command` runs as one transaction, so the Lockdown row goes first: if a later statement fails, the switch itself still stands (and while Lockdown is on, the gate refuses holds and Sign-in links anyway). The row printed after tells you which state you are in; run it again only if that row isn't the state you asked for.

A terminal press does not revoke Grants: the cutoff already refuses every one of them. Once the Grants page can be reached, revoke what it lists so each ends as a record. The hourly cron mails you about the switch.

To clear, run it with `off` once the cause is fixed. Use `staging` in place of `production` to try it on staging first.

## After a Lockdown

- Wait a minute after the press before you judge what changed or restore any data: new calls are refused at once, but a change that had already started can take about 30 seconds from its start to finish (D-404).
- Rotate Cadence's claim signing key before you clear (D-37): see [a compromised claim or publish key](incidents/compromised-claim-or-publish-key.md). This is a step by hand until FU-729.
- Everyone reconnects after the clear: every Grant made before the press stays refused, so each client signs in again and makes a new one.

## What people see during Lockdown

- Cadence answers every call with a token 503 "lockdown".
- Fermata answers `/oauth/authorize`, `/oauth/owner-grant` and an OAuth Sign-in link with a "Sign-ins are paused" page, and `/oauth/token` and `/oauth/register` with `{"error":"locked"}`, all 503 with Retry-After. The gate looks at the route, not the method, so a browser's OPTIONS preflight to `/oauth/token` or `/oauth/register` gets the same 503 without CORS headers: a browser-based client sees a CORS failure rather than the JSON.
- The metadata, the Grants page and a Grants link still answer, so anyone can see and revoke their own Grants.
