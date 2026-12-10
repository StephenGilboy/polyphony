// Staging's mail capture store (D-280, INFRA-0007), first slice: the Worker
// exists so the environment and deploy rules have a real target. It answers
// every request with a fixed 404 and keeps nothing; the email() handler, the
// store and the Access-checked reader arrive in the next slices.
const HEADERS = { "content-type": "application/json", "cache-control": "no-store", "x-content-type-options": "nosniff" };

export default {
  async fetch(): Promise<Response> {
    return new Response(JSON.stringify({ error: "not_found" }), { status: 404, headers: HEADERS });
  },
};
