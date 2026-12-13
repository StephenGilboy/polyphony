---
id: FU-540
picked_up_by: "Stephen, after the first month with the variables"
status: "open"
---

INFRA-0008 (D-285): evaluate the cloud environment's Network secrets for the agents' Access pair (attached at the egress proxy for the staging host only, never visible to the session). They live at the same TLS-re-terminating proxy, so they move the pair out of the session, not out of the provider's proxy; and the live suite's refusal scenarios must still be able to send no pair or a made-up one to the same host.
