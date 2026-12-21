---
group: "2026-12-21 Fugue Pages (FUG-0014)"
---

### D-393 Pages hold no Poll or Prompt Blocks in v1, the Slot lives in the signed Page index, and Pages never nest [PROPOSED 2026-12-21; written by FUG-0014; narrows D-383, extends D-382]
- **Blocks.** A Page's Blocks are D-111's non-interactive Blocks plus Panel Blocks. Poll and Prompt Blocks are refused when a Page is drafted and again before signing: Responses, Reactions and votes are keyed to a Post (its slug is the `post` argument of `fugue.respond`, `fugue.react` and `fugue.vote`), so on a Page they would have nowhere to go.
- **The Slot is part of the signed Page index, not the Page.** `fugue.publish_page` takes `slot` as `home`, `none` or omitted (keep). Taking a Slot another Page holds moves it; that Page stays published under its slug. Publishing the listed version again with another Slot changes only the Slot, with no new revision. `none` clears the Slot without unpublishing; unpublishing frees it. At most one published Page holds a Slot. `fugue.show_page_draft` with a `slot` names the Slot change before it happens.
- **Pages never nest.** A Panel kind can be marked as a page source in Counterpoint's list (`fugue.page` is the first); a source kind is refused as a Panel Block in any Page.
*Why:* moving `home` from one Page to another must not rewrite the other Page's signed text, and a Slot move is undone by one more publish without touching any words. Polls on a Page need votes keyed to Pages, a bigger change no Page needs yet. A Page inside a Page has no meaning a viewer could follow and would let one read fan out.
*Alternatives:* the Slot in the Page document (moving it would leave the old Page's signed text still claiming it); interactive Blocks keyed by a `page:` prefix (changes every reader write Tool for no current need).
