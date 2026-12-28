# Production launch (CAD-0005)

The first public release: Fermata, Tonic, Overture's legal pages and Cadence go to production through the normal deploy pipeline. Release message: **"Just Be Simple"**.

This PR's push run is the launch run. Nothing deploys to production before the Owner approves it at `production-gate`.

## Before approving

Each line is the Owner's, unless it says an agent does it.

1. **FER-0006's blocking findings are closed** (the security review's report), or accepted in a decision.
2. **The legal pages are read on staging** (`/privacy`, `/terms`, OVT-0009's Q1 to Q6). Production serves the same text.
3. **Production's deploy config is set** (`deploy.md`): `POLYPHONY_MCP_SERVER_NAME` (`stephen-gilboy`; staging keeps `polyphony-staging`), `POLYPHONY_TONIC_FRAME` and `POLYPHONY_OVERTURE_SITE` (FU-480), in the bootstrap config's `variables.production`, written by a bootstrap run; and the private settings (D-428), stored from your own file by `development/scripts/deploy/private-config.sh` (`deploy.md`, "The private settings"). Values are never in the repo. A run without one refuses at its start, naming it.
4. **The bootstrap has run** after the config change, and production's Owner TOTP secret is enrolled in your authenticator (it was shown once).
5. **Production's sign-in mail is onboarded**: `bootstrap.sh --config <file> --onboard-production-mail` (`bootstrap.md`), and it said your MX, SPF and DMARC are unchanged.
6. **Read the run's plan** in the `production-plan` job's summary: the changes are what you expect (on the first launch run, at most the host record, the Turnstile widget and anything an earlier infra run didn't apply).

Then approve the run at `production-gate`, with "Just Be Simple" as the approval comment.

## What the run checks

- At its start: every deploy config variable the released Workers need is set and well-formed.
- Before any apply: the plan matches the one shown (the digest); the host keeps a proxied record, and the sign-in sender is onboarded for Email Sending (public DNS).
- Before any Worker: Fermata's D1 migrations, and the storage check on D1.
- After the deploy, the live checks' unauthenticated subset, with no credential:
  - Cadence's and Fermata's metadata are served, naming this host's `/mcp` and `/oauth`, https only;
  - `/mcp` without a token answers 401 with a Bearer challenge naming the metadata;
  - `/mcpx`, `/oauthx` and `/MCP` are never served or redirected;
  - `/privacy`, `/terms`, their `.md` twins and a page shell asset answer 200;
  - `/` and `/connect` are not served (they wait for OVT-0007);
  - every production route answers below 500, and no workers.dev or preview URL answers.

  What they don't prove: anything that needs a token (`serverInfo`, Tools, sign-in). The steps below cover that.

## After the deploy (the Owner's human steps)

1. Connect an MCP client to `https://<host>/mcp`. It should show the server as `stephen-gilboy`.
2. Sign in through the emailed link, then release the Owner Grant with a TOTP code (`owner-sign-in.md`).
3. Call a Tonic Tool. With an empty Profile (the Owner's choice at launch), Tonic answers Unavailable and the agent shows Cadence's "The tool failed." until the first Profile is published through Tonic's Owner Tools (TON-0007; a clear "nothing published yet" answer is FU-747).
4. Make backup codes on the Grants page (`/oauth/grants`, "Backup codes") and keep them offline. In a new private window, enter a code from your authenticator, then the code we mail you (`owner-sign-in.md`, "When the mailed code doesn't arrive").
5. Turn Lockdown on and off once from the Grants page (`lockdown.md`), and check both alert emails arrive.

Record each step's result in the PR notes' "Production launch" section.

## Rollback

1. **Lockdown first** if anything is exposed: every Grant stops working and new ones are refused until it is cleared. Use the terminal command, which needs no authenticator or backup code (`lockdown.md`, "From the terminal").
2. Then put the last good commit through the pipeline (revert on `main`; the next push run re-deploys it after its own approval). If that takes back a part of CTR-0011, go one step at a time: `deploy.md`, "Claims for one call", "Going back".
3. If production must serve nothing: put `cadence`, `fermata` and `motif-tonic` back on `development/scripts/deploy/staging-only.json` and `overture` on `held.json`. A production run doesn't delete a deployed Worker, so also take their routes off in the same PR or delete the Workers by name through the guard, recorded in the PR.
