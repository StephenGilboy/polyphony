---
group: "2026-12-06 Overture"
---

### D-80 Overture serves the home page, and the home page is for connecting an agent [DECIDED 2026-12-06 by Stephen; mechanics PROPOSED; amends D-14]
*Stephen's choice:* Overture owns `/`, and the page leads with connecting your own agent; the chat is the fallback for people without one.
- **What the home page says, in order:** what this is (Stephen's personal MCP server) in one or two sentences; the MCP URL with a copy button, and right beside it "or ask in the chat, no install" (Stephen, 2026-12-06: so nobody leaves thinking installing is the only way); how to add the URL to an agent; what a connected agent can ask; how the lockdown works, in short (Scopes, expiry, revocation, last used), linking to `/connect` for the full story. Links to other parts of the host come from config, not from this repo.
- **Paths (amends D-14):** Overture's routes are `/` (exact), `/connect*`, `/chat*`, `/llms.txt` and `/.well-known/ai-catalog.json` (D-81). Everything else on the host stays outside this repo's concern. INFRA-0001's route table gains these rows; an exact route on `/` must not catch other paths, and the spike's check proves it.
- **Agents read the same pages:** every page has a Markdown twin, served for `Accept: text/markdown` (with `Vary: Accept`) and at the same path with `.md`, built from the same page model as the HTML, so the two can't say different things. `/llms.txt` lists the pages and the MCP URL.
- **No JavaScript needed** to read any page or connect an agent; the copy button is an enhancement. Only the chat needs scripts.
*Why:* the product's first Visitor story (V1) is connecting an AI client; a home page that leads with it says what the project is about. Markdown twins mean an agent that fetches the site gets the facts without scraping HTML.
