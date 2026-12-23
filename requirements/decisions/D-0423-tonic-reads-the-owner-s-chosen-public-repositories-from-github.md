---
group: "2026-12-23 GitHub projects in Tonic (TON-0006)"
---

### D-423 Tonic reads the Owner's chosen public repositories from GitHub once a day [PROPOSED 2026-12-23 by TON-0006; amends D-33, D-48, D-49, D-51 and D-351]
1. **An exception to D-33.** GitHub's public API is a source of public facts, read-only and with no credential, so GitHub can't answer with anything private. No Cloudflare product holds them.
2. **A snapshot Tonic makes itself (amends D-48).** Tonic may also serve this one list, which it signs under a label of its own and limits to what the current signed Profile chooses: an account by name and number, repositories by name, or one topic. A Profile without that part turns the feed off and the snapshot is deleted.
3. **Five facts that are in no Profile (amends D-49).** `tonic.projects` returns, besides a section of the Profile document, a repository's name, language, last push month, stars and the address built from its name.
4. **Descriptions keep the Owner's review (amends D-51).** GitHub's descriptions are never stored or served. The words shown are the ones in the Profile he published. A **name** chosen by topic doesn't get that review: putting the topic on the repository is his yes to its name. The nets still run on it, but they can't recognise a person, an employer or a codename, so the publishing checklist gains a line for it.
5. **The signing key (amends D-351)** is also used by the scheduled job, only under that label.
6. **How long a repository made private stays visible:** normally up to about a day, and at most 3 days while GitHub refuses us. The Owner can hide it at once by publishing a Profile that no longer chooses it.
*Why:* the list stays current with no edit for each new repository or star, and nothing he didn't choose can appear. Three days is 72 tries: a shorter limit would empty the list on an ordinary bad day, and a longer one only hides a fault that has already sent an alert.
*Alternatives:* GitHub's descriptions with a filter (a name or an employer in one would be public without his review); repositories listed by name only (an edit for every new one); asking GitHub when a Visitor calls (Visitors could use up the allowance); a GitHub token (a secret to renew; the fallback if staging shows the allowance is too small).
