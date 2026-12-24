---
id: FU-531
picked_up_by: "Stephen (the runbook's first-time order), then the build thread"
status: "done (staging's drift run of 2026-12-23 plans no change, `mail-capture.ci-takes-once` passes live, and on 2026-12-23 public DNS shows the apex's MX and SPF as Cloudflare's alone)"
---

INFRA-0007 PR 4: the capture routing rule is made only once the account lists `polyphony-mail-capture-staging`, so it appears on the second staging run after PR 4 merges (the first deploys the Worker); the scheduled drift check shows it pending until then. Close once a staging run has made it, the runbook's before-and-after apex MX/SPF check has passed, and `mail-capture.ci-takes-once` passes live.
