---
id: FU-985
picked_up_by: "Its own fix PR"
status: "done: this PR"
---

Fermata refuses hidden and control characters in an app's name, but took a name made only of spaces or of characters drawn as nothing, so the consent page could show an empty name. It also took the line and paragraph separators (U+2028, U+2029), which some programs draw as a new line. A name needs at least one character a person can see, and stays on one line.
