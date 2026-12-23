---
id: FU-755
picked_up_by: "ANT-0006"
status: "open"
---

The Owner's triage corrections (`antiphon.triage_set`, ANT-0006) are checked by the core and stored like the triage result (ANT-0002's Stored triage record): a `correct_triage(vocabulary, stored, triage, correction)` export in `antiphon-wasm` checks a closed Priority (Spam included) and a Category and Tags in the Vocabulary, and writes a stored correction record bound to the Message hash and to the record it corrects; a record for another Message is refused. `retention`, `owner_email` and the inbox take the Priority in effect from the latest correction when there is one, so a Message the Owner marks Spam gets the spam retention period and one he un-Spams keeps the normal one (D-99). A Priority comes from TS only as the Owner's correction, checked by the core.

ANT-0006's plan (2026-12-23): the correction is bound to the Message only, not to the triage record, so a Triage result that arrives late can't undo it. ANT-0006 does the inbox, ANT-0007 retention, and ANT-0005 the emails and Digests.
