---
group: "2026-12-23 Motif kit (KIT)"
---

### D-407 Polyphony moves to a new Contract version first, and keeps accepting the one before it once a kit is out [PROPOSED 2026-12-23; written by KIT-0001; refines Counterpoint's compatibility rule]
- **The kit has its own version** and names the Contract version it was built with. A Motif's manifest declares that Contract version, as today.
- **Order.** A Contract change reaches Polyphony's production before a kit that uses it is published. Manifests and claims refuse fields they don't know, so the other order fails.
- **One version back.** Today a new Contract minor makes every older Motif incompatible at once. That costs nothing while all Motifs deploy together, and would switch off every outside Motif on the same day. So before Contract's next minor, Cadence learns to accept the previous one too, and a check runs a Motif built with the last published kit against the new Cadence.
- **Not built yet.** There is no kit release to protect, and CTR-0011 stayed within 0.2 (0.2.2). FU-896 holds the work and what triggers it.
- **Retiring a form on purpose** is allowed, and is written in the change's own decision, with the oldest kit that still works.
*Why:* an outside Motif updates when its author gets to it, not when Polyphony deploys.
*Alternatives:* build the check now (it would compare the kit with itself); release Contract 1.0 first (a promise about a contract no outside Motif has used yet); accept every older version (each old form of the claims stays an attack surface).
