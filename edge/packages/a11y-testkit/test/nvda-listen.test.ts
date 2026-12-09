// ACC-0003 (plan Approach 4): the NVDA stream listener, a listen-only second
// client on NVDA's local relay. Against a stub relay on localhost: two speak
// messages in one chunk are both kept, a message split across chunks is kept
// once, other messages are ignored, and the client writes nothing after its
// join and protocol messages.
import { createServer, connect, type Server, type Socket } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import { listenNvda, RelayLines } from "../src/browser/nvda-listen.ts";

const speak = (...sequence: unknown[]) => `${JSON.stringify({ type: "speak", sequence })}\n`;
const delay = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe("RelayLines", () => {
  it("given coalesced and split chunks, then every whole line comes out once, in order", () => {
    const lines = new RelayLines();
    expect(lines.push(speak("one") + speak("two"))).toHaveLength(2);
    const whole = speak("three");
    expect(lines.push(whole.slice(0, 10))).toEqual([]);
    const rest = lines.push(whole.slice(10));
    expect(rest).toHaveLength(1);
    expect(JSON.parse(rest[0] ?? "")).toEqual({ type: "speak", sequence: ["three"] });
  });
});

describe("listenNvda against a stub relay", () => {
  let server: Server | null = null;
  afterEach(async () => {
    await new Promise((r) => (server ? server.close(r) : r(undefined)));
    server = null;
  });

  async function relay(script: (sock: Socket) => Promise<void>): Promise<{ port: number; received: () => string }> {
    let received = "";
    server = createServer((sock) => {
      sock.setEncoding("utf8");
      sock.on("data", (d) => {
        received += d;
        if (received.includes('"protocol_version"')) {
          sock.write(`${JSON.stringify({ type: "channel_joined", channel: "guidepup", user_ids: [1, 2] })}\n`);
          void script(sock);
        }
      });
    });
    await new Promise<void>((r) => server?.listen(0, "127.0.0.1", r));
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("no port");
    return { port: address.port, received: () => received };
  }

  it("given speak messages coalesced, split and mixed with others, then each speak is one phrase, parts joined, nothing else kept, and only the join is written", async () => {
    const { port, received } = await relay(async (sock) => {
      sock.write(speak("Answering") + speak("Looked up", "the profile"));
      await delay(20);
      const split = speak("The first paragraph.");
      sock.write(split.slice(0, 7));
      await delay(20);
      sock.write(split.slice(7) + `${JSON.stringify({ type: "wave", fileName: "controlling.wav" })}\n` + speak("The first paragraph.") + speak({ type: "SpeechCommand" }, "Answer complete"));
    });
    const listener = await listenNvda({ connect: () => connect(port, "127.0.0.1"), now: () => 0 });
    await delay(150);
    listener.stop();
    expect(listener.heard.map((h) => h.text)).toEqual(["Answering", "Looked up, the profile", "The first paragraph.", "The first paragraph.", "Answer complete"]);
    const written = received().trim().split("\n").map((l) => JSON.parse(l) as { type: string; connection_type?: string });
    expect(written.map((m) => m.type)).toEqual(["join", "protocol_version"]);
    expect(written[0]?.connection_type).toBe("master");
  });

  it("given the relay closes after the join, then the listener says it closed early; given our own stop, then it does not", async () => {
    const { port } = await relay(async (sock) => {
      sock.write(speak("Answering"));
      await delay(20);
      sock.end();
    });
    const dropped = await listenNvda({ connect: () => connect(port, "127.0.0.1"), now: () => 0 });
    await delay(100);
    expect(dropped.closedEarly).toBe(true);
    dropped.stop();
    expect(dropped.closedEarly).toBe(true);

    await new Promise((r) => server?.close(r));
    const kept = await relay(async (sock) => {
      sock.write(speak("Answering"));
    });
    const listener = await listenNvda({ connect: () => connect(kept.port, "127.0.0.1"), now: () => 0 });
    await delay(50);
    listener.stop();
    await delay(50);
    expect(listener.closedEarly).toBe(false);
  });

  it("given phrases spoken around the join, then a baseline clear drops them", async () => {
    const { port } = await relay(async (sock) => {
      sock.write(speak("connected"));
    });
    const listener = await listenNvda({ connect: () => connect(port, "127.0.0.1"), now: () => 5 });
    await delay(50);
    listener.clear();
    expect(listener.heard).toEqual([]);
    listener.stop();
  });
});
