---
id: FU-1069
picked_up_by: "The next Fermata story that changes the consent page or its headers, or when WebKit bug 327297 gets an answer"
status: "open"
---

FU-1068 found that WebKit sometimes never finishes a page load that leaves a page with `Cross-Origin-Opener-Policy: same-origin` for one without it, or for another origin: the server answers and the old page stays (WebKit bug 327297, reported 2026-10-12, open, no fix). Fermata's and Overture's pages both send that header, so a person who presses Approve and goes back to their app makes such a load. It was seen in Playwright's WebKit on Linux on a busy machine, and the bug's reporter saw it in WebKitGTK. Nobody has tested Safari. Find out whether Safari on macOS and iOS stalls the same way (a loop of loads between two origins with the header, on a busy machine). If it does, weigh what the header protects on the consent page against sign-ins that hang, which is a security choice for the Owner. Otherwise close this with the result.
