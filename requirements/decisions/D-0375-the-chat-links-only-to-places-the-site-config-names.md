---
group: "2026-12-19 Chat page"
---

### D-375 The chat links only to places the site config already names [PROPOSED 2026-12-19; written by OVT-0006; refines D-86's link rule]
- **The allowlist is derived, not configured on its own.** A link in a chat answer becomes live only if it is `https`, has no user name or password, and matches a place the site config already names. The site's origin (`MCP_URL`'s origin, which is the site's) is matched as a whole: any path on it. Each href in `SITE_LINKS`, `SHOWCASE.links` and `CONTACT_HREF` that is an absolute `https` URL without credentials is a path-prefix place, its query and fragment dropped; any other href is skipped. A link matches a prefix place when its origin is the same and its path equals the prefix, or continues it after a `/`. Everything is compared on the parsed URL, so dot segments are resolved, `%2F` is never a boundary, and a look-alike host in another script is punycode and never matches.
- **Editing those keys changes what the chat links to.** Adding a link to `SITE_LINKS` makes paths under it live in chat answers too. That is intended: the Owner has already said visitors may follow it.
- **Everything else is text.** A link that doesn't match shows as its original characters, so a wrong guess fails safe. A live link whose label isn't its own URL shows its host beside it.
*Why:* the Owner already names the places visitors may go; a second list would drift from the first. Whole-host matching on a shared third-party host (a code host, a social network) would make anything anyone publishes there, and any open redirect it has, live in a chat answer; a path prefix keeps it to what the Owner pointed at.
*Alternatives:* a separate `CHAT_LINK_HOSTS` deploy variable (a second list to keep in step, and one more config key for OVT-0007); whole-host matching everywhere (too wide on shared hosts); no live links at all (D-86 asks for them).
