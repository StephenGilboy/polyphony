// `@polyphony/motif`: how a Motif answers calls (KIT-0002). Shell code only;
// a Motif's domain imports `@polyphony/motif/domain`. No step of the
// pipeline is exported on its own, so none can be used without the rest.
export { type Admitted, type Caller, type Configured, type Context, type MotifDefinition, type MotifEnv, type OwnFields, type Ran, type Refused, type ToolContext, handleCall, manifestJson } from "./shell/motif.ts";
export { type MotifCalls, type MotifWorker, motifWorker } from "./shell/worker.ts";
