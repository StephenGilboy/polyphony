---
id: FU-978
picked_up_by: "fix(FU-978)"
status: "done: this PR"
---

Fermata names the client and says try again as the library does. From FU-944's review: Fermata's reading of a client's name differed from the library's for a few spellings of Basic auth and of a signed assertion, and its own 503 `temporarily_unavailable` carried no origin headers, so a client in a web page couldn't read it.
