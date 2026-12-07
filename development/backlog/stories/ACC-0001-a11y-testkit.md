---
id: ACC-0001
context: Platform
epic: ACC
title: The a11y testkit and the gate's a11y step - axe matrix, keyboard walk, reflow, targets, motion, contrast table
type: platform
wave: 2   # can start now: PLAT-0002 has merged
branch: story/ACC-0001-a11y-testkit
model_tier: top
paths:
  - edge/packages/a11y-testkit/**
  - edge/package.json
  - edge/pnpm-lock.yaml
  - edge/pnpm-workspace.yaml
  - development/scripts/check.sh
  - development/scripts/tests/gate/gate.test.sh
  - development/scripts/lib/tools.sh
depends_on: [PLAT-0002]
decisions: [D-120, D-121, D-124, D-86, D-88, D-30, D-32, D-35, D-45, D-47]
blocked_by_oq: []
acceptance:
  - "Given a Worker that exports a page registry (each page's path, name and one or more sample page models), when the a11y step runs, then every registered page is served from the Worker's own render functions and checked; a page served as HTML but missing from the registry fails the step"
  - "Given a page, when axe runs, then it runs the wcag2a, wcag2aa, wcag21a, wcag21aa and wcag22aa rules in light and dark, at 320 and 1280 CSS px, for every accent in the set, then once each under forced-colors active and prefers-reduced-motion reduce, and any violation fails with the page, mode, rule, selector and help link"
  - "Given a page, when the keyboard walk runs, then Tab reaches every interactive element in DOM order with a skip link first, Shift+Tab walks back to the start, no element has a positive tabindex, and focus never gets stuck"
  - "Given each focus stop, then the focus indicator is visible, matches the focus token's shape (at least 2 px, at least 3:1 against what it surrounds), and the focused element is not covered by any other element (2.4.11)"
  - "Given text spacing overridden as WCAG 1.4.12 allows, or text zoomed to 200%, then no text is clipped, overlaps or needs sideways scrolling at 320 px"
  - "Given every interactive target, then it is at least 44 by 44 CSS px or is a link inside a sentence (D-88, 2.5.8's inline exception)"
  - "Given prefers-reduced-motion reduce, then the page runs no animation or transition"
  - "Given a token stylesheet and its contrast table, then every pairing is checked in light and dark for every accent (text 4.5:1, large text and non-text 3:1, focus indicator 3:1 against both neighbours), and a colour token used in the stylesheet with no row fails"
  - "Given rendered HTML from a page model, when html-validate runs with its accessibility rules, then a missing label, duplicate id, skipped heading level, missing lang or invalid ARIA fails, without a browser"
  - "Given the testkit's fixture pages, each with one known defect (missing label, low contrast, focus trap, hidden focus ring, sticky header covering focus, small target, animation under reduced motion, clipped text under text spacing, unregistered page), when the step runs against them, then each defect is caught by name; and the clean fixture passes"
  - "check.sh gains an a11y step that runs offline after the tools step, so CI runs it through the existing check workflow with no workflow change; the tools step installs the pinned Playwright browsers; Chromium runs the whole matrix, and Firefox and WebKit run it without the accent axis, in parallel workers inside the same step"
  - "Each run saves screenshots of every page in light, dark, phone width, forced colours and 200% text, and the axe report, as a CI artifact the Reviewer reads (D-125)"
  - "No axe or html-validate rule is disabled anywhere, and a test fails if the testkit's configuration disables one"
security:
  - "Given a pull request from a fork, when the a11y jobs run, then they run with a read-only token and no secrets, like the gate (D-15)"
  - "Given the a11y step, then it runs inside the gate's offline network namespace in CI, so a page or test that tries to fetch anything fails"
  - "Given the testkit's dependencies (Playwright, axe-core, html-validate), when added, then each is pinned exactly, checked against current advisories, and fetches nothing at test time"
  - "Given a production build of any Worker, when it is inspected, then the testkit, fixtures and page registry samples are absent"
tasks:
  - "edge/packages/a11y-testkit: page registry type, Playwright fixtures, the axe matrix, keyboard walk, focus checks, text spacing and zoom, target size, motion check"
  - "contrast library and table generator from a token stylesheet; html-validate wrapper for render-function output"
  - "fixture pages, one per defect, plus a clean one"
  - "gate step and tools step browsers"
  - "screenshot and report artifact"
---

## Intent
Give every story that builds a page or view one tested, shared way to prove D-120's bar in the gate, so accessibility is checked on every change the same way locally and in CI, and nobody writes their own half of it.

## Interface
`import { pageRegistry } from "<worker>/src/domain/pages"`; `a11y.check(worker, registry, options)` in a Playwright test; `contrastTable(tokensCss)` and `checkMarkup(html)` for Vitest. Exact shapes are the plan's.

## Notes
- axe-core's rule tags and the current WCAG 2.2 rule list are checked against Deque's release notes for the pinned version at plan time.
- The gate runs suites offline (PLAT-0002): browsers are installed in the tools step and nothing in the step fetches.
- The check workflow has a 30-minute limit; the plan measures the step and, if three engines in one step don't fit, proposes a separate job (which then needs ordering against INFRA-0004, which owns `.github/workflows/**`).
- The Motif template's view wiring is MUI-0001's, which depends on this story.
- The focus token's shape follows D-124; the look is Stephen's pick from the design board.

## Out of scope
Live regions, forms, ARIA snapshots and the virtual screen reader (ACC-0002). Real screen readers (ACC-0003). Deployed environments (ACC-0004). Any real page (OVT, FER, MUI, FUG stories).
