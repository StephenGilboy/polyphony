# Threat model

Last research refresh: 2026-12-06 (initial; see `development/security/research-log.md`, D-42).

One page. What we protect, from whom, and where trust changes hands. Every attacker scenario in a story (D-35) should trace to a boundary here; `development/review/abuse-cases.md` lists the attack families to walk at each one. Update this page in the same PR as any change that adds or moves a boundary.

## Assets

| Asset | Why it matters |
| --- | --- |
| Owner Grants and their tokens | Reach Private scopes and private Motifs |
| Cadence's claim signing key | Anyone holding it can make any Motif obey |
| Owner TOTP secret and backup codes | Release Owner Grants |
| Visitors' emails | Personal data (D-39) |
| Private Motif data and Tonic's unpublished material | Stephen's private information |
| Tonic's current Profile version and its publish signing key | What every Visitor is told about Stephen; whoever holds the key can put words in his mouth |
| Visitors' Messages and reply contacts | Personal data a stranger trusted us with (D-99) |
| Readers' Responses, Reactions and Votes | Personal data, and words someone may later see quoted under their name (D-115, D-118) |
| What is public under Stephen's name | Posts, Notes and featured Responses are what every Visitor and their agent reads as his (D-112, D-115) |
| Stephen's attention | A contact point is a way to make a human look; flooding or faked urgency spends it (D-93, D-97) |
| The Cloudflare account and GitHub repo | Control of everything above |
| Spend (Workers AI, email quota, request-billed Workers, Durable Objects and D1) | Real cost if abused, including from unauthenticated volume on public paths |
| The Subject pepper (D-11) | Anyone holding it can link an email to its SubjectId; it can't be rotated without re-keying every Subject. D-36 hashes backup codes with a pepper too; one secret serving both widens what a leak exposes (OPS-0007) |
| Fermata's forget-request signing key (D-99) | Anyone holding it can make a Motif erase a Subject's data |
| OpenTofu state and its passphrase | State holds resource ids and some secret values; losing the passphrase loses the state, leaking it exposes production's state to anyone who can read the bucket (all three state buckets share one account) |
| Backups (OPS-0005) | Copies of personal data; they must expire with it and never bring back a Subject who used Forget me |

## Actors

Anonymous internet clients; chat visitors; verified Visitors and their AI clients; a Visitor's model acting on injected text; someone holding a stolen token; someone with access to Stephen's inbox but not his authenticator; a malicious pull request or dependency; a compromised Motif.

## Trust boundaries

| # | Boundary | Crosses it | Main threats | Guarded by |
| --- | --- | --- | --- | --- |
| B1 | Internet → Fermata | Sign-in requests, OAuth flows, TOTP and backup codes | flooding, enumeration, brute force, CSRF, identity look-alikes, recovery abuse | Turnstile, rate limits, single-use links, D-08, D-34, D-36 |
| B2 | Internet → Cadence | MCP requests with bearer tokens | forged/expired/revoked tokens, scope escalation, oversized input, header smuggling | Fermata validation, audience binding, D-09, D-10, CAD security list |
| B3 | Cadence → Motif (service binding) | Tool calls with signed claims | forged or replayed claims, wrong audience, cross-Motif reach | D-04, D-25, Motif claim checks |
| B4 | Fermata ↔ Cadence (service binding) | Token validation, last-used | a mis-wired binding, stale revocation | D-08, D-09 |
| B5 | Chat model ↔ Tools (Overture) | Model-chosen Tool calls, Tool results back into the model | prompt injection driving actions beyond the visitor's reach, output injection into the page | D-38 |
| B6 | Polyphony → Visitors' AI clients | Tool results | our text steering someone else's model | Tool results are data in plain text; no instructions in content (D-38) |
| B7 | Owner's factors | Inbox, authenticator, backup codes in a password manager | inbox takeover, lost device | D-34, D-36, D-37 |
| B8 | GitHub → CI and the repo | Pull requests, dependencies, Actions, deploy workflow and its environment secrets | secrets exfiltration, malicious updates, leaked secrets in commits, an unapproved job changing settings or deploying to production | D-15, D-40, D-47 |
| B9 | Operator and CI → Cloudflare | Secrets, deploys, OpenTofu state, API and service tokens, lockdown flag | key leakage, unreviewed deploys, readable state, a staging token reaching production's state bucket in the same account, a lost state passphrase, tokens that silently expire | D-06, D-20, D-37, D-46, D-47, OPS-0007 (rotation and expiry alerts) |
| B10 | Content source → Tonic storage (publish) | Signed Profile documents, the KV write credential, the publish signing key, rollbacks and withdrawals | unreviewed or tampered content, private or social-engineering detail published (D-51), a synthetic fixture shipped, rollback to a bad version, a leaked credential writing KV directly | D-48 (signed versions; Tonic verifies and re-validates on read), D-49, D-51, staging-first promotion with required reviewer, TON-0003 |
| B11 | Owner's client ↔ Arpeggio's Board Tools | Saved Options whose text (labels, notes, Evidence) was copied from third-party pages, returned into a client that holds write Scopes | prompt injection steering the Owner's client to change, archive or publish Boards; a private Board shown publicly; cross-Subject reads; injected markup | D-72, D-73 (no stored text is ever acted on; writes need explicit arguments; text is plain, refused characters rejected), D-10, D-34, ARP-0004 |
| B12 | Owner → public Boards (publish) | Board text made visible to every Visitor | oversharing, an accidental or injected publish, enumeration of private Board ids, stale copies after unpublish | D-71 (publish_check on publish and every later write, random ids, no caching), D-72 (Owner's SubjectId check), ARP-0003, ARP-0004 |
| B13 | Sender → Antiphon (Message, intake, Triage) | A stranger's free text, stated identity and reply contact; that text read by Antiphon's triage model | spam and flooding, faked urgency, prompt injection steering Triage, oversized or malformed input, sending in someone else's name, using Antiphon to mail third parties, probing Triage | D-91 (append-only, own Subject), D-92 (fixed intake wording, confirmation), D-100 (forms are the Owner's data in closed Field kinds; visitors fill only defined Fields), D-101 (fit thresholds never returned), D-93 (no-Tool model, Rust caps), D-95 (no outbound to senders), D-97 (limits, flood mode), ANT-0001, ANT-0003, ANT-0004 |
| B14 | Antiphon → the Owner (email and Owner's client) | Message text, stated names and machine summaries, in his inbox and in the client that holds his Private scopes | phishing links, a Message steering the Owner's model to act (re-tag, mark Known, or reach other Motifs' private data and send it out), urgency used to pressure him | D-94 (binding reaches only his address, plain text, defanged links), D-95 (no reply Tool), D-96 (stored text is data; writes name their target; inbox lists no raw text), D-34, ANT-0005, ANT-0006; residual risk below |
| B15 | Reader → Fugue (Responses, Reactions, Votes; moderation; the Owner's client) | A stranger's free text, stated display name and featuring consent; that text read by two moderation models and by the Owner's client; Reactions and Votes | hate and spam, polished AI-written spam, sock-puppet votes and reactions, prompt injection steering moderation or the Owner's model, evading the drop, over-blocking fair criticism, oversized or malformed input, answering as another Subject | D-113 (own record only, confirmation, limits, duplicates, flood mode), D-114 (no-Tool models, Rust Disposition, held middle, eval set, muting), D-115 (summaries in lists, writes name targets), D-118, FUG-0001, FUG-0005, FUG-0006, FUG-0007 |
| B17 | Internet → Overture's public chat | Unauthenticated chat turns that each spend a model call, behind Turnstile | Turnstile bypass or solving farms, many sessions from many addresses, long prompts and long answers to inflate cost, driving the daily cap to deny the chat to everyone | Turnstile (D-83), per-session limits and the daily cap (D-29), the account-wide spend ceiling (OPS-0008), spend and volume alerts (OPS-0004); denial by cap is accepted, overspend is not |
| B18 | Fermata → third parties' inboxes | Sign-in link emails sent to whatever address a requester types | email-bombing a stranger, burning the sending domain's reputation and quota, a look-alike sender used for phishing | Turnstile, per-address and per-network rate limits (OQ-05), single-use links, fixed email copy with no requester-supplied text (FER-0003), email volume alert (OPS-0004) |
| B19 | Internet → staging | Requests to staging's hosts, `workers.dev` and preview URLs | reaching a staging Worker without Access through a route, subdomain or preview URL Access doesn't cover; staging data or Owner tokens exposed | Access on the staging host (INFRA-0005), `workers.dev` and preview URLs off for every Worker, each staging Worker verifies `Cf-Access-Jwt-Assertion` itself (D-46), OPS-0003's live check probes the bypasses |
| B20 | Public paths → billing | Unauthenticated requests to Cadence, Fermata, Tonic, Fugue and Overture that cost per request or per storage read | request floods that cost money without touching a model | Cloudflare's DDoS and rate-limiting rules (INFRA-0002), Workers refuse unowned paths early (D-44), volume alerts (OPS-0004) |
| B16 | Fugue → every Visitor (Posts, Notes, featured Responses, pages, feeds) | Stephen's words and readers' featured words, rendered in other people's agents, MCP App views and browsers | a featured Response steering a reader's agent (B6), markup or script through a Block or Response, personal data in a Post or featured Response, an unsigned or rolled-back Post, a Response shown without consent, stale copies after unpublish or unfeature | D-111 (closed Blocks, no HTML, net), D-112 (signed Post index and versions), D-115 (consent required, labelled as reader's words, links removed, net re-run), D-117 (short cache), D-63, D-86, FUG-0003, FUG-0004, FUG-0008, FUG-0010 |

## Accepted risks

- *(Proposed, waiting for Stephen.)* The Antiphon risk above applies equally to Fugue: if the Owner asks his model to act on a Response's full text (`fugue.response`), an injected Response could steer that model to use other Tools in the same client. Same mitigations: lists hold no raw text, full text sits in an app-only view where supported, and Fugue's own Tools reach nothing outward (D-115).
- *(Proposed, waiting for Stephen.)* As with Tonic, someone holding Fugue's storage credential could put back an older signed Post index and so bring back a Post Stephen unpublished, for as long as its signing key is trusted. Rotating the publish key makes older versions unservable (D-48, D-112).
- *(Proposed, waiting for Stephen.)* A featured Response is a reader's words returned to every Visitor's agent. However it is labelled and cleaned (links removed, plain text, D-51's net), its wording could still try to steer a reader's model (B6, B16). Fugue can't see or stop what another client's model does with quoted text. Mitigations: nothing is featured without Stephen reading it first and its sender agreeing; featured text is a labelled data field, capped in length; unfeature takes effect on the next call. Proposed 2026-12-07 with D-115.

- Cloudflare can't scope an API token to one KV namespace, so Tonic's publish credential could write other KV namespaces in the account. Because Tonic serves only signed versions, a leaked credential can't make Tonic say anything new; it can stop Tonic answering, or bring back an older signed version. Rotating the publish key (D-48) makes older versions unservable when that matters. Mitigations: per-environment tokens with an expiry, held only as GitHub Environment secrets in the private content source, usable only from its protected branch. Accepted by Stephen on 2026-12-06, with the manual handover of the token and signing key to the content source (D-48).

- Staging and production share one Cloudflare account and zone, so API tokens can't be truly scoped per environment (D-47). Mitigations: staging deploys only reviewed `main`, actions are SHA-pinned, tokens are minimal and expire, and staging Workers verify the `Cf-Access-Jwt-Assertion` JWT as defence in depth. Accepted by Stephen on 2026-12-06; a separate account and domain is not needed.
- A prompt-injected model in the Owner's own client, on a host that ignores app-only visibility, could call `cadence.disable_motif` (D-61). One Motif is unavailable until Stephen re-enables it from the command line; the registry history shows it, and Enable is never reachable from a chat client. Accepted by Stephen on 2026-12-06.
- If the Owner asks his model to act on a Message's full text, an injected Message could steer that model to use *other* Tools in the same client (another Motif's Private reads, a mail connector he has added). Antiphon can't see or stop that. Mitigations: the inbox list holds no raw text; full text is in the email and, where the host supports it, an app-only view; Antiphon's own Tools reach nothing outward (D-95, D-96). Accepted by Stephen on 2026-12-07.
- Claims replayed to the *same* Motif within their 30-second lifetime by something already inside the service-binding network. Reaching that position means Cloudflare-internal compromise; the short lifetime bounds it.
- A released Owner Grant's refresh token works without a second factor until it expires (D-34). The lifetime and the panic button (D-37) bound it.
