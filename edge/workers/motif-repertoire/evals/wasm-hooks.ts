// Lets plain Node load the Worker's own modules (REP-0006): a `.wasm` import
// is a compiled module, as wrangler gives it to a Worker. Loaded before the
// runner, with `node --import ./evals/wasm-hooks.ts`. OVT-0014 plans the same
// few lines for the chat's evals; a third user moves them to the testkit.
import { readFileSync } from "node:fs";
import { registerHooks } from "node:module";
import { fileURLToPath } from "node:url";

registerHooks({
  load(url, context, next) {
    if (!url.endsWith(".wasm")) return next(url, context);
    const bytes = readFileSync(fileURLToPath(url)).toString("base64");
    return { format: "module", shortCircuit: true, source: `export default new WebAssembly.Module(Buffer.from("${bytes}", "base64"));` };
  },
});
