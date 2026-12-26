// The __Motif__ Motif's Worker. Reached only over a service binding from Cadence
// (no routes, no workers.dev); every call carries Scope claims that
// Counterpoint checks (D-04, D-24). The class answers `manifest` and `call`
// and nothing else: any other public method would answer over the binding
// with no claims checked. Generic: the Motif template carries this file with
// only the Motif's names changed.
import { motifWorker } from "@polyphony/motif";
import { definition } from "./shell/motif.ts";

export class __Motif__Motif extends motifWorker(definition) {}

export default __Motif__Motif;
