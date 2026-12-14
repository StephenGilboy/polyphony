---
id: FU-691
picked_up_by: "`fix(FU-691)`"
status: "done: `fix(FU-691)` asks the page whether its own handlers prevented the submit, waits for the navigation of one that wasn't (up to `SUBMIT_LIMIT_MS`), and checks in place only a prevented one"
---

a11y testkit (Dec 13): Fermata's Firefox scenario "/oauth/grants form: error flow" fails in busy full a11y runs (JavaScript case only: summary-focus, summary-link, invalid, message, summary-spoken) and passes 30/30 alone. Likely cause, not yet confirmed: `checkFormFlow` judges the submit answered on the page when Firefox starts the POST navigation more than `SUBMIT_GRACE_MS` (250 ms) after the click (`edge/packages/a11y-testkit/src/browser/sound.ts` near 279 and 349), so the checks run on the original page. Fix: after the grace with no navigation, keep watching for one up to `SUBMIT_LIMIT_MS` before judging on-page (or when the form has no on-page script), rather than raising the figure; test with a delayed navigation.
