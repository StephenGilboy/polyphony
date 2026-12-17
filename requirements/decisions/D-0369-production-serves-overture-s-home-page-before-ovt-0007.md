---
group: "2026-12-17 Overture's home page in production"
---

### D-369 Production serves Overture's home page and its twin before OVT-0007, without a lockdown section [PROPOSED 2026-12-17; written by FU-742; the Owner asked for both on 2026-12-17; amends the Owner's CAD-0005 choice of 2026-12-16 that Overture serves only the legal pages in production, and D-80's list of what the home page says]
- **What production serves.** `/` and its Markdown twin `/index.md` (D-260) join `/privacy`, `/terms`, their twins and `/connect/assets/*` on the production host. The home page is OVT-0001's: the site's description, the MCP URL to add, the steps to add it, the example questions, the site's links and the legal pages, from the site config (D-104).
- **No lockdown section (amends D-80).** The home page is the Owner's front door for agents, and the Owner said the lockdown explanation isn't needed there. The section (Scopes, expiry, revocation, last used, and the link to the Grants page) is dropped. The privacy notice still says where a person sees and revokes their connections, and the connection page (OVT-0004) may tell the full story; once it exists, the steps link to it.
- **What still waits.** The chat (`/chat`), the connection page (`/connect`), `/llms.txt` and `/.well-known/ai-catalog.json` stay on staging until their stories. The home page says the chat is coming, and links no page production doesn't serve (`CONNECT_PAGE` and `CHAT` stay off).
- **The host record.** Workers routes still need a proxied record (D-44), so D-368's record stays as it is; every path outside Polyphony's routes keeps Cloudflare's error.
- **Checks.** Production's smoke checks ask `/` and `/index.md` for a 200, and still ask that `/connect` and `/chat` are not served. OVT-0007 keeps its own acceptance for the rest of Overture (chat, Turnstile, the chat's own production approval) and its human screen reader pass before the chat goes to production.
*Why:* a visitor to the bare host saw only an error, with nothing saying the site exists. The home page was built and tested (OVT-0001) and has run on staging; it reads nothing private and writes nothing.
*Alternatives:* wait for OVT-0007 (the Owner chose against it: visitors should see that something is there now); a separate static placeholder page (more to build and retire, and it would say less than the page already built).
