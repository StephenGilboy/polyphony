// A fixture Worker that uses only @polyphony/counterpoint's API, as a Motif
// would: its production bundle must pass assertNoTestMaterial.
import { createVerifyingKeys, verifyClaims } from "@polyphony/counterpoint";

export default {
  async fetch(request: Request): Promise<Response> {
    const keys = await createVerifyingKeys("https://cadence.example.invalid/mcp", []);
    if (!keys.ok) return Response.json(keys.error, { status: 500 });
    const r = await verifyClaims(request.headers.get("x-claims") ?? "", keys.value, "echo", Math.floor(Date.now() / 1000));
    return Response.json(r.ok ? r.value.claims : r.error);
  },
};
