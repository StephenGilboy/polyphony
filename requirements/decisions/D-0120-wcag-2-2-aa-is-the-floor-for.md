---
group: "2026-12-07 Accessibility"
---

### D-120 WCAG 2.2 AA is the floor for everything a person meets, plus a few chosen steps above it [PROPOSED 2026-12-07; Stephen asked for accessibility 2026-12-07; extends D-63, D-86 and D-88]
- **Scope.** Every page Polyphony serves (Overture's, and Fermata's sign-in, second-factor and Grants pages), every Motif view (D-62), the chat and its send cards, and the words Polyphony puts in other people's clients: Tool and Field names, elicitation form labels, hints and choices (D-100), refusals and acknowledgements. A Markdown twin (D-80) and a Tool's text content are part of it too: they are what a screen reader user's agent reads.
- **The floor** is WCAG 2.2 Level AA, all of it, including 2.2's new criteria: focus not obscured (2.4.11), dragging alternatives (2.5.7), target size (2.5.8), consistent help (3.2.6), redundant entry (3.3.7) and accessible authentication (3.3.8).
- **Above the floor, on purpose,** because each is cheap here and helps real people: targets at least 44 by 44 CSS px (2.5.5, already D-88); no motion that isn't essential, and none at all under `prefers-reduced-motion` (2.3.3); a focus indicator meeting 2.4.13 Focus Appearance as well as 1.4.11's contrast against its neighbours; pages that work in forced-colours mode (Windows contrast themes); and no time limits on reading or typing, except the security ones in D-123.
- **Who decides when the floor and a look disagree:** the floor. D-88's look is applied within it; a token that fails contrast is changed, not excused.
- Not chosen: WCAG 3 (still a draft) and full AAA (some of it, such as sign language for media and a lower reading level for every sentence, doesn't fit a technical showcase). A later entry can raise the bar.
*Why:* the site is meant to show software built correctly; inaccessible pages would be a visible defect, and the people most likely to rely on an agent instead of a web page include people who use assistive technology. 2.2 AA is the current W3C Recommendation and the level most laws point at.
