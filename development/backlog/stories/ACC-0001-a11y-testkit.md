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
  - development/scripts/lib/browsers.table
  - edge/.oxlintrc.json
  - development/backlog/followups.md
  - .github/workflows/check.yml
depends_on: [PLAT-0002, INFRA-0002]
decisions: [D-120, D-121, D-124, D-86, D-88, D-30, D-32, D-35, D-45, D-47]
blocked_by_oq: []
acceptance:
  - "Given a Worker that exports a page registry (each entry's path, kind (page or view), title and one or more sample page models), when the a11y step runs, then every entry reaches the browser through Playwright request routing from the Worker's own render functions and headers module, with nothing listening on a port, and is checked; a path in the Worker's HTML route list that is missing from the registry, or a same-origin link to an unregistered HTML path, fails the step as unregistered page"
  - "Given the registry, then every page's rendered title is unique across all page samples and contains the page's h1 text, and every page and view declares lang"
  - "Given a page, when axe runs, then it runs the wcag2a, wcag2aa, wcag21a, wcag21aa and wcag22aa rules in light and dark, at 320 and 1280 CSS px, for every accent in the set, then once each under forced-colors active and prefers-reduced-motion reduce and, in Chromium, prefers-contrast more, plus the best-practice rules on pages, and any violation fails with the page, mode, rule, selector and help link"
  - "Given a page, when the keyboard walk runs, then Tab reaches every interactive element in DOM order, with a skip link first on a page (not in a view), Shift+Tab walks back to the start, no element has a positive tabindex, and focus never gets stuck"
  - "Given each focus stop, then the focus indicator is visible, meets 2.4.13 (an area at least a 2 px perimeter, at least 3:1 between the same pixels focused and unfocused) and 1.4.11 (at least 3:1 against its neighbours), and the focused element is not covered by any other element (2.4.11)"
  - "Given text spacing overridden as WCAG 1.4.12 allows, at 320 and 1280 px, or text at 200% at 1280 px, then no text is clipped or overlaps"
  - "Given 320 px, then nothing scrolls sideways except a code block, which is focusable and named"
  - "Given every interactive target, then it is at least 44 by 44 CSS px or is a link inside a sentence (D-88, 2.5.8's inline exception)"
  - "Given prefers-reduced-motion reduce, then the page runs no animation or transition"
  - "Given a token stylesheet and its contrast table, then every pairing is checked in light and dark for every accent (text 4.5:1, large text and non-text 3:1, focus indicator per D-124); pairings are declared by hand and the token list is read from the stylesheet, so a colour token no pairing uses fails"
  - "Given rendered HTML from a page model, when html-validate runs with its accessibility rules, then a missing label, duplicate id, skipped heading level, missing lang or invalid ARIA fails, without a browser"
  - "Given the testkit's fixture pages, each with one known defect (missing label, low contrast, focus trap, hidden focus ring, sticky header covering focus, small target, animation under reduced motion, clipped text under text spacing, unregistered page, positive tabindex, sideways scroll at 320, no skip link, duplicate title, outside request), when the step runs against them, then each defect is caught by name and no other finding is raised; and the clean fixture passes"
  - "check.sh gains an a11y step that runs offline after the tools step, so CI runs it through the existing check workflow with no workflow change; the tools step installs the browsers for the pinned Playwright version from lib/browsers.table, each archive refused unless its sha256 matches and its URL equals what the pinned Playwright asks for, and, on CI, only the missing OS packages, after apt-get update, and records what it installed (their versions too); at use, each browser tree is re-checked against its manifest; locally a missing OS library makes the step say exactly which and how to get it; Chromium runs the whole matrix, and Firefox and WebKit run it without the accent axis, in parallel workers inside the same step"
  - "Each run writes screenshots of every entry, in Chromium at the default accent, in light, dark, phone width, forced colours, 200% text and prefers-contrast more, and the axe report, which holds violations and incomplete results, under target/a11y/ (ACC-0003's workflow uploads them for the Reviewer, D-125)"
  - "No axe or html-validate rule is disabled anywhere, and a test fails if the testkit's configuration disables one"
security:
  - "Given a pull request from a fork, when the a11y jobs run, then they run with a read-only token and no secrets, like the gate (D-15)"
  - "Given the a11y step, then it runs inside the gate's offline network namespace in CI, so a page or test that tries to fetch anything fails, and the router aborts and names any request outside the test origin, locally too (fixture: outside request)"
  - "Given the testkit's dependencies (Playwright, axe-core, html-validate), when added, then each is pinned exactly, checked against current advisories, and fetches nothing at test time"
  - "Given any Worker's src/, then edge-lint refuses an import of the testkit, a fixture or a test/ path, and sample models live only in test/, so a production build can't include them; the first Worker story that builds a bundle also inspects it (FU-211)"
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
`a11ySuite({ registry, samples, htmlRoutes, headers, assetsDir, accents, accentStorageKey })` from `@polyphony/a11y-testkit/browser` in a Worker's `test/a11y/a11y.spec.ts`; `contrastTable(tokensCss, pairings)` from `@polyphony/a11y-testkit/contrast` and `checkMarkup(html)` from `@polyphony/a11y-testkit/markup` for Vitest. The registry is plain data in the Worker's `src/domain/pages.ts` (path, kind, title, render; no testkit import), and its sample page models live in the Worker's `test/`. Exact shapes are the plan's (development/backlog/plans/ACC-0001.md).

## Notes
- axe-core's rule tags and the current WCAG 2.2 rule list are checked against Deque's release notes for the pinned version at plan time.
- The gate runs suites offline in a network namespace where even loopback is down (PLAT-0002): pages reach the browser by request routing, browsers are installed in the tools step, and nothing in the step fetches. The plan checks how tools.sh verifies what it installs and does the same for the browsers.
- Playwright's WebKit on Linux moves focus with Tab differently from Safari's defaults; the plan confirms the keyboard walk holds there or runs it on Chromium and Firefox only.
- Forced-colours emulation is checked in each engine at plan time; where an engine lacks it, that mode runs on Chromium only.
- The story is large; the plan may split the no-browser layer (contrast table, html-validate) into its own story.
- The check workflow had a 30-minute limit. With three engines run twice (the nested offline proof), the job took about 27 minutes, so this story raises the limit to 45 minutes to keep headroom for the Rust crates landing alongside it; splitting a11y into its own job is FU-217, for INFRA-0004.
- The Motif template's view wiring is MUI-0001's, which depends on this story.
- The focus token's shape follows D-124: two rings, page colour inside accent, Stephen's pick.

## Out of scope
Live regions, forms, ARIA snapshots and the virtual screen reader (ACC-0002). Real screen readers (ACC-0003). Deployed environments (ACC-0004). Any real page (OVT, FER, MUI, FUG stories).
