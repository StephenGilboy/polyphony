// A fixture Worker that loads Counterpoint and Fugue in one isolate, as
// motif-fugue will: its production bundle holds both WASM modules.
import { motifForBinding } from "@polyphony/counterpoint";
import { checkPost } from "@polyphony/fugue";

export default {
  async fetch(request: Request): Promise<Response> {
    return Response.json({ motif: motifForBinding("MOTIF_FUGUE").ok, post: checkPost(await request.text()).ok });
  },
};
