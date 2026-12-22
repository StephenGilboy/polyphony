---
group: "2026-12-22 Backups and restore (OPS-0005)"
---

### D-396 What is copied, for how long, and Forget me [PROPOSED 2026-12-22 by OPS-0005; amends D-39; reads D-99, D-118, D-351, D-376]
- **Copied nightly:** every store that is the only copy of something (Tonic's KV, Fermata's and Repertoire's D1, Fermata's client registrations, Fugue's D1 and R2), and the generated secrets that data needs. Each Worker seals and signs its own copy; the `backup` Worker that collects them can't read or forge one.
- **Never copied:** short-lived rows (sign-in links, sessions, Pending records, counters), Grants and tokens. Fugue's readers' rows stay out until Fugue can forget (FUG-0009). A table that holds a Subject or sender key is either left out or comes with its own forget step.
- **Kept for 30 days,** locked for that time in production, and never past 90 days. The shortest retention among what is copied is 90 days.
- **Forget me (amends D-39).** "At once" covers the live data. Sealed copies age out as above. Fermata keeps an append-only safety log outside D1, holding times, SubjectIds, a fingerprint and no email, for 90 days: who used Forget me, changes to the Owner's factors, and Lockdown. A restore replays it before anything serves, so it removes anyone who has used Forget me since the copy. If the log can't be written, Forget me says to try again. Lockdown never waits on it.
- **The limit.** If the live data and the safety log are lost together, someone forgotten since the newest usable copy comes back: about a day of requests, longer if copies had been failing. The privacy page says so, and that such a request may need making again.
*Why:* Tonic and Fugue hold the only copy of what they publish, KV has no history, and D1's Time Travel goes with the database. A copy that outlived D-39's periods, or brought back someone who asked to be forgotten, would break the promise the sign-in page makes.
*Alternatives:* copying everything and deleting single people from old copies (needs a job that can open and rewrite every copy); no copy of Fermata at all (every Visitor and the Owner's authenticator would start again).
