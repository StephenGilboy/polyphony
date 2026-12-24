// FU-1009: the stand-in for Cloudflare's API keeps a quiet client's
// connection. Node's server hangs up after 5 idle seconds unless told not to,
// and a Wrangler that a busy machine held up for longer then failed.
import { test } from "node:test";
import assert from "node:assert/strict";
import { connect } from "node:net";
import { setTimeout as sleep } from "node:timers/promises";
import { standInApi } from "../stand-in/api.mjs";

test("given a client held up for 8 seconds between two calls, the stand-in answers the second on the same connection", async () => {
  const api = await standInApi();
  const { port, hostname } = new URL(api.url);
  const client = connect(Number(port), hostname);
  let hungUp = false;
  client.on("end", () => (hungUp = true));
  client.on("error", () => (hungUp = true));
  const call = (path) =>
    new Promise((answered, failed) => {
      client.once("data", (d) => answered(String(d)));
      client.once("close", () => failed(new Error(`no answer to ${path}`)));
      client.write(`GET ${path} HTTP/1.1\r\nHost: stand-in\r\n\r\n`);
    });
  try {
    assert.match(await call("/one"), /^HTTP\/1\.1 200 /);
    await sleep(8000);
    assert.equal(hungUp, false, "the stand-in hung up on a quiet client");
    assert.match(await call("/two"), /^HTTP\/1\.1 200 /);
    assert.deepEqual(api.requests.map((r) => r.path), ["/one", "/two"]);
  } finally {
    client.destroy();
    await api.close();
  }
});
