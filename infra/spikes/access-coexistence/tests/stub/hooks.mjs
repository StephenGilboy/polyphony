// node --import this: resolves `cloudflare:workers` to the stub, so the probe
// Worker's modules load under node with no workerd.
import { registerHooks } from "node:module";

const stub = new URL("./cloudflare-workers.mjs", import.meta.url).href;
registerHooks({
  resolve(specifier, context, next) {
    if (specifier === "cloudflare:workers") return { url: stub, shortCircuit: true };
    return next(specifier, context);
  },
});
