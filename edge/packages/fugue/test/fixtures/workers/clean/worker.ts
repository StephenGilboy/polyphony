// A fixture Worker that uses only @polyphony/fugue's API, as FUG-0003 will:
// its production bundle must hold no fixture, test key or marker, and no
// Node entry or node:fs.
import { checkPost, limits } from "@polyphony/fugue";

export default {
  async fetch(request: Request): Promise<Response> {
    const r = checkPost(await request.text());
    return Response.json({ ok: r.ok, caps: Object.keys(limits().bytes).length });
  },
};
