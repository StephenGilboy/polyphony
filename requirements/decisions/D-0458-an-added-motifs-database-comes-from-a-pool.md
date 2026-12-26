---
group: "2026-12-26 Hosting plug-in Motifs (KIT-0007 to KIT-0015)"
---


### D-458 An added Motif's database comes from a pool of empty ones that the normal deploy makes [PROPOSED 2026-12-26; written by KIT-0008; Stephen decided on 2026-12-22 that a Motif only says what storage it needs; amends D-46's one database for each component]
- **The pool.** Infrastructure code makes numbered empty D1 databases and binds them to Segue. Adding a Motif takes the next one. Their names hold a number, never a Motif's name, because this repository, its deploy logs and its plans are public.
- **Never used twice.** A database that held data is retired, because D1 keeps its history for 30 days after it is emptied. The pool only grows. When few are left, Your Motifs says so, and the next ordinary deploy adds more.
- **Tied to its Motif.** Segue writes a stamp into the database: the Motif, its installation and the pool number. If the stamp is missing or another's, that Motif stops, so an empty or swapped database never looks like the real one. When a removed Motif is added again and its data was kept, it has a new installation (D-418): Segue writes the stamp anew, before the first start, and only if Fermata says that the new installation follows the stamped one (the same repository and owner, D-416).
- **The Motif sees a small wrapper**, never the binding: queries with bound values, and batches. It can't change its tables while it runs.
- **Table files only add.** Segue applies the new `sql/` files itself, before a version starts. A file that does anything but add a table, an index or a column, or that adds a unique index or a required column without a default (which would break the version before), is refused, and the version before carries on. So going back changes only the code and loses no data.
- **A size limit** with a warning well before it, set by what one safe copy can hold (D-459).
*What changes from the 2026-12-22 design:* no extra copy is taken before table files are applied. They only add, and D1 can go back 30 days by itself. A file that isn't additive is refused, not offered to the Owner, because D-405 lets authors write only additive ones.
*Alternatives:* a Cloudflare token in Segue (one bug then reaches every database in the account); the sandbox's own SQLite (it is deleted with Segue); one shared database with prefixes (one mistake in the wrapper mixes two Motifs' data).
