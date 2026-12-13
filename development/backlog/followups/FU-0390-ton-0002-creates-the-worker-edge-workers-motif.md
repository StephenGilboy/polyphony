---
id: FU-390
picked_up_by: "TON-0002 (and TON-0003/0004/0006 plans)"
status: "closed: TON-0002 made the Worker from the template, added `@polyphony/tonic` (no WASM) to `domain-imports.mjs`, and re-pointed TON-0003's and TON-0004's paths to `edge/packages/tonic`; TON-0006's `edge/workers/motif-tonic/**` still holds"
---

TON-0002 creates the Worker `edge/workers/motif-tonic` from the Motif template (`new-motif.mjs`) and imports Tonic's domain from `@polyphony/tonic` (`edge/packages/tonic`, TON-0001), which `edge/.oxlintrc.json` already allows in domain code. Its root `wrangler.jsonc` turns on the deploy and the resolving domain-import check for Tonic; that check (`development/scripts/edge/domain-imports.mjs`) then needs `@polyphony/tonic` in its package allowlist, with no WASM file to require. TON-0003, TON-0004 and TON-0006 name `edge/workers/motif-tonic/{src/domain,schema,scripts,test}` paths that now live in `edge/packages/tonic`; their plans re-point them.
