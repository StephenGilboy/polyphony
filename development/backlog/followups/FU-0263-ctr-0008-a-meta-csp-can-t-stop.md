---
id: FU-263
picked_up_by: "CAD-0009, MUI-0001"
status: "open"
---

CTR-0008: a meta CSP can't stop a view navigating its own frame (or opening a window) to an outside URL carrying data, and CSP3 has no `navigate-to`. The same kind of leak, not checkable in the HTML either: a hashed inline script can build an external script at run time, or send data out through WebRTC or DNS prefetch. CAD-0009 records this residual in `development/threat-model.md` under its boundary as the host sandbox's to enforce (D-62), and MUI-0001's views never navigate.
