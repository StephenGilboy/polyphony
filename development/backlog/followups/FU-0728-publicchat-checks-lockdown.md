---
id: FU-728
picked_up_by: "Overture's PublicChat story, when PublicChat reaches Cadence"
status: "closed by OVT-0003 PR 2: PublicChat asks Fermata's lockdownState() on every call (status, listTools, callTool); anything but off, a throw or no answer in time closes the chat"
---

FER-0009 (D-360): Lockdown reaches Cadence through Fermata's answer to a token check, so a call with no token never asks Fermata. Overture's `PublicChat` entrypoint (D-82) calls Motifs through Cadence with no token. When it does, it must check Lockdown too (ask Fermata, or refuse when Fermata can't say), so Lockdown stops every call that can reach a Motif.
