// A fixture Worker that uses only @polyphony/antiphon's API, as ANT-0003
// will: its production bundle holds the WASM whose exports equal the
// committed list.
import { checkVocabulary, limits } from "@polyphony/antiphon";

export default {
  async fetch(request: Request): Promise<Response> {
    const r = checkVocabulary(await request.text());
    return Response.json({ ok: r.ok, caps: Object.keys(limits().bytes).length });
  },
};
