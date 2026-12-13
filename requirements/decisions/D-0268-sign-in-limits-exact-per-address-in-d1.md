---
group: "2026-12-09 Publishing the Profile (TON-0003)"
---

### D-268 Sign-in limits: exact per address in D1, approximate per network with the Rate Limiting binding [PROPOSED 2026-12-11; written by FER-0003; answers OQ-05 for Fermata; applies D-06]
- Per normalised email: at most `count` links in `window_seconds`, counted from `sign_in_links` by its Subject index. The count and the insert are one guarded `INSERT ... SELECT ... WHERE count < limit`, batched with the link's request, so two racing requests can't both pass.
- Per network: the Rate Limiting binding `SIGN_IN_IP_LIMIT`, keyed by the HMAC (under `SIGN_IN_LINK_KEY`) of the client IP's group, IPv4 /24 or IPv6 /56. A missing or malformed address counts in one shared group; an IPv4-mapped IPv6 address counts in its IPv4 /24.
- The numbers are deploy config (`FERMATA_SIGN_IN_LIMITS`: `per_email.count` 1 to 100, `per_email.window_seconds` 60 to 86,400), read when the form is used; a bad or missing value answers 503 on the form with a line naming the setting, and leaves OAuth untouched. The binding's own `limit` and `period` come from the deploy (FER-0003 PR 3b).
- Past either limit, no link is made and the page is the same "check your inbox" as a sent link, with the same cookie, so the answer says nothing about the address.
- The per-address count is by normalised address, which keeps a `+tag`, so plus-addressed variants count apart. Turnstile and the per-network limit are what slow a sender cycling through tags; each tag's mail still lands in the one inbox at most `count` times per window.
*Why:* the binding counts per location and approximately, so a mail flood aimed at one inbox from many locations could slip past it; D1 is exact for the one count that guards a person's inbox.
*Alternatives:* the binding for both (approximate per inbox); a Durable Object counter (another moving part for a count D1 already indexes).
