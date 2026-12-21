// The `node` entry's loader (REP-0007): compiles the same .wasm file from
// disk. Imported before api.ts, which reads the limits when it is evaluated.
// Never in a Worker bundle: `exports` has no default.
import { readFileSync } from "node:fs";
import * as raw from "../wasm/repertoire_wasm.js";

const bytes = readFileSync(new URL("../wasm/repertoire_wasm_bg.wasm", import.meta.url));
raw.initSync({ module: new WebAssembly.Module(bytes) });
