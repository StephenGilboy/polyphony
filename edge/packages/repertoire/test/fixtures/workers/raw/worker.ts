// A fixture Worker that tries to import the raw WASM bindings by package
// path, which skip every check: its build must fail.
import { themes } from "@polyphony/repertoire/wasm/repertoire_wasm.js";

export default {
  async fetch(): Promise<Response> {
    return new Response(themes("{}", "[]", "production"));
  },
};
