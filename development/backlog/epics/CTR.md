# CTR: Counterpoint
The contract crate and its Worker package. Stories: CTR-0001 types, CTR-0002 claims and signing, CTR-0004 call rules, CTR-0003 WASM and TS with native Web Crypto signing (written). CTR-0005 access policy (written 2026-12-07): the Scope table, grantable_scopes and SubjectId derivation (needed by FER, Cadence, Overture and the Motifs); CTR-0007 and CTR-0008 follow it because they edit the same modules. Later: the Owner TOTP rules arrive with FER-0007, release tagging for private repos, now KIT-0005 (D-405), and CTR-0011 claims that are good for one call (planned in PR #503).
Motif registry and views: CTR-0007 Motif health rules (D-60), CTR-0008 the contract for Motif views (D-62, D-63), both written.
Composed views (D-381 to D-386, written 2026-12-19): CTR-0009 Panel rules (the closed list of Panel kinds, plan_page for a Viewer, each Panel's outcome), after CTR-0007.

Written 2026-12-20: CTR-0010 Counterpoint's input-required ToolResult (FU-090's Counterpoint half): form elicitation requests in one checked flat shape, and the retried call's wire types. After CTR-0004; CAD-0012 and REP-0005 build on it.

Written 2026-12-23: CTR-0011 signed claims are for one call (FU-878, FU-879): only the Scope the Tool needs, the Tool by name and a hash of what is sent with it. After CTR-0010, CAD-0012 and CAD-0013, and before any Motif from outside this repository can be bound.
Written 2026-12-23: CTR-0012 the rules for approving a Motif from another repository (what an approval binds to, when an update asks for more, the wait, Installed Scopes; D-416 to D-418). After KIT-0001 (PR #506), which gives it the checked Release file, and CTR-0011 (PR #503), which edits the same files. FER-0020 to FER-0023 build on it.
