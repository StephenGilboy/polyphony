---
id: FU-474
picked_up_by: "FER-0007"
status: "done (FER-0007: the approval becomes a Pending owner grant, released by the authenticator's code)"
---

FER-0004 (D-34): fill the `Held` branch of `decideAuthorization` (`edge/workers/fermata/src/domain/oauth/`) with the Pending owner grant; until then an Owner authorization that would grant a Private scope is refused with `access_denied`.
