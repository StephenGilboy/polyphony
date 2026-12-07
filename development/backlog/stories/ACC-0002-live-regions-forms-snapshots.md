---
id: ACC-0002
context: Platform
epic: ACC
title: Live regions, forms and ARIA snapshots in the testkit, with a virtual screen reader
type: platform
wave: null   # after ACC-0001
branch: story/ACC-0002-live-regions-forms
model_tier: top
paths:
  - edge/packages/a11y-testkit/**
  - edge/package.json
  - edge/pnpm-lock.yaml
depends_on: [ACC-0001]
decisions: [D-120, D-121, D-122, D-123, D-32]
blocked_by_oq: []
acceptance:
  - "Given a page, when the a11y step runs, then its ARIA snapshot (roles, names, headings, landmarks) is compared with the one committed beside the test, and a difference fails until the snapshot is updated in the same PR"
  - "Given a page with a live region, when the virtual screen reader records it, then a test can assert the exact sequence of announcements and how often they come"
  - "Given the fixture chat that streams an answer token by token, when recorded, then 'Answering' is announced once, each Tool call once, each paragraph once when complete, never a partial sentence, then 'Answer complete', and nothing more often than once a second (D-122)"
  - "Given a fixture chat that announces every token, then the testkit's chat check fails and names the chatter"
  - "Given a form, when the form audit runs, then every control has a programmatic label, grouped choices have a fieldset and legend, required is stated in text, hints and errors are tied by aria-describedby, autocomplete tokens are valid, and no submit button is disabled (D-123)"
  - "Given a form submitted with errors, with and without JavaScript, then a summary takes focus and links to each field, each field has aria-invalid and its message, the messages are announced, and everything typed is still there"
  - "Given a one-time-code or password field, then pasting into it works (3.3.8)"
  - "Given the fixture forms with one defect each (no label, error only in colour, focus not moved to the summary, typed text lost, paste blocked), when the step runs, then each defect is caught by name"
tasks:
  - "ARIA snapshot per registered page, committed beside the test"
  - "virtual screen reader wrapper with an announcement recorder and helpers for 'once', 'in order' and 'not more often than'"
  - "form audit and the error-flow check, with and without JavaScript"
  - "fixture chat and fixture forms, good and broken"
---

## Intent
Make the parts of accessibility that are about what a person hears and how a form treats them testable in the gate, so the chat's announcements and every form's error flow are pinned by tests rather than hoped for.

## Notes
- Guidepup's virtual screen reader runs in the browser page and needs no OS screen reader; check its current version and maintenance at plan time.
- ARIA snapshots use Playwright's built-in aria snapshot assertions if they fit; the plan says.

## Out of scope
Real screen readers (ACC-0003). The chat itself (OVT-0006) and the real forms (OVT, FER stories).
