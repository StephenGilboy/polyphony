---
id: FU-377
picked_up_by: "OVT-0001, the FER and FUG page stories OVT-0001 serves its page but leaves this to Stephen's answer on its PR (Q2: a separate chore PR right after it merges, or nightly until OVT-0007)."
status: "open"
---

ACC-0003: each Worker with pages adds a `screen-readers` script (`playwright test -c playwright.readers.config.ts`, with a `*.sr.ts` file calling `screenReaderSuite(site)` from `@polyphony/a11y-testkit/browser` and a config of `screenReaderConfig()`), so VoiceOver and NVDA hear its pages on pull requests and nightly. Today only the testkit's fixture site is heard.
