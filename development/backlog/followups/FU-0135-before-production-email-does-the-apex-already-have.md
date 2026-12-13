---
id: FU-135
picked_up_by: "Email-domain onboarding (human-gated), FER-0003, ANT-0005, CAD-0005"
status: "open"
---

Before production email: does the apex already have mail records (MX, SPF, DKIM) that sending or routing would disturb? Staging's capture can likely use `staging.` (Polyphony's own, D-44) through `infra/modules/email`'s `routing_subdomain`, with no apex MX change.
