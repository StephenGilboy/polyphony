---
id: FU-815
picked_up_by: "A CTR Contract story"
status: "open"
---

CAD-0006 (plan risks, filed as FU-574 in the plan but never written as a file): a Motif's `manifest()` answer reaches Cadence's probe as one RPC string of up to 32 MiB (Cloudflare's serialized RPC limit). `@polyphony/counterpoint`'s `boundProbeAnswer` keeps an oversized or ill-formed answer from being copied into WASM or sent on to the registry, but the whole string is already in Cadence's memory when it arrives. A bounded or streamed manifest RPC (a Contract change, which D-60 avoided) would let Cadence stop reading at Counterpoint's manifest limit.
