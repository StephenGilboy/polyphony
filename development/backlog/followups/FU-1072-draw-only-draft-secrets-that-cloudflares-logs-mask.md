---
id: FU-1072
picked_up_by: "Its own fix PR, or the next story that touches Fugue's draft links"
status: "open"
---

Our own log fields never hold a draft link's secret, but Cloudflare adds the request's address to each line in Workers Logs. It masks parts that look like an id: 21 or more characters of base64url with at least two capitals, two small letters and two digits ([Tail Workers, URL redaction](https://developers.cloudflare.com/workers/runtime-apis/handlers/tail/), read 2026-12-28). A secret of ours (43 characters, 256 random bits) misses that about 1 time in 172, nearly always for want of a second digit. Its address then stands in Overture's `draft_page` line for up to 7 days, for whoever may read the account's logs, while the link itself works for one day. FUG-0019 asks that the secret is in no log.

Recommendation: `newSecret` in `edge/workers/motif-fugue/src/shell/drafts.ts` draws again until the secret has two of each. That takes less than a hundredth of a bit from its 256. The fix can also bring a line on D-463, which says "no log of the address". Test it with random bytes that give a secret with one digit first, and by property that every secret handed out fits Cloudflare's rule. The rule is Cloudflare's to change, so the threat model keeps saying that the masking is theirs.
