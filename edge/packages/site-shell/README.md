# @polyphony/site-shell

The page shell Overture's and Fermata's pages share (D-87, D-261), as data. No Worker code lives here, and no Worker reads another Worker's folder.

## The asset manifest

`asset-manifest.json` gives each stylesheet and script Overture serves at `/connect/assets/` its Subresource Integrity value (sha384):

| Name | What it is |
| --- | --- |
| `tokens.css` | The colour tokens, light and dark, one block per accent (D-88, D-120). |
| `overture.css` | Layout, type and the shell's classes below. |
| `accent.js` | A classic script for `<head>`, blocking: applies the visitor's accent before first paint. |
| `page.js` | A module script: reveals the copy button and the accent picker. Overture's pages only. |

Overture writes it: `pnpm run manifest` in `edge/workers/overture` hashes `public/connect/assets/` and writes this file, across packages on purpose. Overture's `test/node/manifest.test.ts` fails when it is stale. This package's own test checks only its shape.

A page links the files in this order, with `integrity` from the manifest (the a11y testkit's markup check requires SRI on every stylesheet and script):

```html
<link rel="stylesheet" href="/connect/assets/tokens.css" integrity="...">
<link rel="stylesheet" href="/connect/assets/overture.css" integrity="...">
<script src="/connect/assets/accent.js" integrity="..."></script>
```

**Release rule (D-261):** a Fermata page links assets only Overture serves, so Fermata's pages leave `held.json` in an environment only once Overture is deployed there.

## The markup contract

- `<html lang="en">`, the viewport meta, and the links above in `<head>`.
- First in `<body>`: `<a class="skip-link" href="#main">Skip to content</a>`.
- `<header class="site-header">` holding `<p class="site-name">` with the site name.
- `<main id="main" tabindex="-1">`, with one `h1`, and `h2` sections.
- `<footer class="site-footer">`.
- Inside `main`: `.panel` (a raised box), `.prompt` (a console line in `pre`), `.button` (44 px), `.status` (a `role="status"` region), `.field` (a label above an input, its hint and error; a radio goes inside its label), `.error-summary` (D-123's focusable list of errors) and `.missing` (a bordered note: something a person should notice, such as FER-0014's box). `SHELL_CLASSES` is this list; a test on each side holds it.
- Colours only through the tokens; no inline style or script (D-86's CSP).
