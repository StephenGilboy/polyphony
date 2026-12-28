---
id: FU-1068
picked_up_by: "Its own fix PR"
status: "done: this PR"
---

The nightly a11y run on `main` failed twice with nothing wrong on a page. On Dec 26 (run 51889125170) Playwright's Firefox reported a click on Fermata's sign-in button that the page never got, so the form "did not post" with JavaScript off (`checkFormFlow`, `edge/packages/a11y-testkit/src/browser/sound.ts`). On Dec 27 (run 52049605597) WebKit never finished leaving Fermata's sign-in page for another origin, though the answer had arrived, so the Referer test waited 10 minutes (`edge/workers/fermata/test/a11y/forms.spec.ts`). The second is WebKit bug 327297: a page load that switches browsing context group, which our `Cross-Origin-Opener-Policy: same-origin` asks for, sometimes never completes. Make the form check click again only when the first click never landed, and make the Referer test wait for the request it is about.
