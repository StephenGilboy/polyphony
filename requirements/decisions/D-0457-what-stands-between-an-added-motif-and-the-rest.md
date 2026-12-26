---
group: "2026-12-26 Hosting plug-in Motifs (KIT-0007 to KIT-0015)"
---


### D-457 Everything the approval page promises is enforced outside the added Motif's code [PROPOSED 2026-12-26; written by KIT-0007 and KIT-0009; builds on D-406 and D-416]
- **Segue checks the claims itself**, before any of the author's code runs, with the Counterpoint function the kit uses. The kit's own check stays, but nothing relies on it: a hostile release can leave it out.
- **Reading and writing run in two sandboxes.** The one for read Tools is given a database handle that can only read. The one for write Tools and timers can write. A Tool's effect comes from the approved Release file. A Motif can still remember a wish and act on it when a write Tool is next called, and nothing can prevent that.
- **No internet unless declared.** A sandbox without addresses has no network at all. With them, every request passes a gate that allows only https to an approved host and path, treats a redirect as a new request, and sends no cookie. D-406's words stay true: a Motif can send anything it knows to an address the Owner allowed.
- **An answer passes whole or not at all.** If it holds a link to a site that isn't listed, or a part Cadence can't show, the caller gets a plain error. Nothing is silently cut out. *The cost:* one stored line with an unlisted address, in text the Motif didn't write, makes every answer that holds it fail. So the kit has a helper that turns addresses in such text into plain words, the stand-in refuses what Segue refuses, and the Owner's page counts refused answers. A Motif that must show links to any site waits for FU-1039.
- **One judge.** Queries, table files, requests and answers are judged by the same pure functions in the kit's check, its stand-in and Segue, so an author meets a refusal before the Owner does.
- **Limits:** processor time and requests for each call, and a budget over time for each Motif, because the trial showed that a Motif can go on making its declared requests after it has answered.
- **What it did.** Segue keeps the time, the approved address that matched, the size and the result of each outside request, refusals included. Never the path, the content or an answer.
- **A sandbox's identity** covers the environment, the installation, the version, read or write, and every setting. Any change makes a new one, so an old one can't keep a power that was taken away.
*Why:* the page's sentences are only worth reading if the author's code can't make them false.
*Alternatives:* trust the kit's checks (they are inside the bundle); one sandbox with a handle for each call (a handle from a write could be used during a read); cut bad links out (the trial's 33 disguises show how easily one is missed, and the reader isn't told).
