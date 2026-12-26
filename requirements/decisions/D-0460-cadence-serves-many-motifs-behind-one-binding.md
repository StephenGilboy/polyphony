---
group: "2026-12-26 Hosting plug-in Motifs (KIT-0007 to KIT-0015)"
---


### D-460 Cadence learns the added Motifs from Segue, and each keeps its own state in the registry [PROPOSED 2026-12-26; written by CAD-0016; amends D-60 and D-02's one binding for each Motif]
- **One question a minute.** The probe asks Segue once for the Motifs that may run, with each one's approved manifest and whether it is ready. Segue answers from its records. No sandbox is woken, and a manifest never comes from running code.
- **Each Motif has its own entry** in the registry, with the states D-60 defines. One that fails goes Offline alone.
- **No answer from Segue takes all of them Offline**, never leaves them as they last were, and changes nothing for built-in Motifs or for anyone's sign-in.
- **An entry can end.** The registry keeps a built-in Motif for good. An added one goes when Fermata's list, through Segue, no longer has it. Only a well-formed answer can remove an entry.
- **A built-in Motif always wins a name.** An added one with the same id is left out (D-418).
- **Private by nature.** Cadence lists, answers for and shows the status of an added Motif only to a Grant that holds its Scope. Anyone else gets what an unknown Tool gets.
*Alternatives:* Cadence asks Fermata for the list (a second reader of approvals, and it would still need Segue for readiness); Segue looks like one Motif with many Tools (one bad Motif would take all of them down, and the ids would lie).
