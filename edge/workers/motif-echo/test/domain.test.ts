// Echo's own domain (MOT-0001): the replies, the manifest and the argument
// check, as pure functions.
import { CONTRACT_VERSION, parseManifest } from "@polyphony/counterpoint";
import { describe, expect, it } from "vitest";
import { parseArgs } from "../src/domain/args.ts";
import { echoManifest } from "../src/domain/manifest.ts";
import { HELLO, PING_REPLY, POLO, reply } from "../src/domain/reply.ts";
import { runTool } from "../src/domain/tools.ts";

// The story's lines, byte for byte.
const STORY_PING = "64 bytes from 127.0.0.1: icmp_seq=1 ttl=64 time=0.042 ms";
const STORY_HELLO = "Hello, World!";

describe("the replies are a pure function in src/domain", () => {
  it("greets with Hello, World!", () => {
    expect(HELLO).toBe(STORY_HELLO);
  });

  it.each([["Marco"], ["marco"], ["MARCO"], ["mArCo"], ["  MARCO\n"], ["\tmarco "], [" Marco "]])("answers %j with Polo", (said) => {
    expect(reply(said)).toBe(POLO);
    expect(POLO).toBe("Polo");
  });

  it.each([["ping"], ["PING"], ["Ping"], [" ping\n"], ["\r\nPiNg\t"]])("answers %j with the fixed loopback line", (said) => {
    expect(reply(said)).toBe(STORY_PING);
  });

  it("pins the loopback line to the story's, byte for byte", () => {
    expect(PING_REPLY).toBe(STORY_PING);
    expect(new TextEncoder().encode(PING_REPLY)).toEqual(new TextEncoder().encode(STORY_PING));
  });

  it.each([["Marco Polo"], ["ping me"], ["pingpong"], ["marco!"], ["Marc o"], [""], ["   "], ["hello"], ["p i n g"], ["Polo"]])(
    "echoes %j unchanged, even when it merely contains Marco or ping",
    (said) => {
      expect(reply(said)).toBe(said);
    },
  );

  it("echoes other text exactly, surrounding white space included", () => {
    expect(reply("  hello  ")).toBe("  hello  ");
  });
});

describe("security: given a ping, the reply is the fixed loopback line", () => {
  it("names no address but 127.0.0.1, no host name or region, and no measured time", () => {
    const addresses = PING_REPLY.match(/\d+\.\d+\.\d+\.\d+/g) ?? [];
    expect(addresses).toEqual(["127.0.0.1"]);
    expect(PING_REPLY).not.toMatch(/[0-9a-f]*:[0-9a-f]*:[0-9a-f:]+/i);
    expect(PING_REPLY).not.toMatch(/localhost|\.com|\.net|\.org|\.dev|cloudflare|workers|colo|region/i);
    expect(reply("ping")).toBe(reply("ping"));
  });
});

describe("manifest", () => {
  it("is a ToolManifest for motif echo with echo.hello and echo.say, each requiring echo:read", () => {
    const m = echoManifest(CONTRACT_VERSION);
    expect(m.motif).toBe("echo");
    expect(m.tools.map((t) => [t.name, t.required_scope])).toEqual([
      ["echo.hello", "echo:read"],
      ["echo.say", "echo:read"],
    ]);
    const parsed = parseManifest(JSON.stringify(m));
    expect(parsed.ok).toBe(true);
  });
});

// A check of the small JSON Schema subset the manifest uses, so each
// schema and parseArgs are cross-checked on the same cases.
type Schema = { type: string; properties: Record<string, { type: string }>; required?: string[]; additionalProperties: boolean };

function schemaAccepts(schema: Schema, value: unknown): boolean {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return false;
  const v = value as Record<string, unknown>;
  for (const k of Object.keys(v)) {
    const p = schema.properties[k];
    if (p === undefined) return schema.additionalProperties;
    if (typeof v[k] !== p.type) return false;
  }
  return (schema.required ?? []).every((k) => k in v);
}

describe("echo.say and echo.hello arguments", () => {
  const schemas = Object.fromEntries(echoManifest(CONTRACT_VERSION).tools.map((t) => [t.name, t.input_schema as Schema]));
  const cases: [tool: string, args: string, ok: boolean][] = [
    ["echo.hello", "{}", true],
    ["echo.hello", '{"text":"x"}', false],
    ["echo.hello", "[]", false],
    ["echo.hello", "null", false],
    ["echo.say", '{"text":"hi"}', true],
    ["echo.say", '{"text":""}', true],
    ["echo.say", "{}", false],
    ["echo.say", '{"text":1}', false],
    ["echo.say", '{"text":null}', false],
    ["echo.say", '{"text":["x"]}', false],
    ["echo.say", '{"text":"hi","more":1}', false],
    ["echo.say", '{"words":"hi"}', false],
    ["echo.say", '"hi"', false],
  ];

  it.each(cases)("%s with %s: accepted is %s, as its input schema says", (tool, args, ok) => {
    const schema = schemas[tool];
    if (schema === undefined) throw new Error(`no schema for ${tool}`);
    expect(schemaAccepts(schema, JSON.parse(args))).toBe(ok);
    expect(parseArgs(tool, args).ok).toBe(ok);
  });

  it("refuses what no schema case shows: bad JSON, __proto__, a lone surrogate, an unknown Tool", () => {
    expect(parseArgs("echo.say", '{"text":')).toEqual({ ok: false });
    expect(parseArgs("echo.say", '{"text":"x","__proto__":{"text":"y"}}')).toEqual({ ok: false });
    expect(parseArgs("echo.say", '{"text":"\\ud800"}')).toEqual({ ok: false });
    expect(parseArgs("echo.say", '{"text":"\ud800"}')).toEqual({ ok: false });
    expect(parseArgs("echo.nothing", "{}")).toEqual({ ok: false });
  });

  it("runs echo.hello and echo.say to text content", () => {
    expect(runTool({ tool: "echo.hello" })).toEqual({ kind: "ok", content: [{ type: "text", text: "Hello, World!" }] });
    expect(runTool({ tool: "echo.say", text: "Marco" })).toEqual({ kind: "ok", content: [{ type: "text", text: "Polo" }] });
  });
});
