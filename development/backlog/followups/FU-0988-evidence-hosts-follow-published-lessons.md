---
id: FU-988
picked_up_by: "REP-0021"
status: "done (REP-0021: a new site is confirmed by name in the Owner's form, and the four numbers are constants in code)"
---

A Lesson that links to a host outside `evidence_hosts` still needs a config change and a deploy. After REP-0020, let a new host follow the same way: allowed on a Proposal, confirmed by its exact name in its own box on the approval form, known once a published Lesson links to it, gone when the last such Lesson is withdrawn. Refuse `xn--` names, since a look-alike host is the risk. In the same story, decide whether `shelf_expiry_days`, `approval_expiry_minutes`, `max_import_batch` and `max_open_proposals` become constants in code: none of them guards against an attacker while only the Owner can import, but D-345 puts caps in config, and `max_open_proposals` matters more once agents can propose (REP-0004). `private_terms` and `security_themes` stay in the deployed config: they are safety checks, and the app must not be able to loosen them. Found while planning REP-0020.
