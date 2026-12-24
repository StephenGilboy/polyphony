---
id: FU-1008
picked_up_by: "Its own fix PR"
status: "done: this PR"
---

Row B18 of the threat model named an alert on the volume of sign-in emails, but none had been built. Fermata now counts the sign-in links of the last hour in its hourly run and mails the Owner when they jump, at most once a day in each environment.
