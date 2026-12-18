---
id: FU-747
picked_up_by: "A later Tonic story"
status: "open"
---

CAD-0005 after-deploy steps (2026-12-17): with no Profile ever published, Tonic's read Tools answer Unavailable (the pointer is missing, reason `no-pointer`), and Cadence shows every Unavailable as "The tool failed.", which reads like an outage to a visitor's agent. The Owner chose (2026-12-17) a clear answer for later: when no Profile has ever been published, Tonic answers ok with a fixed "Nothing is published yet." and logs the outcome; every other unreadable Profile (bad signature, unknown key, KV failure or timeout) stays Unavailable. Needs a decision record (Tonic's answers, TON-0007) and the staging live check updated.
