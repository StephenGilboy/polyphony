# @polyphony/access-gate

Staging's Cloudflare Access gate, shared by the Workers behind it (FER-0014, D-46). Cadence, Fermata and the mail capture use it.

- `accessGate(fetchCerts)` makes one gate per Worker instance. It answers who Access admitted, or a fixed reason that holds nothing from the request (`access:missing`, `access:certs`, or `access:` and Counterpoint's own word).
- `fetchTeamCerts` fetches the team's certs and refuses a redirect.
- The gate holds the certs, and only if Counterpoint can read them as a key list. It fetches them again when they are `CERTS_MAX_AGE_MS` old, or sooner when an assertion names a key they don't have. So a key Access has withdrawn stops working within that age.
- Once a fetch has ended, good or failed, the next one waits until `CERTS_REFETCH_MS` after the request that made it, so after a slow fetch the wait is shorter. Requests that arrive while a fetch is running may each make their own.
- Certs that can't be had refuse the request. A failed fetch leaves the certs the gate holds in use, but never past `CERTS_MAX_AGE_MS`.

Who decides what:

- Whether an assertion is good is Counterpoint's `verifyAccessAssertion`, in Rust. The gate only fetches, holds and asks.
- How the two settings (the team and the audience) are written is `readAccessFacts` in `@polyphony/counterpoint`, because each Worker's config is domain code, which may import Counterpoint and may not import this package (D-30). That one rule is TypeScript, unlike Counterpoint's others: it checks spelling and decides nothing about access.
- What a refusal looks like, and whether its reason is logged, is each Worker's own.

Passing the gate never stands in for a token or a sign-in (D-291). The assertion and the `CF-Access-*` headers are never logged or forwarded.
