---
id: FU-1043
picked_up_by: "Its own fix PR"
status: "done: this PR"
---

The public chat cuts a Tool result that is over its limit from the end. A long work history loses its oldest roles that way, and the visitor's answer says the entry "came back cut off". The model can't look the rest up either: `since_year` only leaves older roles out. Long lists of projects, search results and Posts lose their ends the same way. Shorten such a result by its shape, so every item of a list stays and only its details get shorter, and keep the limit as it is.
