// A fixture Worker that wrongly imports the testkit's claims module: its
// production bundle must fail assertNoTestMaterial.
import { verifyClaims } from "@polyphony/counterpoint";
import { TEST_KEY, testClaims } from "@polyphony/testkit/claims";

export default {
  async fetch(): Promise<Response> {
    return Response.json({ kid: TEST_KEY.kid, jwk: TEST_KEY.jwk, claims: testClaims(), verify: typeof verifyClaims });
  },
};
