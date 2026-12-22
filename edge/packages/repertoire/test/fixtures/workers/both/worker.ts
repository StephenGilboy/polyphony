// A fixture Worker that loads Counterpoint and Repertoire in one isolate, as
// motif-repertoire will: its production bundle holds both WASM modules.
import { motifForBinding } from "@polyphony/counterpoint";
import { themes } from "@polyphony/repertoire";

export default {
  async fetch(request: Request): Promise<Response> {
    return Response.json({ motif: motifForBinding("MOTIF_REPERTOIRE").ok, themes: themes(await request.text(), [], "production").ok });
  },
};
