---
group: "2026-12-23 The contact inbox (ANT-0006, ANT-0007)"
---

### D-444 What a Blocked sender sends is not stored [PROPOSED 2026-12-23; written by ANT-0006; amends D-96's Blocking line and D-99's spam row]
- A Blocked sender gets the answers anyone gets, and Antiphon keeps only a text-free row (reference, sender, a hash for duplicates, minute) for the 30 days their own list shows it. It doesn't count toward the shared daily cap. Unblocking brings nothing back, so a mistaken block, or one made by an agent that a hostile Message steered, loses what that person sends until it is noticed. That goes beyond D-96's "at most mislabel Messages", which this entry amends. `antiphon.senders` shows how many sends each block dropped, and `sender_set` is marked destructive. Messages stored before the block stay. Queueing happens after the answer for everyone; the small difference left inside the one database write isn't equalised.
*Why:* a Blocked sender shouldn't be able to fill the store or use up everyone's cap, and shouldn't be able to tell they are blocked.
*Alternatives:* refuse openly; store as spam.
