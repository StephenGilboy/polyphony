---
id: FU-873
picked_up_by: "ACC"
status: "open"
---

The a11y testkit's virtual reader check reports a heading or section that is there as "no stop the page declares" when its name holds a colon, such as "Built here: Example Project". Playwright then writes the whole snapshot line in single quotes (`- 'region "Built here: Example Project"':`), and `ariaLines` in `edge/packages/a11y-testkit/src/browser/hear.ts` skips such a line. Read the quoted form too (a doubled `''` inside it is one quote), with a unit test. OVT-0011's sample home Page uses "Built here" until then; no other sample has such a heading.
