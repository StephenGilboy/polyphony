---
id: FU-1078
picked_up_by: "Its own fix PR, or the next story that changes the a11y testkit"
status: "open"
---

The a11y testkit reads the stops a page declares from Playwright's ARIA snapshot, line by line (`LINE` in `edge/packages/a11y-testkit/src/browser/hear.ts`). Playwright puts a whole line in single quotes when its name holds a colon and a space, and `LINE` doesn't know that form. So a heading such as "Notes: one" is no stop to the kit, and the heading walk fails with "heard ..., which is no stop the page declares". It can't hide a fault, only report one that isn't there. FUG-0010's sample list met it on 2026-12-28 and has a comma in that title instead.

Recommendation: `ariaLines` takes off the single quotes around a line, and the doubled ones inside it, before it matches. Test it with a heading, a link and a landmark whose names hold a colon, and put the colon back in the sample's title (`listSamples`, `edge/workers/overture/test/fixtures/composed-samples.ts`).
