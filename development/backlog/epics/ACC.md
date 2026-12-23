# ACC: Accessibility

Cross-cutting: the tools and checks that prove every page, view, chat answer and form meets D-120's bar, and the page that tells visitors what we aim for. The pages themselves stay in their own epics (OVT, FER, MUI, FUG); their stories depend on this epic's testkit and carry the accessibility lines for what they build.

## Shape (D-120 to D-126)

- **The bar (D-120).** WCAG 2.2 AA for everything a person meets, including the words we put in other people's clients, plus 44 px targets, no motion under reduced motion, forced-colours support and a 2.4.13 focus indicator.
- **Three layers, all automated (D-121).** Contrast, markup and content checks without a browser in each story's tests; the a11y testkit in the gate (axe on every page in light, dark, every accent, phone and desktop width, forced colours and reduced motion; a keyboard walk; reflow, text spacing and zoom; 44 px targets; ARIA snapshots; a virtual screen reader for live regions and forms) on Chromium, Firefox and WebKit; then real VoiceOver and NVDA runs, staging's live checks and a daily production sweep. No rule is ever switched off. No Lighthouse accessibility score (it repeats axe).
- **The chat speaks well (D-122):** announced by paragraph, never by token; focus stays put.
- **Forms are native and forgiving (D-123),** including the words of forms other clients render.
- **People's settings win (D-124):** motion, colour scheme, forced colours, contrast, text size. The focus indicator is two rings, a page-colour ring inside an accent ring (Stephen's pick from the design board).
- **CI widens just enough (D-126):** scheduled runs, macOS and Windows runners for the screen readers, artifacts, and issue upkeep from scheduled jobs on `main` only.
- **An agent reviews what tools can't judge, visitors can tell us (D-125),** and one short human pass happens per surface before its first public launch (OQ-23).

## Stories

| Id | Title | Context | Tier | Depends on |
| --- | --- | --- | --- | --- |
| ACC-0001 | The a11y testkit and the gate's `a11y` step: axe matrix, keyboard walk, reflow, targets, motion, contrast table | Platform | top | PLAT-0002 |
| ACC-0002 | Live regions, forms and ARIA snapshots in the testkit, with a virtual screen reader | Platform | top | ACC-0001 |
| ACC-0003 | Real screen readers on hosted runners: VoiceOver and NVDA, nightly and on page changes | Platform | top | ACC-0002, INFRA-0004 |
| ACC-0004 | Live sweeps: the testkit against staging before promotion, and production daily | Platform | top | ACC-0003, OPS-0003 |
| ACC-0005 | `/accessibility`: what we aim for, how it is tested, and how to report a problem | Site | mid (top plan review) | ACC-0001, OVT-0001 |

ACC-0001 can start now: it proves itself on fixture pages, including deliberately broken ones the testkit must catch, so it doesn't wait for a real page. OVT-0001, OVT-0004 and MUI-0001 (parked with FUG-0008, D-434) now depend on it; OVT-0006, FUG-0008, FER-0007 and FER-0008 on ACC-0002 (announcements and forms); OVT-0007 on ACC-0004, so Overture's pages go live only through the accessibility sweep.

**Design board:** Stephen picked the two-ring focus indicator (D-124) on 2026-12-07.

## Not in this epic

- The pages, views and forms themselves, and their accessibility lines (OVT, FER, MUI, FUG, ANT).
- The words of Antiphon's Intake forms (FU-190) and Tonic's profile text rules (FU-193).
- Performance budgets (FU-196).
