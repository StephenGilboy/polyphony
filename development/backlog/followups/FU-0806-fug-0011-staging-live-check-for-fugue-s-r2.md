---
id: FU-806
picked_up_by: "A later story"
status: "open"
---

FUG-0011 (plan, 2026-12-20): FU-360's staging live check that the first publish's create-only swap (`If-None-Match: *`) and the `etagMatches` swap refuse on remote R2 as in the local runtime needs an Owner test Grant, which the nightly run doesn't hold. Add it when the live checks gain an Owner test Grant, publishing only under the `synthetic-` slug prefix, on staging only.
