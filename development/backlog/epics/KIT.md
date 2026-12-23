# KIT: Motifs from other repositories
A Motif that lives in its own repository, is written against one package, and is installed by the Owner without a Polyphony release. D-05 has promised this since the start. The design was reviewed three times and its riskiest parts were tried on real Cloudflare on 2026-12-22 (57 checks, made-up data).

Phase 1, the Motif kit (D-405 to D-407, written 2026-12-23): KIT-0001 the Release file and its rules, KIT-0002 one shared call pipeline for every Motif, KIT-0003 the `@polyphony/motif-kit` package with a stand-in Cadence and a starter Motif, KIT-0004 `motif check` and `motif release`, KIT-0005 publishing the kit, KIT-0006 `motif dev`. **Done when** a Motif outside this repository, holding nothing of ours but the published package, passes its tests.

**Order.** KIT-0001 can start at once; it touches only Counterpoint. KIT-0002 waits for CTR-0011, which changes the same files in every Motif. KIT-0003 needs both. KIT-0004 and KIT-0006 follow it, in either order, and KIT-0005 follows KIT-0004. Nothing here creates a Cloudflare resource or changes what production answers.

**Not in phase 1, and why.** The kit runs a Motif only against its stand-in, so phase 1 builds no part that installs, approves or hosts one:
- *Phase 2, approval.* Fermata records what may run and shows it in plain words. Needs the Owner's browser session and fresh codes (FER-0013, and CAD-0014's list of Tools the Owner's pages may use, both planned in PR #509), and FU-324's answer (Installed Scopes, Owner-only, never in the public table).
  Its pages were picked by Stephen from a design board on 2026-12-22, and phase 2's plan records them as decisions: name the repository on a "Your Motifs" page; approve on one page of plain sentences, with the author's own words in quotes and everything else written by Polyphony from the rules it enforces; approve a Motif once there, then choose what each app may use as it connects, with a code each time; one email when a version starts its wait, none for a Motif that waits 0 days; a list in rows; and removing keeps the data unless the Owner chooses to delete it.
- *Phase 3, hosting.* A Worker (working name Segue) loads each approved release into its own sandbox and stands between it and everything else; Cadence learns to route to it. Needs FU-744 (verifying keys an outside Motif can get) and amends D-02, D-10, D-34, D-46, D-47, D-60, D-61 and D-379 in its own decisions. Request-level address rules, secrets and private files join the Release file here, with the part that enforces them.
- *Phase 4, installing, updates and copies.* Builds on OPS-0005.
- *Phase 5, the first private Motif.*

**How an outside Motif looks on the site.** Overture draws it, with Panel kinds any Motif can use, and builds a new kind when a Motif has a good reason (D-408, FU-898). Its own views inside a chat client (D-62) are refused in the first Release file format: they are the author's code in the Owner's client, and Cadence doesn't serve views yet (CAD-0009). Allowing them later is a decision of its own.

**The gate.** The first story that binds, installs or runs a Motif from another repository, on any deployed environment, names CTR-0011 in its `depends_on` (FU-879): until claims are good for one call only, a hostile Motif could reuse what it is sent.
