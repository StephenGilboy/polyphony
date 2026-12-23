---
id: FU-984
picked_up_by: "Platform backlog"
status: "open"
---

FER-0014: the shared Access gate (`@polyphony/access-gate`) fetches the team's certs again when they reach their maximum age, and refuses if that fetch fails. Two small improvements: try a few minutes before that age and keep the held certs if the try fails, so one failed fetch rarely refuses anyone and the maximum age still holds; and give `fetchTeamCerts` a time limit of a few seconds and `cache: "no-store"`, so a slow answer ends early and no cache adds to the certs' age. Staging only. Worth doing sooner if the live checks ever fail with `access:certs`.
