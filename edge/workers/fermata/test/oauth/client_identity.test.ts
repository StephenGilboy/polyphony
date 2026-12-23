// FER-0014 (FU-731): clientIdentity against the pinned library's own
// describeConsent, in the Workers runtime. Whatever the library calls
// loopback shows the box, and the two agree on which client ids are a
// metadata document's URL, so a version bump that changes either fails here.
import type { AuthRequest } from "@cloudflare/workers-oauth-provider";
import { afterEach, describe, expect, it, vi } from "vitest";
import { clientIdentity } from "../../src/domain/oauth/client_identity.ts";
import { hostOf } from "../../src/shell/oauth/link.ts";
import { serverFor } from "../../src/shell/oauth/server.ts";
import { freshStorePerTest } from "../storage/fixtures.ts";
import { fermataFor, registered } from "./harness.ts";

freshStorePerTest();
afterEach(() => {
  vi.unstubAllGlobals();
});

const DOCUMENT = "https://apps.example.test/client.json";
const REDIRECTS = [
  "http://localhost/cb",
  "http://localhost:8080/cb",
  "https://localhost/cb",
  "http://127.0.0.1:33418/cb",
  "http://127.1/cb",
  "http://127.9.9.9/cb",
  "http://[::1]:8080/cb",
  "https://client.example.test/cb",
  "https://client.example.test:8443/cb",
  "https://localhost.example.test/cb",
  "https://192.0.2.7/cb",
];

async function facts(clientId: string, redirectUri: string, f: ReturnType<typeof fermataFor>) {
  const server = await serverFor(f.env);
  if (server === null) throw new Error("no server");
  return server.getOAuthApi(f.env).describeConsent({ clientId, redirectUri, scope: [] } as unknown as AuthRequest);
}

describe("given the library's own consent facts", () => {
  it("then every redirect it calls loopback shows the box, and every website it names shows none", async () => {
    const f = fermataFor();
    const clientId = await registered(f);
    let loopback = 0;
    for (const uri of REDIRECTS) {
      const theirs = await facts(clientId, uri, f);
      expect(clientIdentity(clientId, hostOf(uri)).returnsToDevice, uri).toBe(theirs.redirectIsLoopback);
      if (theirs.redirectIsLoopback) loopback++;
    }
    expect(loopback).toBe(7);
  });

  it("then a client the library knows by a metadata document is said to come from that document's host, and one that registered itself is not", async () => {
    const f = fermataFor();
    vi.stubGlobal("fetch", async () => Response.json({ client_id: DOCUMENT, client_name: "Fixture CIMD Client", redirect_uris: ["https://client.example.test/cb"], token_endpoint_auth_method: "none" }));
    const theirs = await facts(DOCUMENT, "https://client.example.test/cb", f);
    expect(theirs.clientDomain).toBe("apps.example.test");
    expect(clientIdentity(DOCUMENT, "client.example.test").source).toEqual({ kind: "published", host: theirs.clientDomain });
    const clientId = await registered(f);
    expect((await facts(clientId, "https://client.example.test/cb", f)).clientDomain).toBeUndefined();
    expect(clientIdentity(clientId, "client.example.test").source).toEqual({ kind: "self_chosen" });
  });
});
