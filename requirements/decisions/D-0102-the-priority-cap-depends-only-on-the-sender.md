---
group: "2026-12-07 Antiphon intake forms"
---

### D-102 The Priority cap depends only on the sender's standing, or on the chat channel [PROPOSED 2026-12-07; amends D-93]
- D-93 lists the sender's recent Message count and flood mode among the facts behind the Priority cap, but gives neither an effect on it. They act elsewhere: recent count through D-97's per-Subject and per-session limits and duplicate collapse, before a Message is stored; flood mode and the Urgent daily cap on the notification plan, where they change how fast email goes out (an immediate email joins the Digest), never a Priority.
- So `priority_cap` takes only the sender's standing (first-time, Recognised, Known, Blocked) or the chat channel, which carries no standing and is always at most Normal whatever the config.
- The Priority in effect is one rule, in order: the valid suggestion's Priority (Low to Urgent; Spam comes only from the spam flag), or Normal when Untriaged; raised to the highest met Fit hint of the visitor's chosen Category; lowered to the cap; Spam if the spam flag is set; Spam for a Blocked sender.
*Why:* found while planning ANT-0001: giving recent count its own cap would be new product behaviour that silently hides Messages, and every limit it would add already exists before storage.
