---
id: FU-1007
picked_up_by: "Its own fix PR"
status: "done: this PR"
---

Three places where the Owner's alert mails could mislead.

- The mail about too many wrong codes on the connections page said nothing was shown. The emailed link alone already shows the Owner's own connections, and a sign-in past the code step shows everyone's.
- An app chooses its own name. A name or address like `example.com` could become a link in the Owner's mail app, and a name with a quote mark in it could look as if it closed its own quotes.
- The mail about Lockdown being turned off said people can sign in again, which is false if Lockdown is on again when the mail arrives.
