---
id: FU-773
picked_up_by: ""
status: "open"
---

The Owner looked at the working chat (OVT-0006, 2026-12-19) and asked that a question about getting in touch use the conversation so far: the chat should work out why the visitor wants to reach the Owner and point them to the contact form that fits (Antiphon's forms), and when the conversation doesn't say enough, ask the visitor why they're reaching out before naming one. Today the chat model reads only Public Read Scopes and answers from `tonic.contact` alone. A later chat story needs Antiphon's form list readable to the chat model (a public read Tool, not `antiphon:send`), a prompt rule for when to ask, and a Tool phrase for it.
