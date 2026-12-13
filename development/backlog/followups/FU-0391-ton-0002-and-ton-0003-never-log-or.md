---
id: FU-391
picked_up_by: "TON-0002, TON-0003"
status: "closed: TON-0002's part, and TON-0003's: the publish command prints a ParseError's path and rule only, and its sample only on a terminal outside CI, with tests"
---

TON-0002 and TON-0003 never log or print a `ParseError` sample outside the Owner's own terminal: a sample may be the email address or phone number the net caught. Log the path and rule only.
