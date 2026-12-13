---
group: "2026-12-07 Antiphon"
---

### D-91 Visitors can leave a Message: the first write a Visitor can make [PROPOSED 2026-12-07; Stephen asked for the capability 2026-12-07; amends the product's non-goal "No public write Tools", D-38's "every public Tool is read-only" and D-82]
- A new Scope, `antiphon:send`, is in the Public scope set. With it a Visitor's client sees `antiphon.intake`, `antiphon.send` and `antiphon.my_messages`, and nothing else of Antiphon's.
- The only write it allows is appending a new Message owned by the caller's Subject (from verified claims, D-04). It can't read, change or delete any other Message, and it can't touch tags, priorities or anything the Owner set. `antiphon.my_messages` shows a verified Subject its own Messages' status (received, read, handled) and nothing more (it refuses the shared chat Subject, D-97): never the Category, Tags or Priority Antiphon gave them, so nobody can learn how to game Triage by probing.
- Every other public Tool stays read-only. The non-goal becomes: "No public write Tools except `antiphon.send`, which appends one Message of the caller's own."
- **The chat model still only reads (D-38 keeps its effect).** Counterpoint defines the **chat model Scope set**: the Public scope set minus every Scope that allows a write (today `antiphon:send`). Overture's `PublicChat` entrypoint (D-82) lists and calls Tools for the chat model with that set, computed inside Cadence, so no Overture bug can offer the model a write. A chat visitor's send goes through a separate, narrow `PublicChat` method that accepts only `antiphon.send`, called by Overture only from the visitor's click on a send card (D-97, FU-091). D-38 is amended to read "every public Tool the chat model can reach is read-only".
*Why:* a contact point that can't be written to isn't one. Keeping the write append-only and owned by the sender keeps its blast radius to "Stephen gets an unwanted Message", which D-97 bounds.
