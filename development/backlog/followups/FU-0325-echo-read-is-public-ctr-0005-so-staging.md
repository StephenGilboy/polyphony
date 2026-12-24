---
id: FU-325
picked_up_by: "CAD-0003, FER-0004, or INFRA-0004's FU-330"
status: "done (D-379: each environment offers only its live Motifs' Public scopes, so production doesn't show `echo:read`; the production checks require exactly that set)"
---

`echo:read` is Public (CTR-0005) so staging's CI Subject and Fermata reach Echo; Echo is never bound in production, but `echo:read` appears in production's Public scope set, consent page and PRM. Drop it from what production shows, or accept it, when Echo's production status is settled.
