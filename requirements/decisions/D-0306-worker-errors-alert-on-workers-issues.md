---
group: "2026-12-09 Publishing the Profile (TON-0003)"
---

### D-306 Worker errors alert on Workers Issues [PROPOSED 2026-12-10; written by OPS-0004]
- The Worker errors alert is the Workers Issues notification (`workers_observability_real_time_issue`) for the whole account. It fires for each new or returning failure Issues finds in a Worker that has Issues on; OPS-0004 PR 3 switches Issues on for every Polyphony Worker.
*Why:* Issues groups uncaught exceptions, failed invocations, 5xx answers and error-level logs without an SDK, and its alert is a notification policy OpenTofu can make. A log-query Monitor (Cloudflare's other alert on logs) is dashboard-only today (FU-590).
*Alternatives:* a scheduled Worker querying Workers Logs (code to run and watch, for what Issues already does).
