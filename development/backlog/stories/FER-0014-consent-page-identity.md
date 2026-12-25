---
id: FER-0014
context: Access
epic: FER
title: Consent pages say where an app's name comes from and warn when access goes to this device; Fermata checks staging's Access
status: done
type: security
wave: null
branch: story/FER-0014-consent-page-identity
model_tier: top
paths:
  - development/backlog/stories/FER-0014-consent-page-identity.md
  - development/backlog/plans/FER-0014.md
  - development/backlog/pr-notes/FER-0014.md
  - development/backlog/followups/**
  - development/backlog/readiness.md
  - GLOSSARY.md
  - edge/workers/fermata/src/**
  - edge/workers/fermata/test/**
  - edge/workers/fermata/package.json
  - edge/workers/fermata/vitest.config.ts
  - edge/workers/fermata/wrangler.jsonc
  - edge/packages/access-gate/**
  - edge/packages/counterpoint/src/index.ts
  - edge/packages/counterpoint/README.md
  - edge/packages/counterpoint/test/**
  - edge/packages/testkit/**
  - edge/packages/site-shell/README.md
  - edge/packages/site-shell/src/**
  - edge/packages/site-shell/test/**
  - edge/workers/overture/test/node/manifest.test.ts
  - edge/workers/cadence/src/**
  - edge/workers/cadence/test/access_certs.test.ts
  - edge/workers/cadence/test/domain.test.ts
  - edge/workers/cadence/package.json
  - edge/workers/mail-capture/src/**
  - edge/workers/mail-capture/test/access_certs.test.ts
  - edge/workers/mail-capture/test/store/reader.test.ts
  - edge/workers/mail-capture/package.json
  - edge/pnpm-lock.yaml
  - development/live/attack/scenarios.mjs
  - development/scripts/tests/live/**
  - development/scripts/environments/parity-allowed.json
  - development/scripts/tests/environments/unit/**
  - development/review/risk-paths.toml
  - development/threat-model.md
  - development/runbooks/staging-access.md
depends_on: [FER-0004, FER-0007, CAD-0002]
decisions: [D-34, D-46, D-123, D-255, D-261]
blocked_by_oq: []
acceptance:
  - "Given a client known by a Client ID Metadata Document, when the consent page or an Owner code page is shown, then it says the app's details come from that document's host"
  - "Given a client that registered itself, when the consent page or an Owner code page is shown, then it says the app chose its own name and nobody has checked it"
  - "Given a request whose way back is this device, when the consent page is shown, then a box before the buttons says access goes to a program on this device, that any program here could be using this app's name, and to approve only a sign-in the person just started"
  - "Given a held request whose way back is this device, when the Owner code page is shown, first or after a refused or locked code, then the same box says to enter the code only for a sign-in the person just started"
  - "Given a request whose way back is a website, when either page is shown, then there is no box"
  - "Given any request, when either page is shown, then the app's name, the line on where its name comes from, the host access goes to, the Scopes and the words that start with 'Didn't start this?' are there, box or no box"
  - "Given a request whose way back is this device, when it is approved, then it completes as before: the pages warn and never block"
  - "Given staging, when a request carries a valid Access assertion, then Fermata answers it as before"
  - "Given staging without its Access settings, when Fermata starts, then it refuses to serve and names the settings only"
  - "Given local or production, when a request arrives, then Fermata asks for no assertion and fetches no certs"
security:
  - "Given a program on this device borrowing a known app's Client ID Metadata Document with a loopback redirect on any port, when the person reaches the consent page, then the box is shown"
  - "Given a self-registered client named after a known app or its website, when either page is shown, then the page still says nobody has checked the name"
  - "Given a client id URL with user info, a port, a look-alike Unicode host or a long path, when its host is shown, then only the ASCII host and any port appear, as plain text"
  - "Given a loopback way back written as localhost, a name under localhost, 127.0.0.0/8, ::1, an IPv4-mapped loopback address or an unspecified address, or one that can't be read, when either page is shown, then the box is shown"
  - "Given staging and an assertion that is missing, forged, expired, or for another audience or team, when any path is asked, then Fermata answers one 403 before it routes, reads, counts or writes anything"
  - "Given staging and the team's certs can't be fetched, when a request arrives, then it is refused"
  - "Given certs a staging Worker has held for the maximum age, when a request arrives, then they are fetched again before any assertion is checked, and if they can't be, it is refused"
  - "Given a refused assertion, then no log line or answer holds it, any part of it or the identity in it"
tasks:
  - say where the app's name comes from and warn on a way back to this device, on every consent and Owner code page
  - move the Access gate, which Cadence and the mail capture each copy, into one package and the rule for its two settings into Counterpoint, with no change in behaviour
  - bound how long the shared gate holds the team's certs, hold only a key list, and count every fetch towards the interval
  - give Fermata the gate on staging
---

## Intent
A person approving an app should know two things the pages leave out today: how far the app's name can be trusted, and that access is about to go to whatever program is listening on their own device. And Fermata should check for itself that a staging request came through Cloudflare Access, as Cadence and the mail capture already do.

## Interface
Option B on the design board, in words:

| Case | Line under the app's name |
| --- | --- |
| Client ID Metadata Document | This app's details come from **\<host\>**. Check that it's the app you meant. |
| Registered itself | This app chose its own name, and nobody has checked it. |

The box, only when the way back is this device:
- Consent page: "**Approving sends access to a program on this device.** Any program here could be using this app's name. Approve only if you started this sign-in yourself, just now."
- Owner code page: "**The code sends access to a program on this device.** Any program here could be using this app's name. Enter the code only if you started this sign-in yourself, just now."

## Notes
- From FER-0006's findings 2 and 3 (FU-731, FU-732). MCP 2026-07-28 asks for the warning (SHOULD) and the redirect host (MUST, met already).
- No page says a name is proven. A metadata document proves only which website it came from.
- Local coding agents use a loopback way back every day, so the words stay calm and nothing is blocked.
- The Owner picked option B on 2026-12-22. Option A was the same words without the box; option C added a tick before Approve works.

## Out of scope
- Plain words for each Scope (FU-490).
- Where a name comes from on the Grants page (FU-902), and Overture's own Access check (FU-903).
- Allowlists of known apps, software attestation, and blocking any client.
