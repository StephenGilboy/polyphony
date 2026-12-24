// Lets plain Node load Counterpoint's WASM as a Worker does: a `.wasm` file
// imports as a compiled module, which Node would otherwise try to link.
// Load it before the runner: node --import ./evals/wasm-hooks.ts evals/run.ts
import { readFileSync } from "node:fs";
import { registerHooks } from "node:module";
import { fileURLToPath } from "node:url";

registerHooks({
  load(url, context, nextLoad) {
    if (!url.endsWith(".wasm")) return nextLoad(url, context);
    const bytes = readFileSync(fileURLToPath(url)).toString("base64");
    return { format: "module", shortCircuit: true, source: `export default new WebAssembly.Module(Buffer.from("${bytes}", "base64"));` };
  },
});
