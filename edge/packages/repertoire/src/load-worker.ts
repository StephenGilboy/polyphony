// The `workerd` and `worker` entries' loader: wrangler and the Workers pool
// import the .wasm file as a compiled module. Imported before api.ts, which
// reads the limits when it is evaluated.
import * as raw from "../wasm/repertoire_wasm.js";
import wasmModule from "../wasm/repertoire_wasm_bg.wasm";

raw.initSync({ module: wasmModule });
