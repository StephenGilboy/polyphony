---
group: "2026-12-26 Agents use the Owner's Tools (FUG-0018, FUG-0019, FER-0026)"
---

### D-462 What the public sees on the blog changes only after the Owner says yes in their client [asking in the chat DECIDED 2026-12-26 by Stephen; mechanics PROPOSED; written by FUG-0018; amends D-376; applies D-92's pattern]
- **What asks.** Publishing a Post or a Page, moving the home Slot, unpublishing either, and deleting a stored version. Fugue asks, not the client and not the model, and does so for every caller, the Owner's own apps included. A client that can't show a form can't do these things.
- **What doesn't.** Drafting, restoring a version as a draft, and discarding a draft. None of them changes anything public. An agent that may write drafts can already overwrite one, so a question before discarding would protect nothing.
- **What a yes covers.** One Tool with its arguments, one version by its SHA-256, and one state of the index. It works once, for the same Grant, for ten minutes. If the draft or the index has changed since, the Owner is asked again.
- **The words are Fugue's.** Fixed words first, with what each button does, then facts, how a real draft link starts, the slug, and the title last and cut short. The question never holds an address from the draft. The link itself goes in the agent's message, because nothing in Claude's box can be clicked (tried 2026-12-26).

*Why:* the Scope `fugue:write` alone let whoever holds a token publish. An agent reads untrusted text all day, so the last step has to be one that a model can't take.
*Accepted risk (proposed):* a program the Owner runs, such as a hook in a local client, can answer a form in the Owner's place. An Owner who presses yes unread publishes what the agent wrote. Claude draws the box and its buttons, so their labels aren't ours.
*Alternatives (on the board):* a page of the Owner's own with a code (safest, but the longest build; still open for later); publishing at once with an email after (a tricked agent could speak in the Owner's name until the mail is read).
