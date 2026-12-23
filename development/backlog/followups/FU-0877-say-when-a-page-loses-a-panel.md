---
id: FU-877
picked_up_by: "Its own fix PR"
status: "done: this PR"
---

OVT-0011 PR 2a's review (2026-12-22): since #488 Fugue's public read leaves out a Panel of a kind its list no longer has, and serves the rest. The read is then an ordinary success, so nobody is told; before, `fugue.page`'s log line held the reason `unknown_panel_kind`. Give that line a fixed reason, such as `panel-left-out`, without the kind's name. It needs a word from `fugue-core` beside the answer, never in it: a visitor must see no difference (D-382). To land before the first home Page is published on production (OVT-0011, "The switch", step 2).
