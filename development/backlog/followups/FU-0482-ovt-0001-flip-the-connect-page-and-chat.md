---
id: FU-482
picked_up_by: "OVT-0004, OVT-0006"
status: "open: OVT-0007 PR 4 flipped `CHAT` (the chat half: the home page links /chat) and OVT-0010 retired the flag, the chat link being part of the Spine; `CONNECT_PAGE` remains OVT-0004's"
---

OVT-0001: flip the `CONNECT_PAGE` and `CHAT` availability flags in `edge/workers/overture/src/domain/home.ts`, register the page, and link it from `/` (the chat offer becomes a link).

OVT-0007's release PR flips `CHAT` (the chat half). OVT-0010 (composed views, D-384) rebuilds the home page with the chat in its spine: its survey should retire the `CHAT` flag there.
