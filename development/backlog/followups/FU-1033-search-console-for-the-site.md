---
id: FU-1033
picked_up_by: "Once OVT-0016 PR 1 is on production"
status: "open"
---

Nobody can see what Google has indexed of the site, or which descriptions and structured data it refused (OVT-0016). Google's Search Console shows it once the site is verified. Verify by a DNS record in OpenTofu, not by a file or tag in Overture, so no page changes. The record names nothing private, but the account is the Owner's: they start the verification and give the record's value.

Done when the record is applied by the deploy, the site shows as verified, and a runbook says where to look and that the record must stay.
