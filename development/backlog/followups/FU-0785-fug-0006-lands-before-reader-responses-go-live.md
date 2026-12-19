---
id: FU-785
picked_up_by: "FUG-0006"
status: "open"
release: FUG-0011
---

Dec 19 security review: until FUG-0006 (moderation) is built, a Response that is dropped or never queued keeps its full text, with nothing to clear it (D-118 as amended). FUG-0006 isn't in FUG-0011's `depends_on`. It must be done before reader responses are on in production: before FUG-0011's production approval, or with responses off there until it lands.
