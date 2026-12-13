---
id: FU-372
picked_up_by: "When the first Workers join (FU-370)"
status: "open"
---

ACC-0003: the reader jobs run one worker each (about 10 min for the fixture site). Shard them (a matrix over registry slices, one results file per shard) once more than about 20 samples are registered, before a job nears its 60-minute limit.
