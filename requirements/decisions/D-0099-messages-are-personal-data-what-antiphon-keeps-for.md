---
group: "2026-12-07 Antiphon"
---

### D-99 Messages are personal data: what Antiphon keeps, for how long, and forgetting [PROPOSED 2026-12-07; extends D-39; amends D-04 for the forget request]
| Data | Kept for |
| --- | --- |
| Messages marked handled | 180 days after being handled |
| Messages not handled | 1 year after arrival |
| Messages stored as spam (incl. Blocked senders) | 30 days |
| Notification records | as long as their Message |
| Triage results | as long as their Message |
A daily job deletes what has expired. Logs hold the reference, SubjectId, counts, outcome and timings, never Message text, names or reply contacts. **Forget me** (D-39) reaches Antiphon: when a Visitor erases themselves, Fermata asks every Motif that keeps Subject data to erase that Subject (FU-093), and Antiphon deletes their Messages and Known/Blocked rows. Only Cadence signs Scope claims (D-04), so this request is not a Tool call: it is a separate `forget(subject)` RPC on a service binding only Fermata holds, carrying a short-lived request signed with a key of Fermata's own that each such Motif verifies (amends D-04's "only Cadence signs" for this one message type). Until FU-093 lands, a Visitor's Messages still age out on the schedule above. Emails already in the Owner's mailbox are outside Polyphony and are said to be in the privacy note. Staging holds synthetic Messages only; production's database is created empty (D-47).
*Why:* least data for the shortest time (D-39); a Message is someone's words about themselves.
