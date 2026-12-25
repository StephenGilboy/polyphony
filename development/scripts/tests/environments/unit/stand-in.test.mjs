// FU-1009: two ways the guard's output tests failed at random. The backup keys
// they draw could hold a number the tests look for as a leaked setting. And
// the stand-in for Cloudflare's API hung up on a client that was quiet for
// 5 seconds, Node's default, as a Wrangler that a busy machine holds up is.
import { test } from "node:test";
import assert from "node:assert/strict";
import { connect } from "node:net";
import { setTimeout as sleep } from "node:timers/promises";
import { standInApi } from "../stand-in/api.mjs";
import { DEPLOY_ENV, drawUnmarked, marks, privateSettings, shown } from "../stand-in/tree.mjs";

const SETS = [privateSettings("a"), privateSettings("b")];

test("given drawn keys that hold a marked number of either set by chance, they are drawn again until none does", () => {
  for (const set of SETS)
    for (const mark of marks(set)) {
      const draws = [{ key: `x${mark}y` }, { key: `${mark}` }, { key: "no mark" }];
      assert.deepEqual(drawUnmarked(() => draws.shift()), { key: "no mark" }, mark);
    }
});

test("given the deploy config the guard's output tests run with, it holds no mark, so a mark they find is a private setting", () => {
  for (const set of SETS) assert.deepEqual(shown(JSON.stringify(DEPLOY_ENV), set), []);
});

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
