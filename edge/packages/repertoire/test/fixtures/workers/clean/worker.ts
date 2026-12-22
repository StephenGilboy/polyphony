// A fixture Worker that uses only @polyphony/repertoire's API, as REP-0003
// will: its production bundle holds the WASM whose exports equal the
// committed list.
import { limits, themes } from "@polyphony/repertoire";

export default {
  async fetch(request: Request): Promise<Response> {
    const r = themes(await request.text(), [], "production");
    return Response.json({ ok: r.ok, caps: Object.keys(limits().bytes).length });
  },
};
