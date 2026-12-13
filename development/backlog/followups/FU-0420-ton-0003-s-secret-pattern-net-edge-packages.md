---
id: FU-420
picked_up_by: "A Tonic story after TON-0004"
status: "open"
---

TON-0003's secret-pattern net (`edge/packages/tonic/scripts/lib/secrets.ts`) runs only in the publish command. Decide whether it belongs in TON-0001's parser, so Tonic applies it on read too (a change to what parses, so a new version of every stored document must still pass).
