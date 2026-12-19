---
id: FU-799
picked_up_by: "OVT-0011"
status: "open"
release: OVT-0011
---

Retire SITE_DESCRIPTION, AGENT_EXAMPLES and SHOWCASE (D-383) once production's home Page is published through Fugue: remove the keys from Overture's config check, the bootstrap's variable, the environments fixtures and the samples, with a guard test that fails while any of them is still read. Closes FU-781.
