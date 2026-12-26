---
id: FU-1041
picked_up_by: "Its own fix PR"
status: "done: #677"
---

In the live runs of the chat's evals (OVT-0014) the judge gave every control of a question the same verdict, whatever the text said, so nothing it said counted. The same questions put to a 4-bit copy of the same model's published weights come out right, so the likely fault is in how the judge is asked: with Workers AI's JSON mode (`response_format`), which another model id serves. Ask without it. The judge's instructions already give the shape, and our own code already refuses any other.

Confirmed on 2026-12-26: the Owner ran the controls alone on the hosted model without JSON mode, at 0d86ebc8, and all 12 passed.
