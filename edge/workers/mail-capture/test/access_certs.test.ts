// FU-561: the real fetchTeamCerts, in workerd, against the testkit's
// stand-in for Access's certs endpoint (Miniflare's outboundService; see
// vitest.config.ts). The other gate tests inject fetchCerts, so they never
// ran this fetch: `redirect: "error"` throws a TypeError in workerd without
// the fetch_redirect_error compatibility flag, and staging refused every
// assertion with no failing test.
import { ACCESS_CERTS_BODY, REDIRECTING_ACCESS_TEAM, TEST_ACCESS_TEAM } from "@polyphony/testkit/access";
import { describe, expect, it } from "vitest";
import { fetchTeamCerts } from "../src/shell/access_gate.ts";

describe("fetchTeamCerts in workerd (FU-561)", () => {
  it("returns the team's certs text when they answer 200", async () => {
    await expect(fetchTeamCerts(TEST_ACCESS_TEAM)).resolves.toBe(ACCESS_CERTS_BODY);
  });

  it("refuses a redirect rather than following it to certs it would otherwise get", async () => {
    await expect(fetchTeamCerts(REDIRECTING_ACCESS_TEAM)).rejects.toThrow("certs answered 302");
  });

  it("refuses any other answer", async () => {
    await expect(fetchTeamCerts("https://polyphony-testkit-down.cloudflareaccess.example.test")).rejects.toThrow("certs answered 503");
  });
});
