---
id: FU-927
picked_up_by: "Its own fix PR"
status: "done: this PR"
---

Overture's pages name no icon, so a browser tab shows the blank default and the browser asks for `/favicon.ico`, which nothing serves. The page CSP has `img-src 'none'`, which also refuses an icon a page does name. Serve one from the page shell's assets, link it from every Overture page, and let the CSP load images from the site itself only.
