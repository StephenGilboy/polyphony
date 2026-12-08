// The `node` entry's loader (the publish command, FUG-0004): compiles the
// same .wasm file from disk. Imported before api.ts, which reads the limits
// when it is evaluated. Never in a Worker bundle: `exports` has no default.
import { readFileSync } from "node:fs";
import * as raw from "../wasm/fugue_wasm.js";

const bytes = readFileSync(new URL("../wasm/fugue_wasm_bg.wasm", import.meta.url));
raw.initSync({ module: new WebAssembly.Module(bytes) });
