---
id: FU-851
picked_up_by: "A FUG story"
status: "open"
---

CAD-0011: Cadence's page read makes at most 8 different reads for one page (`MAX_PAGE_READS`), and every Panel past that is failed, so it shows its Copy or the Fallback note. Nothing tells the Owner while writing. Have Fugue's Page draft warn when a Page has more different Panel reads than Cadence will make, from one shared number rather than a second copy of it.
