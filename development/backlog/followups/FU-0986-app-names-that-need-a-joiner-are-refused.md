---
id: FU-986
picked_up_by: "Platform backlog"
status: "open"
---

FU-985: Fermata refuses an app name that holds a zero-width joiner or non-joiner, or a variation selector, because they are hidden characters. Some names in scripts such as Persian and Sinhala need a joiner to be spelled right, and many emoji hold a joiner or a variation selector. Allow them where Unicode's rules say they belong, and keep refusing them elsewhere.
