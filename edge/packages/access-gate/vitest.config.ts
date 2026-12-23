// Everything runs inside the Workers runtime, with Counterpoint's real WASM
// and Web Crypto. Outbound fetches go to the testkit's stand-in for Access's
// certs endpoint, so the real fetchTeamCerts runs in workerd (FU-561).
import { cloudflareTest } from "@cloudflare/vitest-plugin";
import { accessCertsOutbound } from "@polyphony/testkit/access";
import { defineConfig } from "vitest/config";

export default defineConfig({
  plugins: [cloudflareTest({ wrangler: { configPath: "./test/wrangler.jsonc" }, miniflare: { outboundService: accessCertsOutbound } })],
  // The first test pays the runtime's cold start (FU-454).
  test: { name: "workers", include: ["test/*.test.ts"], testTimeout: 20_000 },
});
