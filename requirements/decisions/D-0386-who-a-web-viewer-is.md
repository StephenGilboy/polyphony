---
group: "2026-12-19 Composed views (OVT-0010)"
---

### D-386 Who a web viewer is: public on the web now, the Owner's own view next [DECIDED by Stephen 2026-12-19 (design board option B: public now, the Owner's own view next; answers OQ-24); written by OVT-0010; Stephen's requirement 2026-12-19: "a user may have access to certain Motifs so pages render without broken areas"]
- **Now: one public Viewer on the web.** Every web request is the public Viewer, whose Scope set is the one Cadence already gives PublicChat (D-82). Overture still holds no token and sees no claims. A visitor with a Grant sees what that Grant allows inside their agent, through Tools and in-agent views.
- **The composer takes a Viewer from the start.** `plan_page` (D-382) and the copy keys (D-384) take a Viewer, so a new kind of Viewer is a new source of Scope sets, not new Panels, pages or renderers.
- **Next (recommended): the Owner's view on the web (OVT-0013).** After TOTP on Fermata's own page, Fermata gives the browser a short-lived `__Host-` session cookie. Overture forwards it unread to Cadence's page read, Cadence asks Fermata which Scope set it stands for, and every page then renders for the Owner: Owner-only Panels and the full status with reasons. Such pages are `Cache-Control: private, no-store` and never touch the shared copies. The cookie is never a Grant: `/mcp` refuses it, and Lockdown ends it.
- **Later, only if a Motif needs it: visitors signed in on the web (FU-798),** for Panels with per-person Audiences such as Repertoire's groups (D-352). Until then a visitor's per-Grant view is their agent.
- **OQ-24 is closed** by Stephen's pick; OVT-0013 is the next step.
*Why:* today every web visitor is anonymous, so per-access pages only mean something for the Owner, and building that first keeps the new trust boundary to one person with TOTP. Planning the Viewer in from the start means "fluid views" never needs a rewrite.
*Alternatives (on the board):* public only, no web sign-in ever (the Owner manages from his agent alone); web sign-in for everyone now (a new session store, sign-in emails from the web and per-visitor caching before any Motif needs it).
*Amended 2026-12-23 by D-426 (PROPOSED):* the session is FER-0013's: at most 12 hours, at most one hour unused, and it can't publish or add trust on its own.
*Amended 2026-12-23 by D-429:* the Owner's own pages may also write, through a closed list; the public pages rendered for the Owner stay reads only.
