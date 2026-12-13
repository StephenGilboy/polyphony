---
id: FU-541
picked_up_by: "INFRA-0007"
status: "closed: INFRA-0007's `admit` lets in only CI's client id (`edge/workers/mail-capture/test/domain/reader.test.ts` refuses the agents' token), and INFRA-0008's acceptance 1 run (2026-12-12) saw staging's reader answer the agents' real token 403"
---

INFRA-0008: INFRA-0007's capture reader must refuse a service-token identity other than CI's (the agents' token is in no output, so the test uses a made-up client id).
