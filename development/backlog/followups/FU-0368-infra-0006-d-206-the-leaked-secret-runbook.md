---
id: FU-368
picked_up_by: "OPS-0006 and OPS-0007"
status: "open"
---

INFRA-0006 (D-206): the leaked-secret runbook (OPS-0006) and the secrets inventory (OPS-0007) say what a leaked Subject pepper means: it can't be rotated (D-142), so the response is the Owner's re-key decision, and the runbook names what must change together (every Subject's data, Fermata's Worker secret, `POLYPHONY_SUBJECT_PEPPER` and `POLYPHONY_OWNER_SUBJECT_ID`) and that the bootstrap refuses to remake a pepper once the Owner SubjectId exists.
