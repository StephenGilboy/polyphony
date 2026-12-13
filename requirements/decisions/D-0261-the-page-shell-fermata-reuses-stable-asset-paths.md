---
group: "2026-12-09 Publishing the Profile (TON-0003)"
---

### D-261 The page shell Fermata reuses: stable asset paths and an SRI manifest in a data-only package [PROPOSED 2026-12-09; written by OVT-0001; refines D-87]
- Overture serves its token stylesheet, site stylesheet and scripts at stable names under `/connect/assets/` (`tokens.css`, `overture.css`, `accent.js`, `page.js`).
- Their SRI hashes (`sha384`) are in `asset-manifest.json` in the data-only workspace package `@polyphony/site-shell`, with the page-shell markup contract in its README (skip link first, `header.site-header`, `main#main`, `footer.site-footer`, and the classes `.panel`, `.field` and `.error-summary`). Overture's `manifest` script regenerates it from Overture's assets, and an Overture test fails when it is stale. Fermata imports the manifest as JSON data; no Worker reads another Worker's folder or code.
- **Release rule:** Fermata's pages leave `held.json` in an environment only once Overture is deployed there, since otherwise they link assets nobody serves. The PR that takes Fermata off `held.json` checks it.
*Why:* D-87 wants one look across two Workers without shared code or cookies; SRI on every stylesheet and script (ACC-0001) needs the hashes where Fermata can read them.
*Alternatives:* Fermata reading Overture's folder (one Worker's files reaching into another's); inlining the CSS in each Worker (two copies, and against the CSP without `'unsafe-inline'`); assets without SRI (refused by the a11y testkit's markup check).
