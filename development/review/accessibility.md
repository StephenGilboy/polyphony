# Accessibility review

> **Paused until production launch (D-354).** Don't run this pass, and don't ask for new a11y tests or snapshots, until FU-724 turns the checks back on.

For the Reviewer, on any PR that changes a page, a view, the chat, a form, or words shown in someone else's client (D-125). The a11y testkit has already proven what tools can prove (D-121); this pass is for what they can't. Answer each question from the evidence, not from the code alone.

**Evidence to open:** the ARIA snapshot diff; the testkit's screenshots (light, dark, 320 px, forced colours, 200% text); the real screen reader transcript from the screen-readers check if it ran; the rendered Markdown twin.

BLOCKING if the answer to any of these is no:

1. **Names mean something.** Every label, button name, link text, heading, page title and iframe title says what it is or where it goes, out of context (a screen reader user often hears it in a list of links or headings).
2. **Headings tell the story.** Read only the headings in the snapshot: do they outline the page in the order a person needs it?
3. **Order makes sense.** The reading order in the snapshot and the focus order in the keyboard walk match the visual order, and the most important thing comes first (D-80's order on the home page).
4. **Announcements help.** In the transcript, each announcement is something a person wants to hear at that moment, said once, in plain words; nothing important happens silently (a copy, a send, an error, a finished answer).
5. **Errors help.** Each error says what went wrong and what would be accepted, in the person's words, not a code; nothing typed is lost.
6. **Plain language.** Sentences are short; Glossary words are explained where a visitor meets them first; no instruction depends on shape, colour, position or sound alone ("the blue button", "on the right").
7. **Nothing relies on colour.** In the forced-colours screenshot, every state and every control is still clear.
8. **Zoomed and narrow still works.** In the 320 px and 200% screenshots, nothing is cut off, hidden behind something sticky, or needs sideways scrolling to read.
9. **Words in other clients** (Tool descriptions, Field labels and hints, choice titles, refusals) read well when spoken, with no raw ids or symbols that a screen reader would spell out.
10. **Model and visitor text** shown on the page is still treated as text and reads sensibly to a screen reader (no long runs of symbols, no bare URLs as link names in our own copy).

Also note, without blocking: anything a person using JAWS, TalkBack, voice control, switch access or a magnifier might meet that we don't test; file it as a follow-up.

## The human pass (once per surface, before its first public launch, OQ-23)

On staging: turn on VoiceOver, unplug the mouse, and in about ten minutes:
- reach every part of the page and use every control by keyboard alone;
- list headings and links with the rotor; check they make sense on their own;
- for the chat, ask one question and listen to the whole answer;
- for a form, submit it empty, then fix it from the error summary;
- zoom text to 200% and check nothing is cut off.

File each finding as a follow-up or a story fix. Record the pass, its date and the findings in the surface's live story PR notes.
