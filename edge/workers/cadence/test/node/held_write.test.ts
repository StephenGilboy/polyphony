// CAD-0013 (D-404), the real thing: Cadence and a two-step Motif as two
// Workers in one local `wrangler dev`, where the runtime cancels a Motif's
// work once Cadence's own execution ends. A write Cadence stopped waiting
// for reaches its second step; a read doesn't; neither does a write longer
// than the hold. A client's disconnect isn't tested: the local runtime
// doesn't cancel on one.
import { type ChildProcess, spawn } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { testToken } from "@polyphony/testkit/authority";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { dryRunEnv, wranglerBin } from "../../../../../development/scripts/edge/bundle.mjs";
import { devConfigs } from "../dev/run.ts";

const cadence = resolve(import.meta.dirname, "..", "..");
const edge = resolve(cadence, "..", "..");
const dir = mkdtempSync(join(tmpdir(), "cadence-held-write-"));
let child: ChildProcess;
let output = "";
let base = "";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function freePort(): Promise<number> {
  return new Promise((done, fail) => {
    const s = createServer();
    s.once("error", fail);
    s.listen(0, "127.0.0.1", () => {
      const { port } = s.address() as { port: number };
      s.close(() => done(port));
    });
  });
}

async function until<T>(what: string, ask: () => Promise<T | undefined>, ms: number): Promise<T> {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const v = await ask().catch(() => undefined);
    if (v !== undefined) return v;
    await sleep(200);
  }
  throw new Error(`${what} took too long; wrangler said:\n${output.slice(-3_000)}`);
}

async function call(name: string, args: Record<string, unknown> = {}): Promise<{ text: string; isError: boolean }> {
  const r = await fetch(`${base}/mcp`, {
    method: "POST",
    headers: { "content-type": "application/json", accept: "application/json, text/event-stream", authorization: `Bearer ${testToken("all")}`, "mcp-protocol-version": "2026-07-28", "mcp-method": "tools/call", "mcp-name": name },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args, _meta: { "io.modelcontextprotocol/protocolVersion": "2026-07-28", "io.modelcontextprotocol/clientInfo": { name: "t", version: "1" }, "io.modelcontextprotocol/clientCapabilities": {} } } }),
  });
  const body = (await r.json()) as { result?: { content: { text: string }[]; isError?: boolean } };
  if (body.result === undefined) throw new Error(`${name}: ${r.status} ${JSON.stringify(body)}`);
  return { text: body.result.content[0]?.text ?? "", isError: body.result.isError === true };
}

const steps = async () => JSON.parse((await call("echo.steps")).text) as Record<string, [number, number]>;

beforeAll(async () => {
  const configs = devConfigs();
  const main = (name: string) => join(cadence, "test", "dev", name);
  writeFileSync(join(dir, "cadence.json"), JSON.stringify({ ...configs.cadence, main: main("slow_write_entry.ts") }));
  writeFileSync(join(dir, "echo.json"), JSON.stringify({ ...configs.echo, main: main("slow_write_motif.ts") }));
  const port = await freePort();
  base = `http://127.0.0.1:${port}`;
  const env: NodeJS.ProcessEnv = { ...dryRunEnv() };
  delete env.WRANGLER_LOG;
  // Its own process group, so workerd goes with it.
  child = spawn(wranglerBin(edge), ["dev", "-c", join(dir, "cadence.json"), "-c", join(dir, "echo.json"), "--ip", "127.0.0.1", "--port", String(port), "--inspector-port", "0", "--persist-to", join(dir, "state"), "--test-scheduled", "--show-interactive-dev-session=false"], { cwd: edge, env, stdio: ["ignore", "pipe", "pipe"], detached: true });
  for (const s of [child.stdout, child.stderr]) s?.on("data", (d: Buffer) => (output += d.toString()));
  // The registry is empty until a probe run, which /__scheduled starts.
  await until("the first probe run", async () => ((await fetch(`${base}/__scheduled`)).ok ? true : undefined), 90_000);
  await until("the Motif's Tools", steps, 60_000);
});

afterAll(() => {
  if (child?.pid !== undefined) {
    try {
      process.kill(-child.pid, "SIGKILL");
    } catch {
      // Already gone.
    }
  }
  rmSync(dir, { recursive: true, force: true });
});

describe("a Motif still working when Cadence stops waiting (acceptance 1, 3, 4)", () => {
  it("finishes a write, once; a read, and a write longer than the hold, are cut part way", async () => {
    // Cadence waits 0.5 s and holds a write for 3 s (test/dev/slow_write_entry.ts).
    const started = Date.now();
    const write = await call("echo.change", { key: "write", ms: 1_500 });
    expect(Date.now() - started).toBeLessThan(1_400);
    // An answer in between each, so timeouts in a row don't open the breaker.
    expect(await steps()).toEqual({ write: [1, 0] });
    const read = await call("echo.look", { key: "read", ms: 1_500 });
    await steps();
    const long = await call("echo.change", { key: "long", ms: 5_000 });
    expect(write.isError && long.isError && read.isError).toBe(true);
    expect(write.text).toContain("may or may not have gone through");
    expect(long.text).toBe(write.text);
    expect(read.text).toBe("The tool failed.");
    await sleep(6_500);
    expect(await steps()).toEqual({ write: [1, 1], read: [1, 0], long: [1, 0] });
    const late = output.split("\n").flatMap((l) => {
      const json = /\{.*\}/.exec(l)?.[0];
      if (json === undefined || !json.includes("motif_late")) return [];
      const r = JSON.parse(json) as { outcome: string; reason: string };
      return [`${r.outcome} ${r.reason}`];
    });
    expect(late.sort()).toEqual(["motif_late tools-call:ok", "motif_late_failed tools-call:cut"]);
  });
});
