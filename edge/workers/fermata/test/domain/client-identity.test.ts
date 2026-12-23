// FER-0014 (FU-731): what a person is told about an app from its client id
// and the host access goes back to. The same facts from the library itself
// are compared in test/oauth/client_identity.test.ts.
import { describe, expect, it } from "vitest";
import { clientIdentity } from "../../src/domain/oauth/client_identity.ts";

const source = (id: string) => clientIdentity(id, "client.example.test").source;
const returnsToDevice = (host: string) => clientIdentity("registered", host).returnsToDevice;

describe("given a client id, when its app is described", () => {
  it.each([
    ["https://apps.example.test/client.json", "apps.example.test"],
    ["https://apps.example.test/", "apps.example.test"],
    ["HTTPS://APPS.EXAMPLE.TEST/client.json", "apps.example.test"],
    ["https://apps.example.test:443/client.json", "apps.example.test"],
    ["https://apps.example.test:8443/client.json", "apps.example.test:8443"],
  ])("then %s is a metadata document published at %s", (id, host) => {
    expect(source(id)).toEqual({ kind: "published", host });
  });

  it.each(["Xy12AbCd34", "apps.example.test/client.json", "https://apps.example.test", "https://apps.example.test?a=/b", "http://apps.example.test/client.json", "ftp://apps.example.test/x", "https://", "https:///", "https://[/x", ""])(
    "then %j names no metadata document, so the app chose its own name",
    (id) => {
      expect(source(id)).toEqual({ kind: "self_chosen" });
    },
  );
});

describe("security: given a client id made to mislead, when its host is shown", () => {
  it.each([
    ["user info that looks like a host", "https://claude.ai@evil.example.test/client.json", "evil.example.test"],
    ["user info with a password", "https://claude.ai:443@evil.example.test/client.json", "evil.example.test"],
    ["a look-alike Unicode host", "https://cl\u0430ude.ai/client.json", "xn--clude-5ve.ai"],
    ["full-width letters", "https://\uff45vil.example.test/client.json", "evil.example.test"],
    ["a long path naming another host", `https://evil.example.test/${"claude.ai/".repeat(40)}client.json`, "evil.example.test"],
    ["a query and a fragment naming another host", "https://evil.example.test/c?u=https://claude.ai/#claude.ai", "evil.example.test"],
  ])("then %s leaves only the ASCII host", (_what, id, host) => {
    expect(source(id)).toEqual({ kind: "published", host });
  });

  it("then for every mix of user info, host, port, path and query, only the ASCII host and any port that isn't the default come out", () => {
    const users = ["", "SECRETUSER@", "SECRETUSER:SECRETPASS@", "a.example%40SECRETUSER@"];
    const hosts = ["apps.example.test", "APPS.example.test", "b\u00fccher.example.test", "192.0.2.7", "[2001:db8::1]"];
    const ports = ["", ":443", ":8443"];
    const rest = ["/", "/SECRETPATH", "/%2e%2e/SECRETPATH/@x", "/c?SECRETQUERY=1", "/c#SECRETHASH"];
    let seen = 0;
    for (const u of users) for (const h of hosts) for (const p of ports) for (const r of rest) {
      const id = `https://${u}${h}${p}${r}`;
      const s = source(id);
      if (s.kind !== "published") throw new Error(id);
      expect(s.host, id).toMatch(/^([a-z0-9.-]+|\[[0-9a-f:]+\])(:8443)?$/);
      expect(s.host.endsWith(":8443"), id).toBe(p === ":8443");
      seen++;
    }
    expect(seen).toBe(users.length * hosts.length * ports.length * rest.length);
  });
});

describe("given the host access goes back to, when the app is described", () => {
  it.each(["client.example.test", "client.example.test:8443", "client.example.test:80", "localhost.example.test", "notlocalhost", "127.example.test", "127.0.0.1.example.test", "128.0.0.1", "10.0.0.1", "192.0.2.7:8080", "[2001:db8::1]", "[::2]", "[::ffff:c000:207]:8080", "xn--bcher-kva.example.test"])("then %s is not this device", (host) => {
    expect(returnsToDevice(host)).toBe(false);
  });
});

describe("security: given a way back to this device, however it is written, when the app is described", () => {
  it.each(["localhost", "localhost:8080", "localhost.", "app.localhost", "app.localhost.:3000", "a.b.localhost", "127.0.0.1", "127.0.0.1:33418", "127.255.255.254", "[::1]", "[::1]:8080", "[::ffff:7f00:1]", "[::ffff:7f00:1]:8080", "[::ffff:7fff:fffe]", "0.0.0.0", "0.0.0.0:80", "[::]", "[::]:3000", "[::ffff:0:0]"])("then %s is this device", (host) => {
    expect(returnsToDevice(host)).toBe(true);
  });

  it.each(["http://127.1/cb", "http://0/cb", "http://2130706433/cb", "http://0x7f.1:9/cb", "http://127.0.0.1./cb", "http://LOCALHOST:8080/cb", "http://[::ffff:127.0.0.1]:8080/cb", "http://[0:0:0:0:0:0:0:1]/cb"])("then the redirect %s, as the URL parser hands its host over, is this device", (uri) => {
    expect(returnsToDevice(new URL(uri).host)).toBe(true);
  });

  it.each(["", " ", "not a host", "a/b", "user@client.example.test", "client.example.test/path", "client.example.test:99999", "[::1", "127.1", "CLIENT.example.test"])("then %j, which can't be read as a host the URL parser wrote, counts as this device", (host) => {
    expect(returnsToDevice(host)).toBe(true);
  });
});
