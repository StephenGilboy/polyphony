---
id: FU-979
picked_up_by: "Its own fix PR"
status: "done: this PR"
---

The Owner alert digest ended "someone can read your email" without saying why. It read as an alarm over an address anyone could type into the sign-in form, and nothing helped the Owner see that the sign-in was their own. It also didn't say that it came from staging, or that it was about the day before.

The warning is right: a Pending owner grant exists only after the mailed Sign-in link was opened in the browser that asked, and approved. The digest and the alert for a waiting sign-in should say that, how to recognise your own sign-in, what to do if it wasn't you, which environment it is, and when it happened in words.
