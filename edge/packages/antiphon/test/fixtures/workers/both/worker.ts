// A fixture Worker that loads Counterpoint and Antiphon in one isolate, as
// motif-antiphon will: its production bundle holds both WASM modules.
import { checkVocabulary } from "@polyphony/antiphon";
import { motifForBinding } from "@polyphony/counterpoint";

export default {
  async fetch(request: Request): Promise<Response> {
    return Response.json({ motif: motifForBinding("MOTIF_ANTIPHON").ok, vocabulary: checkVocabulary(await request.text()).ok });
  },
};
