// A fixture Worker that tries to import the raw WASM bindings, which skip
// the signature check: its build must fail.
import { split } from "@polyphony/counterpoint/wasm/counterpoint_wasm.js";

export default {
  async fetch(): Promise<Response> {
    return new Response(split("x"));
  },
};
