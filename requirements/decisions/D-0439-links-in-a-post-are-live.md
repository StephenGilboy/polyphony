---
group: "2026-12-23 Reading pages (FUG-0010)"
---

### D-439 A link in a Post is live when it is https, with its host shown [DECIDED 2026-12-23 by Stephen; written by FUG-0010; refines D-375]
- **The rule.** In a Post's own Blocks and its licence, an `https` address with no user name, password or hidden character is a live link, and its real host shows beside it unless the label already shows it. Any other link is text.
- **Where D-375 stays:** the chat, Notes, Fugue Pages and Tonic.
*Why:* D-375 guards against a chat model's words. The Owner wrote the Post and published it with a code, so its links are the Owner's word, as `SITE_LINKS` is, and a blog whose links don't work isn't one.
*What it costs:* a compromised Fugue could add a live link to a page on the main origin. The shown host is what a reader has against that.
*Alternatives:* only the site's own places (D-375), which leaves nearly every outside link as text.
