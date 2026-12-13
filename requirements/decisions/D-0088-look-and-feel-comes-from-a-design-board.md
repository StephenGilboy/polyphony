---
group: "2026-12-06 Overture"
---

### D-88 Look and feel comes from a design board Stephen approves [DECIDED 2026-12-06 by Stephen, look chosen 2026-12-07]
*Stephen's requirement:* the pages are laid out on a design board, and the look is chosen from what he can see, before any page story is built.
- OVT-0001's plan starts from the approved board: its layout, colours and type become the page models and the token stylesheet. The board is not in this repo; the plan records what was chosen in words.
- **The chosen look (Stephen, 2026-12-07):** console style. Monospace type throughout. Dark is the IntelliJ Darcula palette (background `#2B2B2B`, text `#A9B7C6`), light is the IntelliJ Light palette (background `#FFFFFF`, text `#080808`), and the system setting picks between them. No green. The default accent is indigo.
- *Stephen, 2026-12-06:* visitors can pick the accent colour from a small fixed set leaning to blues (indigo, blue, sky, violet, orange), each paired for light and dark and contrast-tested like every other token. The choice lives only in the visitor's browser (`localStorage`, applied by an external script before first paint); no cookie, nothing sent to the server, and the page reads fine without it.
- Whatever the look: light and dark from the system setting, colours as tokens in one stylesheet with every text and background pairing contrast-tested (D-86), touch targets at least 44 px, and pages that work at phone width.
*Why:* a look agreed on from pictures saves a review round per page, and the agents building the pages get one reference instead of guessing.
