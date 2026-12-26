---
id: FU-916
picked_up_by: "KIT-0007 to KIT-0014; the table in epics/KIT.md says which keeps what"
release: KIT-0014
status: "open"
---

FER-0020 to FER-0023 record approvals and run nothing. The hosting story owes the following, each with a test, before `/oauth/motifs` is served in production:

- It depends on CTR-0011 and asks Fermata what may run; no answer means that nothing runs. It asks before each call, and again twice a second while one runs (D-456).
- It runs only files whose hashes are in the approved Release file, and refuses a Motif whose own manifest differs from it.
- Everything the page says is enforced: the addresses, timers and storage, and that a read Scope can't change the Motif's data.
- It never reaches a private address through a public name, or one of Polyphony's own hosts, even at an address the Owner approved (KIT-0009; added 2026-12-26 from #685's review).
- It passes only answers whose links go to a listed site.
- It supplies the Online state and "What it did" for the Motif's page.
- The old version keeps running until every file of the new one is fetched and its hash matches, so an author who swaps a file can't stop the Motif.
- Going back finds the earlier version's files without GitHub.
- Pausing, removing, going back and Lockdown reach it from the next call and the next timer.
