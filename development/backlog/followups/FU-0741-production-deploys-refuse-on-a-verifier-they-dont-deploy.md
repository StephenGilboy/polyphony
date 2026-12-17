---
id: FU-741
picked_up_by: "Its own fix PR"
status: "done: this PR"
---

CAD-0005 (production runs after the launch, 2026-12-17): the deploy's generated-secrets step refused every production run after the first with "pair claims: motif-echo.CADENCE_VERIFYING_KEYS lacks its public key, but the private key exists and can't be read back; rotate the pair (FU-270)". The launch run made production's claims pair and wrote its public half only to the Workers it deployed; Echo never deploys to production (D-280), so it never got one, and the next run counted that as a lost half. A pair's verifier that the run doesn't deploy now gets no half and its absence is no problem; the day it joins the environment's deploy, its missing half is the same refusal as before (rotate the pair, FU-270).
