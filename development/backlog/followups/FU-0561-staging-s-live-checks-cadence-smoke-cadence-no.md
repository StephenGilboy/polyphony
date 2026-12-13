---
id: FU-561
picked_up_by: "`fix(FU-561)`"
status: "closed: `fix(FU-561)` fetches with `redirect: \"manual\"` and accepts only 200; each Worker's workerd tests call the real `fetchTeamCerts` through Miniflare's `outboundService` (the testkit's `accessCertsOutbound`)"
---

Staging's live checks (`cadence.smoke`, `cadence.no-oracle` and three `mail-capture.*` checks, failing since #84) caught that neither Access gate ever verified an assertion: `fetchTeamCerts` in `edge/workers/cadence/src/shell/access_gate.ts` and `edge/workers/mail-capture/src/shell/access_gate.ts` fetched the team's certs with `redirect: "error"`, which workerd (1.20261201.1) refuses with a TypeError unless the `fetch_redirect_error` compatibility flag is on, so every request got 403 (`access:certs` in Cadence, `forbidden` in the capture store). The gap: every unit test injected a fake `fetchCerts`, so the real fetch never ran in a test. Fetch with `redirect: "manual"`, accept only 200 (a 3xx is refused, not followed), and test the real `fetchTeamCerts` in workerd.
