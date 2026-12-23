---
id: FU-093
picked_up_by: "FER-0010's survey, or a FER story after it; ANT-0007 builds Antiphon's side"
status: "open"
release: ANT-0009
---

Forget me fans out: Fermata calls each Motif that keeps Subject data (Antiphon first) to erase a Subject, through a `forget(subject)` RPC on a binding only Fermata holds, with a short-lived request signed by Fermata's own key that the Motif verifies (D-99; not Scope claims, which only Cadence signs, D-04). Counterpoint defines the request and its check.

A write Cadence is still holding (D-404) can land up to about 30 seconds after it began, so after the erase it asked for: the erase runs again, or checks again, once that time has passed.

ANT-0007's plan (2026-12-23): ANT-0007 builds Counterpoint's request and its check, and Antiphon's side. What stays here:
- Fermata's signing key, its bindings, and the second request after a held write's time has passed.
- An Owner's step that sends each Motif a fresh request for every `forgotten` entry in the safety log since a given time. After a database is put back to an earlier time the person can't ask again, since Fermata has deleted them. The privacy page promises repeated erasures only once this step exists.
- The final privacy words, replacing the ones that say Forget me doesn't reach Antiphon yet.
- The count a Motif answers is for the log, never shown to the Visitor: compared with what they sent, it could show a block or a spam verdict.

ANT-0009 (Antiphon on production) doesn't merge while this is open.
