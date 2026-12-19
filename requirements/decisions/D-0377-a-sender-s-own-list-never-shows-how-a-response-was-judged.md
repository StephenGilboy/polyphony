---
group: "2026-12-19 Fugue reader responses (FUG-0005)"
---

### D-377 A sender's own list never shows how a Response was judged [PROPOSED 2026-12-19; written by FUG-0005; amends D-118's Dropped line and D-114's Dropped mechanics line; applies D-113]
- `fugue.my_responses` lists only a sender's Responses that arrived within a **listing window** that `fugue-core` sets to the shortest unhandled retention period (`min(held_days, collected_days)`), each as received or seen, whatever its Disposition. One core function decides "the listing window has passed", for the list and for the purge alike.
- A Dropped Response's text and display name are still deleted at once, as D-114 and D-118 say. A text-free row stays (reference, Post, sender key, arrival) until the listing window has passed, so that it is listed like any other; then it is purged. Its duplicate key lives only as long as D-118's short-lived keyed hash, and is emptied with it. Forget me deletes the row with the rest.
- A handled Response shows as seen and is purged as D-118 says; leaving the list after that reveals nothing the "seen" state didn't already say.
*Why:* if a Dropped Response vanished from the list at once while others stayed for weeks, the list itself would tell the sender it was dropped, which D-113 and D-114 rule out.
*Alternatives:* list from the Send log for one day only (keeps less, but "seen" would almost never show); keep listing whatever rows exist (a moderation oracle).
