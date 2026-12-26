---
id: FU-1041
picked_up_by: "Its own fix PR"
status: "done: this PR"
---

In the live runs of the chat's evals (OVT-0014) the judge gave every control of a question the same verdict, whatever the text said, so nothing it said counted. The same questions put to the published weights of the same model come out right, so the fault is in how the judge is asked: with Workers AI's JSON mode (`response_format`), which another model id serves. Ask without it. The judge's instructions already give the shape, and our own code already refuses any other.
