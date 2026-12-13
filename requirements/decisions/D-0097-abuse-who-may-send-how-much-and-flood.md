---
group: "2026-12-07 Antiphon"
---

### D-97 Abuse: who may send, how much, and flood mode [PROPOSED 2026-12-07; applies D-06, D-83, OQ-05; numbers in config]
- **Verified Visitors** (signed in through Fermata, so they passed Turnstile and own their email, D-07) are limited per Subject per hour and per day. **Chat visitors** (D-82's reserved chat Subject) can send only through a send card the visitor clicks in Overture: Overture never offers `antiphon.send` to its chat model, and calls it only from that click after a fresh Turnstile check (FU-091), so D-38's rule (the chat model can at most read) holds. (Stephen accepted this default, answering OQ-17, on 2026-12-07.) Chat sends are limited per chat session and per IP; their Messages are marked `unverified` and capped at Normal (D-93). Every chat visitor shares one reserved chat Subject, so the narrow send method also carries Overture's hashed chat session id (FU-091), and Antiphon keys chat limits and duplicate detection by it; `antiphon.my_messages` and Known or Blocked refuse the chat Subject, so no chat visitor sees another's Messages and no Owner action on one chat Message reaches every chat visitor.
- **Size:** each field has a limit, the whole Message a byte limit, refused characters (Counterpoint's table) are rejected, and HTML is stored as the text it is.
- **Duplicates** (same Subject, or same chat session, and the same normalised text within a window) are collapsed into the first Message.
- **Flood mode:** if more Messages arrive across all senders than a threshold in an hour, `antiphon-core` switches to flood mode: no per-Message emails, one "flood" alert to the Owner, then Digests only until the rate falls. Urgent emails have their own daily cap whatever the senders.
- A global daily cap on stored Messages refuses new ones with a fixed "the switchboard is full today" answer.
*Why:* a contact point is how a stranger gets a human's attention, which is the asset to protect (B13, B14); every limit sits before a model call or an email, and none can be turned into a way to flood Stephen.
