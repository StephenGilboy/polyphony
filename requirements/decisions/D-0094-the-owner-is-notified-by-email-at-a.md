---
group: "2026-12-07 Antiphon"
---

### D-94 The Owner is notified by email, at a pace set by Priority [DECIDED 2026-12-07 by Stephen (email); mechanics PROPOSED; answers OQ-16]
- Antiphon sends through Cloudflare Email Service with a send binding restricted to the Owner's address only (`destination_address`), so the binding can't mail anyone else whatever the code does. `destination_address` is plain Wrangler config, not a Worker secret, so the committed `wrangler.jsonc` holds a placeholder and the deploy job writes the address into the generated deploy config from a GitHub Environment secret (D-47); the check that `wrangler.jsonc` holds no secret value (D-15) stays green, and ANT-0005's plan confirms the mechanism against current Wrangler.
- **Pace:** Urgent and High are sent at once, one email per Message; Normal goes into a daily Digest; Low is in the inbox Tools only; spam is never notified. Times and counts are config.
- **What an email holds:** the reference, Category, Tags, Priority and why it got it, the sender's stated name and organisation labelled as stated, whether they are a verified Visitor, the machine summary, and the start of the Message as plain text. Plain text only: no HTML, no links built from Message text, no attachments; email addresses and URLs in Message text are shown defanged. Subject lines come from fixed wording plus the Category, never from Message text.
- Each Notification is recorded, so a retried Queue message never sends twice.
*Why:* email is what Stephen already reads everywhere and Cloudflare already provides (D-33). A binding that can only reach him turns a bug or an injection into, at worst, an extra email to him.
*Alternatives considered (OQ-16):* push to his phone (ntfy or a similar push service, an exception under D-33), a chat app webhook, or SMS. Any of them would sit behind the same Notification plan.
