---
id: FU-1032
picked_up_by: "After FUG-0010 PR 3 and OVT-0002 PR 5"
status: "open"
---

FUG-0010's `Sitemap:` line in `/robots.txt` names the Atom feed, which holds only the newest Posts. Older Posts, and Pages, reach a search engine only by links. A sitemap needs both public lists: the Pages that OVT-0002 PR 5 lists, and every listed Post (FU-931).

Done when `/robots.txt` names a sitemap that holds the address of every published Page and Post the Owner hasn't turned off the lists, and none that is turned off, unpublished or never published.
