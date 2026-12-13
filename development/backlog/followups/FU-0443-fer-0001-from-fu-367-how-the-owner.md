---
id: FU-443
picked_up_by: "FER-0005 or an OPS runbook"
status: "open"
---

FER-0001 (from FU-367): how the Owner's email can change after the bootstrap. Fermata can derive the new SubjectId, but the Owner's Private data and Grants are keyed by the old one, and the bootstrap never holds an existing pepper. Decide a runbook (or a Fermata Owner action) that moves the Owner SubjectId and its data together.
