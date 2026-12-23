---
id: FU-917
picked_up_by: "After the first Motif is installed"
status: "open"
---

A Release file lists the packages inside a Motif's bundle (D-406). OSV's batch query takes package names and versions and answers with advisory ids (`https://api.osv.dev/v1/querybatch`, tried 2026-12-23). The Motif's page could then say "a package in this version has a known problem". Weigh first that this tells a third party which packages a private Motif uses, and that the list is the author's own word.
