---
id: FU-896
picked_up_by: "The first story that raises Contract's minor version after a Motif kit release, or the first that installs an outside Motif, whichever comes first"
release: KIT-0014
status: "open"
---

D-407: `ContractVersion::is_compatible_with` puts each 0.y minor in its own class, so the next minor would take every outside Motif offline at once. Accept the previous minor in Cadence's direction only, and add a check that runs a Motif built with the last published `@polyphony/motif-kit` against the new Cadence: its manifest, its claims and one call.
