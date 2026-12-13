---
id: FU-707
picked_up_by: "INFRA-0004 (drift)"
status: "open"
---

FU-706: the weekly drift check can't see the repository's seven merge settings (GitHub shows them only to a token with contents read and write), so it reports them as not checked. Check them another way, for example a read-only check run with Stephen's own login, and never by giving `GH_SETTINGS_READ_TOKEN` contents write.
