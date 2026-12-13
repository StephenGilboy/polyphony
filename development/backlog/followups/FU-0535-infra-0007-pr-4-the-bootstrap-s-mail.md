---
id: FU-535
picked_up_by: "Stephen's first bootstrap run after PR 4"
status: "open"
---

INFRA-0007 PR 4: the bootstrap's mail step reads Cloudflare's `GET /zones/{zone}/email/routing/dns?subdomain=` answer as ready only when it lists records and no missing one (`errors` empty). The paths match provider 5.30.0's; the answer's exact shape for a subdomain isn't in the public docs. At the first real run, confirm a second `--rotate staging-mail` enables nothing; if it enables again, adjust `routingDnsReady` to the real shape.
