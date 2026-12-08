// A fixture Worker that wrongly imports the test fixtures: its production
// bundle must fail the inspection.
import { createKeys } from "@polyphony/fugue";
import { CURSOR_KEYS, DUPLICATE_KEY_SECRET, FIXTURE_MARKER } from "../../fugue";

export default {
  async fetch(): Promise<Response> {
    return Response.json({ marker: FIXTURE_MARKER, ok: createKeys(DUPLICATE_KEY_SECRET, CURSOR_KEYS).ok });
  },
};
