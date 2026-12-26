---
group: "2026-12-26 Hosting plug-in Motifs (KIT-0007 to KIT-0015)"
---


### D-456 One Worker, Segue, runs every added Motif, each in its own sandboxes, and runs only what Fermata says is approved [PROPOSED 2026-12-26; written by KIT-0007; Stephen chose sandboxes on 2026-12-22 once the trial passed; amends D-02, D-46, D-47 and D-60]
- **Segue** is a Worker of ours, built, reviewed and deployed like the others. It loads an approved release with Cloudflare's Dynamic Workers. An added Motif is never a Worker of its own, so adding one is not a deploy. Built-in Motifs stay as D-02 has them.
- **Fermata decides, Segue obeys.** Segue binds Fermata, never the other way round, so a new account can be deployed in order. It asks what may run before every call and every timer. No answer, Lockdown, a pause or a removal means that nothing runs.
- **A stop reaches code that is already running.** While anything of a Motif runs, Segue asks Fermata again every second. No outside request and no query passes on an answer older than one second, also after the Motif has answered. On a pause, a removal, going back or Lockdown, or when Fermata can't be asked, the calls and timer runs in progress are ended within two seconds.
- **One version, and sometimes a stand-in.** Fermata's answer names the wanted version and, after an update only, the version before it, which may stand in until the new one's files are there. The stand-in is held to what both releases allow: Tools, addresses, links and timers. After going back nothing stands in: the version left behind runs nothing from the next call, ready or not.
- **Segue holds no Cloudflare token.** It can't create, rewind or delete a database or a bucket.
- **Code reaches it by fingerprint.** It fetches the files the approved Release file lists, checks each hash, and keeps them under that hash. It keeps the files of the last five versions that ran, and those are the ones the Owner can go back to (narrows D-417, which set no number).
- **Staging and release approval (decided by Stephen, 2026-12-22):** a new version of an added Motif goes through neither. Its approval and its wait (D-416, D-417) stand in for D-46's promotion and D-47's release approval. Segue itself still goes through both.
- **Each environment has its own added Motifs**, approvals and data.
*Accepted risk:* a taken-over Segue reaches every added Motif's data, and one bad Segue release stops all of them together. It could also change the Tool words Cadence shows, and use the read-only GitHub token to read the private repositories it covers. Built-in Motifs, sign-in and earlier copies are out of its reach.
*Why:* D-60 rejected a Worker in between as a hop and a second trust boundary for little gain. For code Polyphony didn't build the gain is large: no release for each Motif, no token in its repository, and a sandbox.
*Alternatives:* a Worker for each Motif from a private installs repository (a second private repository and a paid GitHub plan, which Stephen turned down in D-351 and D-376; it stays the fallback); a deploy button (hands the Motif's repository a token for the whole account); a binding on Cadence for each Motif (a production release each time).
