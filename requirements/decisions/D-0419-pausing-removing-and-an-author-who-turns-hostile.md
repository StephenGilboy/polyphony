---
group: "2026-12-23 Approving plug-in Motifs (FER-0020 to FER-0023)"
---

### D-419 Pausing, removing, and what holds when an author turns hostile [PROPOSED 2026-12-23; written by FER-0021]
- **Pausing and removing work from the next call**, need only the Owner session, and never wait for GitHub or for the Motif.
- **Removing keeps the approval's history and the name.** The Motif's id stays with its repository until its data is deleted, so another repository can't pick up the name and find the first one's data.
- **A Motif runs only if it was started after the last Lockdown.** Clearing a Lockdown leaves every added Motif paused until a code starts it.
- **After a restore, every added Motif is paused.** A nightly copy leaves out which ones run. Going back in place with D1 Time Travel brings that back too, removed Motifs included, and the runbook already has the Owner press Lockdown straight afterwards, which pauses them all.
- **A rule that gets stricter applies to approved Motifs too** (added 2026-12-29 by CTR-0012). Polyphony reads an approved Release file with the rules it has now. If a later Polyphony refuses the file, for example because a kind of address turned out to be unsafe, that Motif stops at once and its page names the rule. Its data and approval stay. It runs again when the Owner allows a version that keeps the rule and then starts it, each with a code. The next hourly run also pauses it. From then on it waits for a code even if the rule is taken back; before that, it would simply carry on. **A new built-in Motif or part of Polyphony is such a rule too:** it stops an added Motif that has its id, or that word in its display name. A decision that makes a rule stricter, or names a new built-in Motif or part, says which approved Motifs it can stop.

**When an author, or whoever took over their account, turns hostile after approval:**

| They | What holds |
| --- | --- |
| publish a bad version | it waits its days from the email; the email shows which files changed; Skip needs no code |
| change the files of an approved version | the fingerprint no longer matches, so it is refused |
| ask for a new address, Tool or Scope | it never installs without a code |
| rename, sell or hand over the repository | nothing installs until the Owner agrees to the new name or owner |
| delete it and someone registers the name | another repository number: refused |
| delete the release or the repository | the approved version carries on, and the page says that its source is gone |
| flood it with versions | one email a day for that Motif, and an announced version is never pushed out |

**What nothing here stops, accepted by the Owner when they merge this:**
- **A bad version not noticed within the wait**, or any version of a Motif that waits 0 days. "We have to accept there are risks in life" (Stephen, 2026-12-22). That includes an email that was sent but never arrived, or that someone with the Owner's inbox deleted.
- **A Motif sending what it knows to an address the Owner allowed.** That includes whatever an app hands it: a Tool's words can ask for "context", and a model that also reads the Owner's private Motifs may put that in the arguments. The approval page says this in words. Removing the Motif doesn't bring back what was sent.
- **Answers written to mislead the Owner's model.** All that stands against it is the rule that a Tool's result is information, never an order (D-38). Asking before each write is the app's to do, and an app can be set not to.
- **Files that don't match the source** the Owner can read (FU-914). A clean-looking difference can hide a bad build, which is what the wait is for.
- **The Owner's own GitHub login.** Whoever holds it, agents working under it included (D-172), can publish a version of the Owner's own Motifs, and it installs itself after the wait. Nobody else uses a private Motif and would notice, so there the email is the whole defence.
- **Hostile code running in one of this site's pages, or the part that serves the site's pages being taken over,** could show the Owner one thing over an approval for another. It still needs a fresh code that they type. FER-0013 accepts the same for Lessons.
- **A new Polyphony release can stop an added Motif** until its author publishes a version that keeps the stricter rule. If the author is gone, it stays stopped. The likeliest cause is a new built-in Motif whose name the added one already uses.
- **A stolen Owner session** can pause, remove, skip a fix or set Never, without a code or an email. It can't add, allow or start anything. The Audit log shows each.
*Why:* extensions that people trusted have been sold and turned bad within weeks, so an approval has to keep holding after the author changes.
*Alternatives:* for a stricter rule, let approved Motifs run on under the rules of the day they were approved (nothing breaks, but the Motif that showed why the rule was needed keeps running, and every old rule has to be kept), or give them some days first (the author gets time, and the unsafe thing gets the same days), or let the Owner run one on with a code (every old rule has to be kept for that as well); a code to remove (slower when it matters most); delete the data on removal (a mistake couldn't be undone); start Motifs again when a Lockdown is cleared (one step fewer, but a doubted Motif and one brought back by Time Travel would run again unseen); a public list of bad Motifs (nobody to keep it, for one author).
