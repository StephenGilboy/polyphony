---
group: "2026-12-09 Publishing the Profile (TON-0003)"
---

### D-318 Fermata is released to staging before Overture [DECIDED 2026-12-11 by Stephen (card: "Yes, staging only"); written by FER-0003; amends D-261's release rule for staging; applies D-256]
- On staging, Fermata leaves `held.json` (to `staging-only.json`) before Overture is deployed there. Its pages still link Overture's shell assets by their stable paths with SRI (D-261), and until Overture is on staging those requests find nothing, so the pages show unstyled: the markup, form, Turnstile and CSP are unchanged, and the a11y testkit's checks still run locally against the real assets.
- Production keeps D-261's rule: Fermata reaches production (CAD-0005, FU-476) only once Overture is deployed there.
- Staging's page settings: `SITE_NAME` is a fixed staging name in Fermata's `env.staging`, `PRIVACY_HREF` is `/privacy` on staging's host (the deploy fills `{{privacy-href}}`, staging only), and `HSTS` is unset, so on (D-262). Production's come with Overture's site config (FU-480).
*Why:* the Owner wants Echo working end to end on staging before any production deploy, and Overture's site config (FU-480) isn't built yet. Staging sits behind Access, so only the Owner and CI see the unstyled pages.
*Alternatives:* deploy Overture to staging first (FU-480's site config and OVT-0007 come before any sign-in can be tried); inline a copy of the styles in Fermata (against D-261 and the CSP).
