// What the __Motif__ Motif gives the shared pipeline (@polyphony/motif, KIT-0002):
// its id, the environments it serves, its manifest, its argument check and
// its Tools. The package checks every call before any of them runs.
// Generic: the Motif template carries this file with only the Motif's names
// changed.
import type { MotifDefinition } from "@polyphony/motif";
import { type Args, parseArgs } from "../domain/args.ts";
import { MOTIF, __motif__Manifest } from "../domain/manifest.ts";
import { runTool } from "../domain/tools.ts";

export const definition: MotifDefinition<Args> = {
  motif: MOTIF,
  // Not production: D-18 keeps Echo out of it, and a new Motif starts so.
  environments: ["local", "staging"],
  manifest: __motif__Manifest,
  parseArgs,
  runTool: (args) => ({ result: runTool(args) }),
};
