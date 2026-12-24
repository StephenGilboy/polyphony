---
group: "2026-12-19 Composed views (OVT-0010)"
---

### D-385 Overture serves a status page from cadence.motifs [PROPOSED 2026-12-19; written by OVT-0010; look DECIDED by Stephen 2026-12-19 (design board option A: rows with the state in words and a shape); Stephen's requirement 2026-12-19: "a status page so anyone with read access to a Motif can see the status of it"; amends MUI-0002's out-of-scope line and applies D-61]
- **`/status` and `/status.md`** list what `cadence.motifs` (D-61) gives the Viewer, read through Cadence's page read: each Motif the Viewer's Scope set can see, its state in words and by shape (Online, Degraded, Offline, Disabled) and when it last changed. Never reasons, manifest digests or history to anyone without `cadence:admin`. A Motif the Viewer can't see, or that isn't live (D-379), is absent, the same whichever state it is in.
- **What only Overture knows** is added above the list: whether Cadence answered at all ("The gateway isn't answering", never old states shown as current), and Lockdown ("Paused by the owner").
- It is cached for a short time from config, public tier only, and never shown stale past that.
- **`site.status_summary`** is a Panel kind with one line for composed pages ("Everything is answering" or "Fugue is offline"), linking here; every fallback note links here too. It counts only the Motifs the Viewer can see that are live: a hidden or not-live Motif, in any state, never changes its text.
- **A Viewer who can see no live Motif** gets the gateway and pause lines and "Nothing here is public yet.", and no list.
- The page is in Overture's page registry and passes the a11y testkit; a state is never told by colour alone.
*Why:* "is it me or is it down" (D-61) should be answerable from a browser without an agent, and the page reuses the Tool and its access rule rather than a second source of truth.
*Alternatives:* status only inside agents (MUI-0002 as written; no answer for someone whose agent can't connect); a third-party status service (another place that has to know which Motifs exist, and can't apply Scopes).
*Amended 2026-12-23 by D-433:* `cadence:admin` is now `cadence:read_private`.
