// Antiphon's domain as the pipeline runs it (ANT-0003): its id, manifest,
// argument check and Tool flows. In its own module so the tests can run the
// same pipeline in-process with chosen bindings (test/fixtures/direct.ts).
import { type Args, parseArgs } from "../domain/args.ts";
import { MOTIF, antiphonManifest } from "../domain/manifest.ts";
import type { MotifDomain } from "./motif.ts";
import { runTool } from "./tools.ts";

export const antiphonDomain: MotifDomain<Args> = { motif: MOTIF, manifest: antiphonManifest, parseArgs, runTool };
