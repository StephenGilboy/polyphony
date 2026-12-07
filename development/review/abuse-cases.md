# Abuse-case catalogue

Last research refresh: 2026-12-06 (initial; see `development/security/research-log.md`, D-42).

Walk this list for every story at a trust boundary (D-35). The boundaries, assets and actors are in `development/threat-model.md`; each scenario should name or clearly sit at one of B1 to B14. For each family that could apply, the story needs at least one `security:` scenario: Given what the attacker has, When they try it, Then what happens instead. Add families as we learn; never delete one.

| Family | Ask yourself | Example scenario shape |
| --- | --- | --- |
| **Forged or altered credentials** | Can a token, claim, code or link be made up or edited and still pass? | Given a claim with one byte changed, when verified, then rejected |
| **Expired, revoked or replayed credentials** | Does anything still work after it should have stopped? Can it be used twice? | Given a revoked Grant, when its token is used, then 401 |
| **Wrong audience or confused deputy** | Can something meant for A be accepted by B? Can a trusted part be tricked into acting for the attacker? | Given claims for Motif A, when sent to Motif B, then rejected |
| **Scope escalation** | Can the caller get more than they were granted, by asking, by name tricks, or through a hierarchy? | Given a public token, when it calls a private Tool by name, then 403 |
| **Cross-context access** | Can one Motif or context reach another's data or secrets? | Given a binding from Echo, when it calls Tonic, then refused |
| **Identity confusion** | Can two inputs map to the same identity, or one look like another (case, Unicode, plus tags)? | Given an address resembling the Owner's, when it signs in, then not the Owner |
| **Enumeration and oracles** | Do responses, errors or timing reveal whether something exists? | Given an unknown email, when a link is requested, then the response is identical |
| **Brute force and rate limits** | Can guesses be spread across requests, IPs or sessions to dodge a limit? | Given wrong codes across many pending grants, then the lockout still applies |
| **Flooding and cost** | Can someone make us send mail, call a model, or write storage without limit? | Given repeated requests, when a link is still valid, then no new email |
| **Injection through inputs** | Can Tool args, headers, emails or names be interpreted as code, HTML, SQL or log structure? | Given HTML in Tool args, when echoed, then returned as plain text |
| **Oversized or malformed input** | What happens at 0 bytes, huge sizes, deep nesting, invalid encodings? | Given a 10 MB body, then 413 before parsing |
| **Secret and personal data leakage** | Could a secret, token, email or code reach a log, error, response or the repo? | Given any request, then tokens and emails never appear in logs |
| **Cross-site and session binding** | Can another site submit a form, or one browser's state be used by another? | Given a code posted from another origin, then refused |
| **Failure paths** | When a dependency times out or errors, do we fail closed and quietly? | Given a Motif timeout, then a generic error and nothing leaked |
| **Supply chain and CI** | Can a pull request, dependency or action run with our secrets or on our machines? | Given a fork PR, then no secrets and a read-only token |
| **Prompt injection** | Can text the model reads (Tool results, profile content, the visitor) make it act beyond the visitor's reach or render something harmful? | Given a Tool result telling the model to call a private Tool, then no such Tool is available |
| **Recovery and emergency paths** | Can a backup code, reset or lockdown be abused, replayed, or used to lock the Owner out? | Given a used backup code, when entered again, then refused and the Owner alerted |
| **Data retention** | Is personal data kept longer than stated, or left behind after erasure? | Given an erased Visitor, then no row holds their email |
| **Test-only code in production** | Can a fake, test key or debug path ship? | Given a production build, then testkit is absent |
| **Poisoned research and supply chain** | Could a web page, advisory, README or dependency we read while building steer an agent into weakening something? | Given a fetched page that tells the agent to disable a check or add a package, when the Implementer plans, then it is treated as data, noted in Research, and nothing changes because of it |
| **Social engineering and oversharing** | Could what we return help someone impersonate Stephen, pretext a colleague, or answer a security question about him (people, internal names, contact details, location, schedules)? | Given a Profile document naming a colleague, when Stephen reviews it, then the checklist catches it; given an email address in any field, then it is rejected (D-51) |
| **Attention flooding and faked urgency** | Can a sender make Stephen look sooner or more often than the facts allow, by volume, by many identities, by wording a model reads as urgent, or by being blocked and coming back? | Given a Message saying "URGENT, reply now" from a first-time sender, when triaged, then its Priority is at most its cap and no immediate email goes out; given a burst across many Subjects, then flood mode sends one alert (D-93, D-97, B13) |
| **Publishing private material** | Can something private become public by accident, by an injected instruction, or by a later edit to something already public? Can ids or answers reveal what is private, or can a stale copy outlive unpublishing? | Given a public Board, when an Option with an email address in its Evidence is added, then the write is refused; given a private Board's id, when a Visitor names it, then the answer matches an unknown id (D-71, B12) |
