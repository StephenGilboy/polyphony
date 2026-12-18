// A fixture Worker that tries to import the raw WASM bindings by package
// path, which skip every check: its build must fail.
import { check_vocabulary } from "@polyphony/antiphon/wasm/antiphon_wasm.js";

export default {
  async fetch(): Promise<Response> {
    return new Response(check_vocabulary("{}"));
  },
};
