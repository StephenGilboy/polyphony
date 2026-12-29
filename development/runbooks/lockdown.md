# Runbook: Lockdown, the panic button

**In a hurry? Go to [From the terminal](#from-the-terminal).** It needs no authenticator or backup code, so it is the way that always comes first.

Lockdown stops everything at once: every Grant stops working, Cadence refuses every call with a token before it reaches a Motif, and Fermata issues nothing, the Owner included, until the Owner clears it (D-37). The Grants page keeps working throughout, so anyone can still see and revoke their own Grants.

**Did an email say that Lockdown was turned on, and you didn't do it?** If a deploy has just restored Fermata's database, that was the deploy: compare the times, as in [after Fermata's database came back](restore.md#after-fermatas-database-came-back). Otherwise someone else did, and you go on here.

## From the terminal

Start here. Holding the Cloudflare account is the factor, so no Owner code is asked (D-36), and the Grants page doesn't have to be reachable.

Owner: on your Mac, in the repository's folder, run:

```sh
development/scripts/lockdown/lockdown.sh on production
```

**It worked** if it ends with "Lockdown on production now reads:" and a row whose state is `on`.

**If it stops instead**, it says why:

| It says | Do this |
| --- | --- |
| `lockdown turns on and off in turn` | Lockdown is already on. Carry on with the next step. The last line then says `wrangler refused; Lockdown on production is unchanged`: that is not a failure. |
| `no wrangler at ...` | Run `pnpm install` in `edge/`, then run it again. |
| It asks you to sign in to Cloudflare | Sign in, then run it again if it stopped. This is Cloudflare's own sign-in, not an Owner code. |
| It asks which account | Choose the Cloudflare account that runs Polyphony. |
| `Couldn't find a D1 DB`, and that you can create one | That was the wrong account. Don't create a database. Run it again and choose another account. |
| `couldn't read the production environment's POLYPHONY_OWNER_SUBJECT_ID with gh` | Sign in with `gh auth login`, then run it again. Or set that variable yourself, if you have its value. |
| `POLYPHONY_OWNER_SUBJECT_ID is not 43 base64url characters` | Nothing was sent. If you set that variable yourself, run `unset POLYPHONY_OWNER_SUBJECT_ID` so `gh` reads it, then run it again. If you didn't, correct the environment's variable in GitHub. |
| An error after `Lockdown on production now reads:` | Lockdown was accepted, and only the check afterwards failed. Run it again to confirm: `lockdown turns on and off in turn` means it is on. |
| `run this in a terminal` or `refusing to run on CI` | Run it yourself in a terminal window, not through a script or an agent. |
| `wrangler refused`, for any other reason | Read wrangler's error above that line and run it again. If Lockdown did go on, the second run says `lockdown turns on and off in turn`. |

What it needs on your Mac: this repository with `pnpm install` run in `edge/`; a wrangler login (or `CLOUDFLARE_API_TOKEN`) that can write the environment's D1; and `gh` logged in, to read the environment's `POLYPHONY_OWNER_SUBJECT_ID` (or that variable set). If you don't trust that Mac, use any clean computer with the same things on it. It needs the internet, Cloudflare and, unless the variable is set, GitHub.

**What it doesn't do:**

- It doesn't secure your inbox, your authenticator, or your Cloudflare and GitHub accounts. Do those next: [the Owner's inbox or authenticator compromised](incidents/owner-inbox-or-authenticator-compromised.md).
- It doesn't sign anyone out of the Grants page, and that page can clear Lockdown with an Owner code. Until your inbox and codes are safe, check that Lockdown is still on: run the command again, and `lockdown turns on and off in turn` means it is. If it had been cleared, the run turns it back on.
  It also ends for good any request for a new authenticator or new backup codes that waits for a mailed code; one you make after it works (FER-0019). It does end every sign-in to your own pages, and everything waiting there for a code, for good: none of them works again after you clear it (FER-0013). Signing in to those pages again takes a new code once Lockdown is off.
- It doesn't mark each Grant as revoked. None of them works any more, but the Grants page still lists them as active. Once you can reach the page, revoke what it lists so each ends as a record.
- It doesn't email you at once. The hourly cron does, so no email yet doesn't mean it failed.
- It covers one environment. Run it again with `staging` in place of `production` if staging is affected too.
- It doesn't take the public pages down; it closes the chat and every connection.
- It doesn't undo what was already done, and a change that had already started can take about 30 seconds to finish (D-404).

To clear, once the cause is fixed and the claim key is rotated ([below](#after-a-lockdown)), run it with `off`. That needs no Owner code either.

How it works: it refuses on CI and without a terminal, checks the SubjectId's shape before it builds any SQL, then sends one SQL text with `wrangler d1 execute polyphony-fermata-production --remote`: the Lockdown row, its Audit entry and, for `on`, the end of every Pending owner hold and unused OAuth Sign-in link. It prints the newest Lockdown row after. D1's documentation doesn't say whether a multi-statement `--command` runs as one transaction, so the Lockdown row goes first: if a later statement fails, the script says "unchanged" but the switch itself may stand (and while Lockdown is on, the gate refuses holds and Sign-in links anyway). Running it again tells you which.

## Press the panic button on the Grants page

The other way, when you have a code that works and the page answers. It also revokes every Grant as a record and emails you at once. If any step here doesn't work, use the terminal instead.

1. Sign in to the Grants page through a Grants link and take the Owner's step with a code from your authenticator or a backup code.
2. The verified page shows "Lockdown" first. Enter one more fresh code and press the button. The press ends every Pending owner hold and every unused OAuth Sign-in link in the same write.
3. Fermata then revokes every Grant, your own included, and mails you that Lockdown is on. Reload the page: within a minute every Grant shows "Revoked by the site owner". Revoked Grants stay listed, as a record; they are not removed. Revoke by hand any that still show as live.
4. If a key may be loose, follow its incident page and [secret rotation](secret-rotation.md).

To clear, take the Owner's step again and use the same section with a fresh code. A press when Lockdown is already on, or a clear when it is off, spends no code and says so.

## After a Lockdown

- Wait a minute after the press before you judge what changed or restore any data: new calls are refused at once, but a change that had already started can take about 30 seconds from its start to finish (D-404).
- Rotate Cadence's claim signing key before you clear (D-37): see [a compromised claim or publish key](incidents/compromised-claim-or-publish-key.md). This is a step by hand until FU-729.
- Everyone reconnects after the clear: every Grant made before the press stays refused, so each client signs in again and makes a new one.

## What people see during Lockdown

- Cadence answers every call with a token 503 "lockdown".
- Fermata answers `/oauth/authorize`, `/oauth/owner-grant` and an OAuth Sign-in link with a "Sign-ins are paused" page, and `/oauth/token` and `/oauth/register` with `{"error":"locked"}`, all 503 with Retry-After. The gate looks at the route, not the method, so a browser's OPTIONS preflight to `/oauth/token` or `/oauth/register` gets the same 503 without CORS headers: a browser-based client sees a CORS failure rather than the JSON.
- The metadata, the Grants page and a Grants link still answer, so anyone can see and revoke their own Grants.

## Where it stands

Lockdown is built (FER-0009, D-360). Fermata reads it on every token check and every refresh, refuses every route that issues while it is on, revokes every Grant after a press on the Grants page, and mails the Owner about every switch, web or terminal. There are two ways to switch it: `lockdown.sh` from your terminal, which needs no Owner code, and the Grants page, which needs one. The Grants-page path was drilled on staging on 2026-12-16: on and cleared about a minute apart, both emails arrived, and the Owner's Grant showed "Revoked by the site owner". The terminal path is tested against stand-ins for wrangler and `gh` and Fermata's real database rules, but no run against staging is recorded yet, so try it there once before you need it.
