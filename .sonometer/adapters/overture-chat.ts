// How Sonometer reaches the public chat (OVT-0019). The code is in
// edge/workers/overture/evals/sonometer/. Counterpoint's WASM loads only after
// its hooks are there, hence the second import inside the module.
import "../../edge/workers/overture/evals/wasm-hooks.ts";

const { shipped } = await import("../../edge/workers/overture/evals/sonometer/shipped.ts");

export default shipped(process.env);
