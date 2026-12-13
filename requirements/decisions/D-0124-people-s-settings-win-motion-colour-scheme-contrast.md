---
group: "2026-12-07 Accessibility"
---

### D-124 People's settings win: motion, colour scheme, contrast, text size [PROPOSED 2026-12-07; extends D-88; the focus indicator's look DECIDED 2026-12-07 by Stephen]
- `prefers-reduced-motion: reduce` turns off every transition and animation (D-120); nothing we ship needs motion to be understood anyway.
- `prefers-color-scheme` picks light or dark (D-88). `forced-colors: active` is honoured: system colours, no meaning carried by a background colour alone, icons drawn with `currentColor`, focus still visible. `prefers-contrast: more` strengthens borders and the focus indicator from the same tokens.
- Type is sized in `rem` from the browser's default, never fixed in `px`, so a visitor's own text size applies; layouts reflow at 320 px and 400% zoom without sideways scrolling (except a focusable, named code block, D-121).
- Meaning never rides on colour alone: states (D-60's Online, Degraded, Offline, Disabled; errors; selected accent) also have text or shape.
- **The focus indicator** is one style everywhere, from tokens, in every theme and accent. It meets 2.4.13 (an area at least as large as a 2 CSS px thick perimeter of the control, with at least 3:1 contrast between the same pixels focused and unfocused) and 1.4.11 (at least 3:1 against what is next to it). *Stephen's pick (2026-12-07, from the design board, D-88):* **two rings**, a 2 px ring in the page colour inside a 2 px accent ring, so it is separated from whatever it surrounds on any background and with any accent. One style for links, buttons, fields and views.
*Why:* a visitor's own settings describe what they need better than any default we could pick.
