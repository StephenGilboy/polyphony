---
group: "2026-12-29 The Owner hears about public changes (FER-0027)"
---

### D-467 Cadence gives Fermata notice before a call that can change the public blog, and Fermata mails the Owner [PROPOSED 2026-12-29; written by FER-0027; amends D-331 (a second kind of Owner mail, with an hour between mails and not a day); builds on D-462 and D-404]
- **What is mailed.** `fugue.publish_post`, `fugue.unpublish_post`, `fugue.withdraw_version`, `fugue.publish_page` and `fugue.unpublish_page`, when they changed something or may have. Drafts and questions are not.
- **Whose changes.** Everybody's, the Owner's own included. A stolen connection looks the same as the Owner's.
- **How often.** The first change is mailed at once. If a mail went in the last hour, the hourly run sends the rest in one. So at most two an hour, and nothing waits much longer than an hour.
- **Notice first.** Cadence has Fermata store the notice before it calls Fugue, then says how the call ended. If the notice can't be stored, Fugue isn't called. If the end is never told, the mail says "may have".
- **What the mail holds.** Fixed words, the slug and its path but no address that would become a link, times and the connection's name in quotes. Never a title or a text.
- **If the mail fails,** the change stays and the notice is kept and tried again every hour. Nothing else ends it, and Lockdown doesn't stop it.

*Why:* Cadence is the only way to Fugue, already calls Fermata for every token, and knows which connection made the call, which is what the Owner has to end.
*Accepted risk (proposed):* somebody can still change the blog, and the Owner hears of it afterwards. If Fermata's database can be read but not written, nothing on the blog can be published, taken down or deleted through a Tool. To hide something then, the Owner Disables Fugue, which hides the whole blog and their home page until it is switched on again. Many sign-in requests can use up the day's mail quota, and the mail then waits. Notices not mailed yet are lost with Fermata's database. A mail that never arrives shows only in Fermata's log.
*Alternatives:* let take-downs through without a notice (taking posts down is also what a thief would do); Fugue calls Fermata itself (a new way into Fermata for each Motif, a table and a timer in each, and Fugue doesn't know the connection's name); Fermata asks Fugue every hour (nothing at once); telling Fermata only after the change (a crash in between loses the mail); one mail a day after the first, as D-331 has for sign-ins (a harmless change would hide the next one for a day); a mail for each change (a flood).
