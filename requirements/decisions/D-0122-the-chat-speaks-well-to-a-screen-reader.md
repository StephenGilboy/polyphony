---
group: "2026-12-07 Accessibility"
---

### D-122 The chat speaks well to a screen reader [PROPOSED 2026-12-07; refines D-86's live-region line; applies OVT-0006]
- **Structure.** Each turn is an `article` with a heading: "You asked" and "Answer from <model label>", so a screen reader user moves between turns by heading. Lists are real lists, code is in `pre`/`code` with its language as text, and links have their text, never a bare URL as the only name (the renderer already builds nodes from a Markdown subset, D-86).
- **Streaming without chatter.** While an answer streams, its `article` is `aria-busy="true"` and not itself a live region. One polite status region announces, in order: "Answering" once; each Tool call as one short line in Glossary words ("Looked up the profile", using the Owner's display name from config where it names them, D-104); each paragraph as it completes, never a partial sentence; then "Answer complete". Nothing is announced more often than once a second. No typing effect, no blinking cursor, no animated dots.
- **Focus stays put.** Sending keeps focus in the question box; streaming never moves focus or scrolls the page away from it when the visitor has scrolled up. A Stop button is reachable by keyboard while an answer streams.
- **Errors and limits** (D-83) are announced assertively once, in plain words, with the way forward ("Try again in a minute", or a link to `/connect`).
- **Model output style.** The chat's system prompt asks for the structures the renderer supports and against ASCII art, tables drawn with characters, emoji as bullets and bare URLs; the renderer still treats everything as untrusted text (D-38).
*Why:* a live region fed token by token makes a screen reader either stutter or go silent; announcing by paragraph is how readers say long streamed text is usable. The virtual screen reader test (D-121) pins this, and the real-screen-reader runs prove it on VoiceOver and NVDA.
