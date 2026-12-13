---
id: FU-495
picked_up_by: "FER-0003 PR 5 or OVT a11y run"
status: "done: FER-0003 PR 3 round 1: Turnstile runs under `trusted-types 'none'` in Chromium, so those pages keep Trusted Types (D-267)"
---

FER-0003 PR 3 (D-87): pages that carry the Turnstile widget send a CSP without `trusted-types 'none'`, because Turnstile's script writes its frame and scripts through DOM sinks with no policy of ours. Check in a real browser whether Turnstile runs under `require-trusted-types-for 'script'` with a named policy allowed, and put Trusted Types back on those pages if it does.
