---
id: FU-981
picked_up_by: "Its own fix PR"
status: "open"
---

The Owner (2026-12-23) wants the page header to link back to `/`, and its `~` to be the site's icon. Read as: the site name in the header becomes a link to the home page, and the `>_` button from FU-927 (`/connect/assets/favicon.svg`) takes the tilde's place in front of it.

**Where the header is.** Two renderers write `<header class="site-header"><p class="site-name">`, and one stylesheet, Overture's `overture.css`, styles both; the `~` is `.site-name::before` there.

- Overture's `renderPage` (`src/domain/render-html.ts`): `/chat`, `/privacy`, `/terms` and the Fugue Pages at `/pages/<slug>`. Later pages built on it get the header too, such as the connect page (OVT-0004). The home page has no header, on purpose (FU-748: the name is said once, as the h1), and stays that way.
- Fermata's `page` (`src/domain/pages/pages.ts`): every sign-in, consent, Owner code and connections page under `/oauth/`.

**What to watch.**

- One link with one name: the icon and the site name sit in the same link, and the icon is decoration (`alt=""`), so a screen reader says the site's name and nothing else.
- The link is at least 44 px high (D-88), keeps the one focus style with both rings visible inside the header bar, and doesn't rely on colour alone to look like a link. It becomes the second Tab stop, after "Skip to content".
- Contrast in both schemes: the name's `--muted` on `--raised` passes today (6.3:1 light, 4.9:1 dark); a different link or hover colour needs its own row in `contrast.test.ts`. The icon has fixed colours and doesn't follow the accent; look at it on both header colours. It is drawn on a 16 by 16 grid, so show it at 16 px or a multiple.
- Fermata's CSP has `img-src 'none'`, which blocks the icon as an `<img>` and as a CSS background. Since the stylesheet is shared, taking the `~` out of it changes Fermata's pages even if Fermata's code doesn't change. Either keep the `~` for Fermata's markup or let its CSP load the icon. That is a change to the sign-in pages' policy, so it gets its own reasoning and a top-tier review; FU-927's code review round 1 says what `'self'` lets through and names a narrower value.
- On Fermata's pages a link home can take someone away halfway: from a consent page, or from backup codes that are shown only once. Decide there whether the name is a link on every page or only where nothing is lost. Overture's pages can go first, in their own PR.
- The icon comes from Overture's own assets, not from site config, so every site that runs Overture has it. A Fermata without Overture beside it has neither the icon nor the stylesheet (D-261, D-318); the empty `alt` keeps a missing image silent.
- Changing `overture.css` changes its hash: run `pnpm run manifest` in `edge/workers/overture`. The accessibility snapshots of every page with a header change (`test/a11y/__aria__/` in both Workers). `edge/packages/site-shell/README.md` describes the header's markup, and a fix PR may not change it, so that line goes in a backlog PR.

**Other open work** (2026-12-23): OVT-0011's PR 4 (#576) changes how the home page and `/pages/` get their content, not these renderers or the stylesheet. #551 changes one of the chat page's accessibility snapshots, so the second to merge makes it again.

Done when the header on Overture's pages links to `/` with the icon in front of the name, the home page is unchanged, the a11y checks pass in light, dark and forced colours, and Fermata's pages either match or have their reason written down.
