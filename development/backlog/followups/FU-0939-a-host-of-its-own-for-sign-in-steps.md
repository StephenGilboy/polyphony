---
id: FU-939
picked_up_by: "FER-0015"
status: "open"
---

FER-0019's third plan review: a stronger separation for sign-in steps. Fermata would also answer on a second host that Overture never serves, for example a subdomain, and the steps that make a new authenticator, backup codes or a passkey would happen only there. Decide it **before FER-0015 is built**, because a passkey is tied to the host it was made on, and moving later would mean making every passkey again. It costs a hostname, routes, host checks and a deploy change in each environment, all the Owner's merges. To settle: the host's name, whether every sign-in page moves or only these steps, how it fits FER-0013's confirm page and the Grants session's cookie, and staging behind Access.
