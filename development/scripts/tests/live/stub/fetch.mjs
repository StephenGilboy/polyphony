// Preloaded with --import by live.test.sh's stand-in `node`: the suite's
// fetch becomes the in-process fake (unit/fake.mjs), misbehaving as
// $LIVE_FAKE_MISBEHAVE says, so the hook never reaches the network. The hook
// reads the repo's own component lists, where staging deploys Echo, Tonic and
// (FUG-0011) Fugue, so the fake binds the same Motifs.
import { fakeWorld } from "../unit/fake.mjs";

globalThis.fetch = fakeWorld({ misbehave: process.env.LIVE_FAKE_MISBEHAVE || null, motifs: ["echo", "tonic", "fugue", "repertoire"] }).fetch;
