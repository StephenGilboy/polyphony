---
id: FU-910
picked_up_by: "A Fugue fix or story that touches the phone net"
status: "open"
---

Fugue's phone net (D-51) reads link URLs, and ten digits in a row inside a commit's hash look like a phone number to it. The FU-790 review measured it: 36 of 300 made-up commit links were refused, and 10 of about 2,450 real GitHub links. The Owner can't publish a post that links to such a commit. Let a hex word of 40 or 64 characters in a link pass the phone net, with a test that a phone number elsewhere in the same link is still refused. Arpeggio shares the net's vectors (FU-074), so keep the change to link URLs.
