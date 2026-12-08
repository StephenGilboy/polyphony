// A fixture Worker that tries to import the raw WASM bindings by package
// path, which skip every check: its build must fail.
import { check_post } from "@polyphony/fugue/wasm/fugue_wasm.js";

export default {
  async fetch(): Promise<Response> {
    return new Response(check_post("{}"));
  },
};
