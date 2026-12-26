---
group: "2026-12-26 Hosting plug-in Motifs (KIT-0007 to KIT-0015)"
---


### D-459 Added Motifs' data and code are in the nightly copies, and a restore brings them back paused [PROPOSED 2026-12-26; written by KIT-0012; builds on D-396 to D-400 and D-419]
- **Same road as everything else (OPS-0005).** Segue seals and signs its own parts, the `backup` Worker collects them, and the deploy restores what was lost. Segue can't read, change or delete an earlier copy.
- **One component for each pool number in use**, so one large or broken Motif can't spoil another's copy, and each can be restored alone. Another component holds Segue's own records and the files of every version the Owner can go back to (D-456).
- **Coming back needs neither GitHub nor the author.** The copy holds the code.
- **Which ones must exist is Segue's record, never a file in this repository.** Built-in components are listed in a committed file; a Motif added on a page can't be, or adding one would need a pull request and show in public.
- **Paused until the Owner starts each one** (D-419), so two live copies of one Motif can't both run their timers.
- **Deleted data stays deleted.** Only a deletion that can no longer be undone counts. When the seven days are over, Fermata first makes the order final: from then on an undo is refused and Segue copies that database no more. It then writes the entry to its safety log, which lives outside its database, at an hourly run, and only after that tells Segue to empty it. If the entry can't be written, nothing is emptied and the next run tries again. Fermata writes the entry only after Segue has confirmed that it copies that database no more and that no copy of it is still running. Copies and entries both go after about 90 days (OPS-0005), and not to the hour, so a restore also refuses a copy of an added Motif whose signed time is within a few days of that limit. So the entry outlives every copy a restore would use. It names the pool number, which is never used twice, and never the Motif or its installation. A restore reads that log first and leaves those databases out. *The limit:* if the log is lost with the data, a Motif deleted since the copy comes back, paused. The restore says so, and the Owner deletes it again.
- **Kept as long as any copy** (30 days, 90 at the most). A Motif's data stays in earlier copies until they expire, also after the Owner deletes it, and the page says so.
*Amends:* the 2026-12-22 design kept Segue away from the copies. Each Worker sealing its own data is how OPS-0005 was built since, and the locked bucket gives the same protection for earlier ones. A taken-over Segue can still spoil the copies made from then on.
*Alternatives:* the collector reads the pool (one Worker could then read every added Motif's data without being needed to); leave copies until after the first install (Stephen asked that a reinstall returns everything).
