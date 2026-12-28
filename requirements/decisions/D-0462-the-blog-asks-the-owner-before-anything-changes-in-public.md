---
group: "2026-12-26 Agents use the Owner's Tools (FUG-0018, FUG-0019, FER-0026)"
---

### D-462 Fugue asks in the connected app before the public sees a change on the blog [asking in the chat DECIDED 2026-12-26 by Stephen; mechanics PROPOSED; written by FUG-0018; amends D-376; applies D-92's pattern]
- **What asks.** Publishing a Post or a Page, moving the home Slot, unpublishing either, and deleting a stored version. Fugue asks, not the client and not the model, and does so for every caller, the Owner's own apps included. A client that can't show a form can't do these things.
- **What doesn't.** Drafting, restoring a version as a draft, and discarding a draft. None of them changes anything public. An agent that may write drafts can already overwrite one, so a question before discarding would protect nothing.
- **What a yes covers.** One Tool with its arguments, one version by its SHA-256, and one state of the index. It works once, for the same Grant, for ten minutes. If the draft or the index has changed since, the Owner is asked again.
- **The words are Fugue's.** Fixed words first, with what each button does, then facts, the slug, how the page the Owner read can be told (D-463), and the title last and cut short. The question never holds an address from the draft. The link itself goes in the agent's message, because an address in a form can't be clicked in Claude (tried 2026-12-26).
- **A Page that is public now is named by its address** (FU-1076, asked for by Stephen 2026-12-28; the wording PROPOSED). Before one is taken down, replaced or moved to or from the home page, the question's opening gives the site's host from the deploy's setting and `/pages/<slug>`, never a word of the Page. `fugue.pages` gives the same address as a link for the agent to post first. A Post has none until FUG-0010 opens its page (FU-1077).
- **What a yes proves.** That the connected app answered yes. Fugue can't see who pressed.

*Why:* the Scope `fugue:write` alone let whoever holds a token publish. An agent reads untrusted text all day, so publishing needs a step outside the model. In an app that shows the question to the person and passes on what they pressed, this is one.
*Accepted risk (proposed):* whatever holds a token with `fugue:write` can answer its own question. The check is as good as the app, so D-464 decides which apps get the Scope. Fugue rolled back to a version before this one doesn't ask at all. An Owner who presses yes unread publishes what the agent wrote. Claude draws the box and its buttons, so their labels aren't ours.
*Alternatives:* a link request in place of the form (MCP forbids an address that already opens something protected). On the board: a page of the Owner's own with a code (safest, but the longest build; still open for later); publishing at once with an email after (a tricked agent could speak in the Owner's name until the mail is read).
