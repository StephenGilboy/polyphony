---
id: ACC-0002
context: Platform
epic: ACC
title: Live regions, forms and ARIA snapshots in the testkit, with a virtual screen reader
status: done
type: platform
wave: null   # after ACC-0001
branch: story/ACC-0002-live-regions-forms
model_tier: top
paths:
  - edge/packages/a11y-testkit/**
  - edge/package.json
  - edge/pnpm-lock.yaml
  - development/backlog/followups.md
depends_on: [ACC-0001]
decisions: [D-120, D-121, D-122, D-123, D-32]
blocked_by_oq: []
acceptance:
  - "Given a page, when the a11y step runs, then its ARIA snapshot (roles, names, headings, landmarks) is compared exactly, as text, with the one committed beside the test, so a new or removed element, a changed name or a changed number fails until the snapshot is updated in the same PR, and a missing snapshot fails"
  - "Given a page with a live region, when the virtual screen reader records it, then a test can assert the exact sequence of announcements and how often they come"
  - "Given the fixture chat that streams an answer token by token, when recorded, then 'Answering' is announced once, each Tool call once, each paragraph once when complete, never a partial sentence, then 'Answer complete', and nothing more often than once a second (D-122)"
  - "Given a fixture chat that announces every token, then the testkit's chat check fails and names the chatter"
  - "Given a form, when the form audit runs, then every control has a programmatic label, grouped choices have a fieldset and legend, required is stated in text, hints and errors are tied by aria-describedby, autocomplete tokens are valid, and no submit button is disabled (D-123)"
  - "Given a form submitted with errors, with and without JavaScript, then a summary takes focus and links to each field, each field has aria-invalid and its message, the summary and each field's message are spoken when reached, and everything typed is still there"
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
- (From the approved plan.) A Worker hands the suite two more keys, `forms` (each with the Worker's pure `respond` for a refused POST) and `chats` (each with an optional stream `endpoint`), both required and possibly empty.
- The virtual screen reader is Guidepup's `@guidepup/virtual-screen-reader` 0.33.0, served same-origin to the page; the testkit's own recorder stamps each announcement with the fake clock's time and its live region.
- ARIA snapshots compare `locator.ariaSnapshot()` text with the committed file exactly (not Playwright's `toMatchAriaSnapshot`, which turns numbers into patterns). Samples therefore need fixed data: no current dates, build ids or random ids. Files are written only with `--update-snapshots`.
- Hints and errors are marked `[data-hint]` and `[data-error]`. "Announced" means what a screen reader user hears: the focused summary's name, and each field's message when the field is reached.
- A real chat's stream endpoint is served whole, so its page receives the answer as one burst; token-by-token pacing is proven on the fixture chat. Turnstile is not loaded in the gate (FU-198).
- Guidepup's virtual screen reader runs in the browser page and needs no OS screen reader; check its current version and maintenance at plan time.
- ARIA snapshots use Playwright's built-in aria snapshot assertions if they fit; the plan says.

## Out of scope
Real screen readers (ACC-0003). The chat itself (OVT-0006) and the real forms (OVT, FER stories).
