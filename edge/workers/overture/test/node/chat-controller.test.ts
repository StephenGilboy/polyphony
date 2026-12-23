// OVT-0006 PR 3: the chat's conversation (public/connect/assets/chat.js),
// imported in Node: the stream reader, the announcer, the paragraph picker
// and the controller `start`, run against a fake page, a fake fetch and a
// fake Turnstile. The real browser proof (CSP, Trusted Types, focus) is
// test/browser/chat.spec.ts, held by FU-769.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { ANNOUNCE_MS, announcer, paragraphs, parseAnswer, readEvents, sseReader, start } from "../../public/connect/assets/chat.js";
import { CHAT_TURNSTILE_ACTION, turnstilePassed } from "../../src/domain/chat/turnstile.ts";

type Events = ReturnType<ReturnType<typeof sseReader>["push"]>;

const STREAM = [
  "event: tool",
  'data: {"tool":"tonic.profile"}',
  "",
  ": a comment",
  "event: text",
  'data: {"text":"Hello, \\u00e9t\\u00e9 "}',
  "",
  "event: text",
  'data: {"text":"world."}',
  "",
  "event: done",
  "data: {}",
  "",
  "",
].join("\n");
const EXPECTED: Events = [{ kind: "tool", tool: "tonic.profile" }, { kind: "text", text: "Hello, été " }, { kind: "text", text: "world." }, { kind: "done" }];
const FAILED = { kind: "error", code: "failed", message: null };

function readAll(chunks: string[]): Events {
  const r = sseReader();
  return [...chunks.flatMap((c) => r.push(c)), ...r.end()];
}

describe("given the turn's event stream (the SSE reader)", () => {
  it("then the events are the same wherever the chunks split", () => {
    for (let i = 0; i <= STREAM.length; i++) {
      for (const j of [i, Math.min(STREAM.length, i + 1), Math.min(STREAM.length, i + 7)]) {
        expect(readAll([STREAM.slice(0, i), STREAM.slice(i, j), STREAM.slice(j)]), `split at ${i}, ${j}`).toEqual(EXPECTED);
      }
    }
  });

  it("then CRLF and CR end lines too, and a CR at a chunk's end waits for a possible LF", () => {
    expect(readAll([STREAM.replace(/\n/gu, "\r\n")])).toEqual(EXPECTED);
    expect(readAll([STREAM.replace(/\n/gu, "\r")])).toEqual(EXPECTED);
    const crlf = STREAM.replace(/\n/gu, "\r\n");
    for (let i = 0; i < crlf.length; i++) {
      if (crlf[i] === "\r") expect(readAll([crlf.slice(0, i + 1), crlf.slice(i + 1)]), `split after CR at ${i}`).toEqual(EXPECTED);
    }
  });

  it("then an event this page doesn't know is ignored", () => {
    expect(readAll(['event: ping\ndata: {"x":1}\n\n', "data: plain message\n\n", STREAM])).toEqual(EXPECTED);
  });

  it("then data that isn't the service's JSON ends the turn as failed, and nothing after it is read", () => {
    for (const bad of ["data: {not json\n\n", 'data: "a string"\n\n', "data: [1]\n\n", 'data: {"text":3}\n\n']) {
      expect(readAll([`event: text\n${bad}`, STREAM]), bad).toEqual([FAILED]);
    }
    expect(readAll(['event: tool\ndata: {"name":"x"}\n\n'])).toEqual([FAILED]);
  });

  it("then a refusal carries the service's code and message, and ends the turn", () => {
    expect(readAll(['event: error\ndata: {"error":"session","message":"Your chat session ended."}\n\n', STREAM])).toEqual([{ kind: "error", code: "session", message: "Your chat session ended." }]);
  });

  it("then a stream that ends without done or a refusal is failed, even mid-event", () => {
    expect(readAll(['event: text\ndata: {"text":"half'])).toEqual([FAILED]);
    expect(readAll(['event: text\ndata: {"text":"whole"}\n\n'])).toEqual([{ kind: "text", text: "whole" }, FAILED]);
    expect(readAll(['event: done\ndata: {}'])).toEqual([{ kind: "done" }]);
    expect(readAll([])).toEqual([FAILED]);
  });

  it("then readEvents decodes UTF-8 split anywhere in the body's bytes", async () => {
    const bytes = new TextEncoder().encode(STREAM);
    for (const at of [1, 40, 60, 61, 62, 63, bytes.length - 1]) {
      const body = new ReadableStream<Uint8Array>({
        start(c) {
          c.enqueue(bytes.slice(0, at));
          c.enqueue(bytes.slice(at));
          c.close();
        },
      });
      const got: unknown[] = [];
      for await (const e of readEvents(body)) got.push(e);
      expect(got, `split at byte ${at}`).toEqual(EXPECTED);
    }
  });
});

// ---- A clock that moves only when told.
function fakeClock() {
  let t = 1_000_000;
  let timers: { at: number; f: () => void }[] = [];
  return {
    now: () => t,
    setTimeout(f: () => void, ms: number) {
      timers.push({ at: t + ms, f });
      return timers.length;
    },
    advance(ms: number) {
      const end = t + ms;
      for (;;) {
        const due = timers.filter((x) => x.at <= end).sort((a, b) => a.at - b.at)[0];
        if (!due) break;
        timers = timers.filter((x) => x !== due);
        t = due.at;
        due.f();
      }
      t = end;
    },
  };
}

function region() {
  const said: string[] = [];
  return {
    said,
    get textContent() {
      return said[said.length - 1] ?? "";
    },
    set textContent(v: string) {
      said.push(v);
    },
  };
}

describe("given the polite status region's voice (the announcer, D-122)", () => {
  it("then the first thing is said at once, and nothing is said again within a second", () => {
    const clock = fakeClock();
    const r = region();
    const voice = announcer(r, clock);
    voice.say("Answering");
    expect(r.said).toEqual(["Answering"]);
    clock.advance(10);
    voice.say("Looked up the profile");
    voice.say("First paragraph.");
    expect(r.said).toEqual(["Answering"]);
    clock.advance(ANNOUNCE_MS - 11);
    expect(r.said).toEqual(["Answering"]);
    clock.advance(1);
    expect(r.said).toEqual(["Answering", "Looked up the profile"]);
    clock.advance(ANNOUNCE_MS - 1);
    expect(r.said).toEqual(["Answering", "Looked up the profile"]);
    clock.advance(1);
    expect(r.said).toEqual(["Answering", "Looked up the profile", "First paragraph."]);
  });

  it("then things that arrive together are each said on their own, never joined, one a second (FU-198)", () => {
    const clock = fakeClock();
    const r = region();
    const voice = announcer(r, clock);
    for (const s of ["Answering", "Looked up the profile", "First paragraph.", "Answer complete"]) voice.say(s);
    clock.advance(ANNOUNCE_MS * 5);
    expect(r.said).toEqual(["Answering", "Looked up the profile", "First paragraph.", "Answer complete"]);
  });

  it("then the same text twice in a row is cleared and set again, so it is heard twice", () => {
    const clock = fakeClock();
    const r = region();
    const voice = announcer(r, clock);
    voice.say("Used a tool");
    voice.say("Used a tool");
    clock.advance(ANNOUNCE_MS * 2);
    expect(r.said).toEqual(["Used a tool", "", "Used a tool"]);
  });

  it("then clearing it takes back what was said, what waits and a refill on its way, and it can speak again (FU-831)", () => {
    const clock = fakeClock();
    const r = region();
    const voice = announcer(r, clock);
    voice.say("Used a tool");
    voice.say("Used a tool");
    clock.advance(ANNOUNCE_MS);
    voice.say("Waiting");
    voice.clear();
    clock.advance(ANNOUNCE_MS * 3);
    expect(r.said).toEqual(["Used a tool", "", ""]);
    voice.say("Answering");
    expect(r.said.at(-1)).toBe("Answering");
  });

  it("then after a quiet second the next thing is said at once", () => {
    const clock = fakeClock();
    const r = region();
    const voice = announcer(r, clock);
    voice.say("a");
    clock.advance(ANNOUNCE_MS * 3);
    voice.say("b");
    expect(r.said).toEqual(["a", "b"]);
  });

  it("then updates are never closer than a second, whatever the pace", () => {
    const clock = fakeClock();
    const times: number[] = [];
    const voice = announcer(
      {
        set textContent(_v: string) {
          times.push(clock.now());
        },
        get textContent() {
          return "";
        },
      },
      clock,
    );
    for (let i = 0; i < 50; i++) {
      voice.say(String(i));
      clock.advance(137);
    }
    clock.advance(ANNOUNCE_MS);
    for (let i = 1; i < times.length; i++) expect((times[i] ?? 0) - (times[i - 1] ?? 0)).toBeGreaterThanOrEqual(ANNOUNCE_MS);
  });
});

describe("given a streaming answer's paragraphs (D-122)", () => {
  const places = [{ origin: "https://owner.example", prefix: null }];
  it("then each block is said once, when the next starts or the answer ends, never part of a sentence", () => {
    const p = paragraphs();
    const said: string[] = [];
    let text = "";
    for (const chunk of ["First para", "graph.\n\n- one\n- tw", "o\n\nSee [the site](https://owner.example/) now", "."]) {
      text += chunk;
      said.push(...p.update(parseAnswer(text, places)));
    }
    expect(said).toEqual(["First paragraph.", "one. two"]);
    said.push(...p.finish(parseAnswer(text, places)));
    expect(said).toEqual(["First paragraph.", "one. two", "See the site now."]);
    expect(p.finish(parseAnswer(text, places))).toEqual([]);
  });
});

// ---- A fake page: just the members chat.js uses, every one recorded.
class El {
  hidden = false;
  textContent: string | null = null;
  value = "";
  disabled = false;
  dataset: Record<string, string | undefined> = {};
  children: (El | string)[] = [];
  attrs = new Map<string, string>();
  listeners = new Map<string, ((e: { preventDefault(): void }) => void)[]>();
  constructor(
    readonly tag: string,
    readonly page: Page,
    readonly id = "",
  ) {}
  getAttribute(name: string) {
    return this.attrs.get(name) ?? null;
  }
  setAttribute(name: string, value: string) {
    this.attrs.set(name, value);
  }
  addEventListener(type: string, f: (e: { preventDefault(): void }) => void) {
    this.listeners.set(type, [...(this.listeners.get(type) ?? []), f]);
  }
  fire(type: string) {
    let prevented = false;
    for (const f of this.listeners.get(type) ?? []) f({ preventDefault: () => void (prevented = true) });
    return prevented;
  }
  parent: El | null = null;
  remove() {
    if (this.parent) this.parent.children = this.parent.children.filter((c) => c !== this);
  }
  append(...nodes: (El | string)[]) {
    for (const n of nodes) {
      if (n instanceof El) n.parent = this;
      if (n instanceof El && n.tag === "#fragment") this.children.push(...n.children);
      else this.children.push(n);
    }
  }
  replaceChildren(...nodes: (El | string)[]) {
    this.children = [];
    this.append(...nodes);
  }
  focus() {
    this.page.focused = this;
  }
  querySelectorAll(_s: string) {
    return this.children.filter((c): c is El => c instanceof El && c.dataset["fill"] !== undefined);
  }
  get text(): string {
    return (this.textContent ?? "") + this.children.map((c) => (typeof c === "string" ? c : c.text)).join("");
  }
  all(tag: string): El[] {
    return this.children.flatMap((c) => (typeof c === "string" ? [] : [...(c.tag === tag ? [c] : []), ...c.all(tag)]));
  }
}

const PHRASES = { "tonic.profile": "Looked up the profile" };
const REFUSALS = { failed: "Something went wrong.", human: "We couldn't check you're human.", model: "That model can't be used here.", too_long: "That question is too long." };

class Page {
  focused: El | null = null;
  els = new Map<string, El>();
  constructor(withPanel = true, limits = { turns: 1_000, chars: 1_000_000 }) {
    const ids = ["chat-form", "chat-question", "chat-model", "chat-turns", "chat-empty", "chat-status", "chat-alert", "chat-stop", "chat-turnstile", "chat-examples"];
    if (withPanel) ids.unshift("chat-panel");
    for (const id of ids) this.els.set(id, new El(id === "chat-turns" ? "ol" : "div", this, id));
    const panel = this.els.get("chat-panel");
    if (panel) {
      panel.setAttribute("data-models", JSON.stringify([{ id: "@cf/one", label: "Model One" }, { id: "@cf/two", label: "Model Two" }]));
      panel.setAttribute("data-link-places", JSON.stringify([{ origin: "https://owner.example", prefix: null }]));
      panel.setAttribute("data-tool-phrases", JSON.stringify(PHRASES));
      panel.setAttribute("data-refusals", JSON.stringify(REFUSALS));
      panel.setAttribute("data-sitekey", "1x00000000000000000000AA");
      panel.setAttribute("data-message-chars", "20");
      panel.setAttribute("data-history-turns", String(limits.turns));
      panel.setAttribute("data-history-chars", String(limits.chars));
    }
    this.el("chat-form").hidden = true;
    this.el("chat-examples").hidden = true;
    this.el("chat-stop").hidden = true;
    this.el("chat-model").value = "@cf/one";
    const example = new El("button", this);
    example.dataset["fill"] = "What do you build?";
    this.el("chat-examples").append(example);
  }
  el(id: string): El {
    const e = this.els.get(id);
    if (!e) throw new Error(`no #${id}`);
    return e;
  }
  get doc() {
    // Reading storage or cookies from the page fails the test (security 5).
    return new Proxy(
      {
        getElementById: (id: string) => this.els.get(id) ?? null,
        createElement: (tag: string) => new El(tag, this),
        createTextNode: (text: string) => text,
        createDocumentFragment: () => new El("#fragment", this),
        activeElement: null as unknown,
      },
      {
        get: (target, p) => {
          if (p === "cookie" || p === "localStorage" || p === "sessionStorage") throw new Error(`document.${String(p)} read`);
          if (p === "activeElement") return this.focused;
          return Reflect.get(target, p);
        },
      },
    );
  }
}

interface Call {
  url: string;
  body: Record<string, unknown>;
}

/** A turn's response: a stream the test feeds, or a refusal. */
function streamed() {
  let ctl!: ReadableStreamDefaultController<Uint8Array>;
  const body = new ReadableStream<Uint8Array>({
    start(c) {
      ctl = c;
    },
  });
  const enc = new TextEncoder();
  return {
    body,
    send(kind: string, data: unknown) {
      ctl.enqueue(enc.encode(`event: ${kind}\ndata: ${JSON.stringify(data)}\n\n`));
    },
    close: () => ctl.close(),
    fail: (e: unknown) => ctl.error(e),
  };
}
type Reply = { kind: "ok" } | { kind: "refuse"; status: number; error: string; message: string } | { kind: "stream"; s: ReturnType<typeof streamed> };

/** `waits`: the check does nothing by itself; the test fires the widget's callbacks. */
type Check = "pass" | "fail" | "unsupported" | "none" | "waits";
function fakeWindow(replies: Reply[], turnstile: Check = "pass") {
  const calls: Call[] = [];
  const ts = { renders: [] as Record<string, unknown>[], executes: 0, resets: 0 };
  const win: Record<string, unknown> = {
    AbortController,
    setTimeout: (f: () => void, ms: number) => setTimeout(f, ms),
    fetch: async (url: string, init: { body: string; signal?: AbortSignal; credentials?: string }) => {
      expect(init.credentials).toBe("same-origin");
      calls.push({ url, body: JSON.parse(init.body) as Record<string, unknown> });
      const r = replies.shift();
      if (!r) throw new Error(`unexpected fetch ${url}`);
      if (r.kind === "ok") return { ok: true, status: 200, headers: new Headers(), json: async () => ({}), body: null };
      if (r.kind === "refuse") return { ok: false, status: r.status, headers: new Headers(), json: async () => ({ error: r.error, message: r.message }), body: null };
      init.signal?.addEventListener("abort", () => r.s.fail(new DOMException("aborted", "AbortError")));
      return { ok: true, status: 200, headers: new Headers({ "content-type": "text/event-stream" }), json: async () => ({}), body: r.s.body };
    },
  };
  if (turnstile !== "none") {
    win["turnstile"] = {
      render(_box: unknown, options: Record<string, unknown>) {
        ts.renders.push(options);
        return "widget-1";
      },
      execute() {
        ts.executes += 1;
        const o = ts.renders[0] ?? {};
        if (turnstile === "waits") return;
        // An unsupported browser fails once; the next check passes (a visitor who switched browsers, or a fake that recovers).
        const outcome = turnstile === "unsupported" && ts.executes > 1 ? "pass" : turnstile;
        queueMicrotask(() =>
          outcome === "pass" ? (o["callback"] as (t: string) => void)(`token-${ts.executes}`) : outcome === "unsupported" ? (o["unsupported-callback"] as () => void)() : (o["error-callback"] as () => void)(),
        );
      },
      reset() {
        ts.resets += 1;
      },
    };
  }
  const guarded = new Proxy(win, {
    get(target, p) {
      if (p === "localStorage" || p === "sessionStorage" || p === "document") throw new Error(`window.${String(p)} read`);
      return Reflect.get(target, p);
    },
  });
  return { win: guarded, calls, ts };
}

const tick = () => new Promise((r) => setTimeout(r, 0));
async function settle() {
  for (let i = 0; i < 10; i++) await tick();
}

function setup(replies: Reply[], turnstile: Check = "pass", limits?: { turns: number; chars: number }) {
  const page = new Page(true, limits);
  const clock = fakeClock();
  const w = fakeWindow(replies, turnstile);
  expect(start(page.doc as never, w.win as never, clock)).toBe(true);
  const q = page.el("chat-question");
  const send = async (text: string) => {
    q.value = text;
    // Pressing Send moves focus to the button; the page puts it back in the box.
    page.focused = new El("button", page);
    expect(page.el("chat-form").fire("submit")).toBe(true);
    await settle();
  };
  const status = region();
  // The page's status element records every update.
  Object.defineProperty(page.el("chat-status"), "textContent", {
    get: () => status.textContent,
    set: (v: string) => {
      status.textContent = v;
    },
  });
  return { page, clock, ...w, q, send, said: status.said, alert: page.el("chat-alert") };
}

describe("given the chat page with JavaScript on (the controller)", () => {
  it("then without the chat panel nothing starts", () => {
    expect(start(new Page(false).doc as never, fakeWindow([]).win as never, fakeClock())).toBe(false);
  });

  it("then the form and the example questions show, and an example fills the box and focuses it", () => {
    const { page, q } = setup([]);
    expect(page.el("chat-form").hidden).toBe(false);
    expect(page.el("chat-examples").hidden).toBe(false);
    const [example] = page.el("chat-examples").querySelectorAll("button[data-fill]");
    example?.fire("click");
    expect(q.value).toBe("What do you build?");
    expect(page.focused).toBe(q);
  });

  it("then the question box, when it gets focus, is scrolled whole into view, so a browser that reveals only its caret (WebKit) never leaves it half off screen (FU-769's a11y run)", () => {
    const { q } = setup([]);
    const asked: unknown[] = [];
    (q as unknown as { scrollIntoView: (o: unknown) => void }).scrollIntoView = (o) => asked.push(o);
    q.fire("focus");
    expect(asked).toEqual([{ block: "nearest", inline: "nearest" }]);
  });

  it("then the first Send passes Turnstile once, opens a session, and streams the answer into two articles as it arrives (acceptance 3, D-122)", async () => {
    const s = streamed();
    const t = setup([{ kind: "ok" }, { kind: "stream", s }]);
    await t.send("Who are you?");
    expect(t.ts.renders).toHaveLength(1);
    expect(t.ts.renders[0]).toMatchObject({ sitekey: "1x00000000000000000000AA", execution: "execute" });
    expect(t.ts.executes).toBe(1);
    expect(t.calls).toEqual([
      { url: "/chat/session", body: { turnstile: "token-1" } },
      { url: "/chat/turn", body: { model: "@cf/one", message: "Who are you?", history: [] } },
    ]);
    const [li] = t.page.el("chat-turns").all("li");
    const [asked, answered] = li?.all("article") ?? [];
    expect(asked?.all("h3")[0]?.text).toBe("You asked");
    expect(asked?.text).toBe("You askedWho are you?");
    expect(answered?.all("h3")[0]?.text).toBe("Answer from Model One");
    expect(answered?.getAttribute("aria-busy")).toBe("true");
    expect(t.page.el("chat-empty").hidden).toBe(true);
    expect(t.q.value).toBe("");
    expect(t.page.el("chat-stop").hidden).toBe(false);
    expect(t.page.focused).toBe(t.q);

    s.send("tool", { tool: "tonic.profile" });
    s.send("tool", { tool: "something.new" });
    s.send("text", { text: "I build **things**.\n\nSecond" });
    await settle();
    expect(answered?.all("p").find((p) => p.getAttribute("class") === "tools")?.text).toBe("Looked up the profile; Used a tool");
    expect(answered?.all("strong")[0]?.text).toBe("things");
    s.send("text", { text: " paragraph." });
    s.send("done", {});
    s.close();
    await settle();
    t.clock.advance(ANNOUNCE_MS * 5);
    expect(answered?.getAttribute("aria-busy")).toBe("false");
    expect(answered?.text).toContain("I build things.Second paragraph.");
    expect(t.page.el("chat-stop").hidden).toBe(true);
    expect(t.page.focused).toBe(t.q);
    // Everything after "Answering" arrived within its second: each is said on its own, in order, a second apart.
    expect(t.said.join(" | ")).toBe("Answering | Looked up the profile | Used a tool | I build things. | Second paragraph. | Answer complete");
    expect(t.alert.textContent).toBe("");
  });

  it("then the next Send skips Turnstile and sends the history held in page memory (acceptance 6)", async () => {
    const s1 = streamed();
    const s2 = streamed();
    const t = setup([{ kind: "ok" }, { kind: "stream", s: s1 }, { kind: "stream", s: s2 }]);
    await t.send("One?");
    s1.send("text", { text: "First." });
    s1.send("done", {});
    s1.close();
    await settle();
    t.page.el("chat-model").value = "@cf/two";
    await t.send("Two?");
    expect(t.ts.executes).toBe(1);
    expect(t.calls.map((c) => c.url)).toEqual(["/chat/session", "/chat/turn", "/chat/turn"]);
    expect(t.calls[2]?.body).toEqual({ model: "@cf/two", message: "Two?", history: [{ role: "user", content: "One?" }, { role: "assistant", content: "First." }] });
    expect(t.page.el("chat-turns").all("li")[1]?.all("h3")[1]?.text).toBe("Answer from Model Two");
  });

  it("then history never grows past the 200 entries the service takes", async () => {
    const replies: Reply[] = [{ kind: "ok" }];
    const streams = Array.from({ length: 102 }, () => streamed());
    for (const s of streams) replies.push({ kind: "stream", s });
    const t = setup(replies);
    for (let i = 0; i < 102; i++) {
      await t.send(`q${i}`);
      streams[i]?.send("text", { text: `a${i}` });
      streams[i]?.send("done", {});
      streams[i]?.close();
      await settle();
    }
    const last = t.calls[t.calls.length - 1]?.body["history"] as { content: string }[];
    expect(last).toHaveLength(200);
    expect(last[0]?.content).toBe("q1");
    expect(last[199]?.content).toBe("a100");
  });

  it("then the history sent keeps only the newest entries within the service's history limits, so a long chat never outgrows the request (code review r1 finding 1)", async () => {
    const n = 6;
    const streams = Array.from({ length: n }, () => streamed());
    const t = setup([{ kind: "ok" }, ...streams.map((s): Reply => ({ kind: "stream", s }))], "pass", { turns: 4, chars: 65 });
    for (let i = 0; i < n; i++) {
      await t.send(`q${i}`);
      streams[i]?.send("text", { text: `${String(i).repeat(30)}é` });
      streams[i]?.send("done", {});
      streams[i]?.close();
      await settle();
    }
    const sent = t.calls.slice(1).map((c) => c.body["history"] as { content: string }[]);
    for (const h of sent) {
      expect(h.length).toBeLessThanOrEqual(4);
      expect(h.reduce((sum, e) => sum + Array.from(e.content).length, 0)).toBeLessThanOrEqual(65);
    }
    // 31-code-point answers and 2-code-point questions: the newest three entries make 64, a fourth would make 66; oldest dropped first, as the service trims.
    expect(sent[5]?.map((e) => e.content)).toEqual([`${"3".repeat(30)}é`, "q4", `${"4".repeat(30)}é`]);
    expect(sent[1]?.map((e) => e.content)).toEqual(["q0", `${"0".repeat(30)}é`]);
  });

  it.each([1, 2, 3])("then with only the turn limit binding (%i entries), exactly that many newest entries are sent (round 2 note)", async (turns) => {
    const n = 4;
    const streams = Array.from({ length: n }, () => streamed());
    const t = setup([{ kind: "ok" }, ...streams.map((s): Reply => ({ kind: "stream", s }))], "pass", { turns, chars: 1_000_000 });
    for (let i = 0; i < n; i++) {
      await t.send(`q${i}`);
      streams[i]?.send("text", { text: `a${i}` });
      streams[i]?.send("done", {});
      streams[i]?.close();
      await settle();
    }
    const last = t.calls[t.calls.length - 1]?.body["history"] as { content: string }[];
    expect(last.map((e) => e.content)).toEqual(["q0", "a0", "q1", "a1", "q2", "a2"].slice(-turns));
  });

  it("then a refusal on the stream is said once in the alert region, and the question stays in the box (acceptance 11, D-123)", async () => {
    const s = streamed();
    const t = setup([{ kind: "ok" }, { kind: "stream", s }]);
    await t.send("Hello?");
    s.send("text", { text: "Partial" });
    s.send("error", { error: "cap", message: "This model's daily limit is used up." });
    s.close();
    await settle();
    expect(t.alert.textContent).toBe("This model's daily limit is used up.");
    expect(t.q.value).toBe("Hello?");
    expect(t.page.el("chat-turns").all("article")[1]?.getAttribute("aria-busy")).toBe("false");
  });

  it("then an expired session keeps the question, and the next Send checks you're human again", async () => {
    const s = streamed();
    const t = setup([{ kind: "ok" }, { kind: "refuse", status: 401, error: "session", message: "Your chat session ended. Check you're human again to keep going." }, { kind: "ok" }, { kind: "stream", s }]);
    await t.send("Still there?");
    expect(t.alert.textContent).toBe("Your chat session ended. Check you're human again to keep going.");
    expect(t.q.value).toBe("Still there?");
    expect(t.page.el("chat-turns").all("li")).toHaveLength(0);
    await t.send(t.q.value);
    expect(t.ts.executes).toBe(2);
    expect(t.ts.renders).toHaveLength(1);
    expect(t.calls.map((c) => c.url)).toEqual(["/chat/session", "/chat/turn", "/chat/session", "/chat/turn"]);
    expect(t.calls[2]?.body).toEqual({ turnstile: "token-2" });
    expect(t.alert.textContent).toBe("");
  });

  it("then a session that ends during an answer keeps the question, and the next Send checks you're human again (code review r1 note 1)", async () => {
    const s1 = streamed();
    const s2 = streamed();
    const t = setup([{ kind: "ok" }, { kind: "stream", s: s1 }, { kind: "ok" }, { kind: "stream", s: s2 }]);
    await t.send("Still there?");
    s1.send("error", { error: "session", message: "Your chat session ended. Check you're human again to keep going." });
    s1.close();
    await settle();
    expect(t.alert.textContent).toBe("Your chat session ended. Check you're human again to keep going.");
    expect(t.q.value).toBe("Still there?");
    await t.send(t.q.value);
    expect(t.ts.executes).toBe(2);
    expect(t.calls.map((c) => c.url)).toEqual(["/chat/session", "/chat/turn", "/chat/session", "/chat/turn"]);
  });

  it("then the widget names the action production checks, so a passed check opens a session there (FU-893)", async () => {
    const s = streamed();
    const t = setup([{ kind: "ok" }, { kind: "stream", s }]);
    await t.send("Hi?");
    const action = t.ts.renders[0]?.["action"];
    expect(action).toBe(CHAT_TURNSTILE_ACTION);
    // siteverify answers with the action the widget was rendered with; the staging test pair answers with none, so only this test and production see it.
    expect(turnstilePassed({ success: true, hostname: "example.net", action }, { kind: "strict", hostname: "example.net" })).toBe(true);
  });

  it("then a browser Turnstile doesn't support gets the human refusal once, and Send still works afterwards (code review r1 finding 2)", async () => {
    const s = streamed();
    const t = setup([{ kind: "ok" }, { kind: "stream", s }], "unsupported");
    await t.send("Hi?");
    expect(t.alert.textContent).toBe(REFUSALS.human);
    expect(t.calls).toEqual([]);
    expect(t.q.value).toBe("Hi?");
    await t.send("Hi?");
    expect(t.calls.map((c) => c.url)).toEqual(["/chat/session", "/chat/turn"]);
    expect(t.alert.textContent).toBe("");
  });

  it("then a session refused by the service is said once and nothing is asked", async () => {
    const t = setup([{ kind: "refuse", status: 403, error: "human", message: "The service says no." }]);
    await t.send("Hi?");
    expect(t.alert.textContent).toBe("The service says no.");
    expect(t.calls.map((c) => c.url)).toEqual(["/chat/session"]);
    expect(t.q.value).toBe("Hi?");
  });

  it("then a failed Turnstile check is said once with the service's words and nothing is sent", async () => {
    const t = setup([], "fail");
    await t.send("Hi?");
    expect(t.alert.textContent).toBe(REFUSALS.human);
    expect(t.calls).toEqual([]);
    expect(t.ts.resets).toBe(1);
    expect(t.q.value).toBe("Hi?");
  });

  it("then a question that's too long, or a model that can't be called here, is caught before sending with the service's words", async () => {
    const t = setup([]);
    await t.send("x".repeat(21));
    expect(t.alert.textContent).toBe(REFUSALS.too_long);
    t.page.el("chat-model").value = "@cf/not-callable";
    await t.send("short");
    expect(t.alert.textContent).toBe(REFUSALS.model);
    expect(t.calls).toEqual([]);
    expect(t.ts.executes).toBe(0);
  });

  it("then a question that's only blank is not sent", async () => {
    const t = setup([]);
    await t.send("   ");
    expect(t.calls).toEqual([]);
    expect(t.alert.textContent).toBe("");
  });

  it("then a stream that ends without done is failed, and the question stays", async () => {
    const s = streamed();
    const t = setup([{ kind: "ok" }, { kind: "stream", s }]);
    await t.send("Hello?");
    s.send("text", { text: "Half an ans" });
    s.close();
    await settle();
    expect(t.alert.textContent).toBe(REFUSALS.failed);
    expect(t.q.value).toBe("Hello?");
  });

  it("then a network failure is failed, and the question stays", async () => {
    const t = setup([{ kind: "ok" }]);
    await t.send("Hello?");
    expect(t.alert.textContent).toBe(REFUSALS.failed);
    expect(t.q.value).toBe("Hello?");
  });

  it("then Stop ends a streaming answer without an alert, notes it, and keeps the question (acceptance 10)", async () => {
    const s = streamed();
    const t = setup([{ kind: "ok" }, { kind: "stream", s }]);
    await t.send("Long answer?");
    s.send("text", { text: "Once upon" });
    await settle();
    t.page.el("chat-stop").focus();
    t.page.el("chat-stop").fire("click");
    await settle();
    t.clock.advance(ANNOUNCE_MS * 3);
    const answered = t.page.el("chat-turns").all("article")[1];
    expect(answered?.getAttribute("aria-busy")).toBe("false");
    expect(answered?.text).toContain("Stopped.");
    expect(t.said).toContain("Stopped");
    expect(t.alert.textContent).toBe("");
    expect(t.page.el("chat-stop").hidden).toBe(true);
    expect(t.page.focused).toBe(t.q);
    expect(t.q.value).toBe("Long answer?");
  });

  it("then from Send the question and a still line saying what the page is doing show, first the human check, then \"Answering...\", as the status region says it (FU-831, FU-966)", async () => {
    const s = streamed();
    const t = setup([{ kind: "ok" }, { kind: "stream", s }]);
    t.q.value = "Hello?";
    t.page.el("chat-form").fire("submit");
    // Nothing has been awaited: no check has passed and nothing was fetched.
    expect(t.calls).toEqual([]);
    const [asked, answered] = t.page.el("chat-turns").all("article");
    expect(asked?.text).toBe("You askedHello?");
    expect(answered?.text).toBe("Answer from Model OneChecking you're human...");
    expect(t.page.el("chat-empty").hidden).toBe(true);
    expect(t.page.el("chat-stop").hidden).toBe(false);
    // A check that passes at once is never spoken: "Answering" is the first thing heard (D-122).
    expect(t.said).toEqual([]);
    await settle();
    expect(answered?.text).toBe("Answer from Model OneAnswering...");
    expect(t.said).toEqual(["Answering"]);
    // A Tool line joins it; the first text replaces it.
    s.send("tool", { tool: "tonic.profile" });
    await settle();
    expect(answered?.text).toBe("Answer from Model OneLooked up the profileAnswering...");
    s.send("text", { text: "Hi." });
    await settle();
    expect(answered?.text).toBe("Answer from Model OneLooked up the profileHi.");
    s.send("done", {});
    s.close();
    await settle();
    t.clock.advance(ANNOUNCE_MS * 5);
    expect(t.said.filter((x) => x === "Answering")).toHaveLength(1);
  });

  it.each([
    ["the human check fails", [] as Reply[], "fail" as Check, REFUSALS.human],
    ["the service refuses the turn", [{ kind: "ok" }, { kind: "refuse", status: 429, error: "limited", message: "Wait a minute." }] as Reply[], "pass" as Check, "Wait a minute."],
    ["the network fails", [{ kind: "ok" }] as Reply[], "pass" as Check, REFUSALS.failed],
  ])("then when %s nothing is left saying it is answering, and the question is back in the box (FU-831)", async (_when, replies, check, message) => {
    const t = setup(replies, check);
    await t.send("Hello?");
    expect(t.page.el("chat-turns").children).toEqual([]);
    expect(t.page.el("chat-empty").hidden).toBe(false);
    expect(t.page.el("chat-stop").hidden).toBe(true);
    expect(t.alert.textContent).toBe(message);
    expect(t.page.el("chat-status").textContent).toBe("");
    expect(t.q.value).toBe("Hello?");
  });

  it("then a refusal after an answered question leaves that answer in place, and neither the refused question nor what was typed meanwhile is lost (FU-831, FU-966)", async () => {
    const s = streamed();
    const t = setup([{ kind: "ok" }, { kind: "stream", s }, { kind: "refuse", status: 429, error: "limited", message: "Wait a minute." }]);
    await t.send("One?");
    s.send("text", { text: "First." });
    s.send("done", {});
    s.close();
    await settle();
    t.q.value = "Two?";
    t.page.el("chat-form").fire("submit");
    t.q.value = "Three?";
    await settle();
    const [first, refused] = t.page.el("chat-turns").all("li");
    expect(first?.text).toContain("First.");
    expect(refused?.text).toBe("You askedTwo?Answer from Model OneNot answered.");
    expect(refused?.all("article")[1]?.getAttribute("aria-busy")).toBe("false");
    expect(t.page.el("chat-empty").hidden).toBe(true);
    expect(t.q.value).toBe("Three?");
  });

  it("then an error or Stop before any text takes the \"Answering...\" line away (FU-831)", async () => {
    const s1 = streamed();
    const s2 = streamed();
    const t = setup([{ kind: "ok" }, { kind: "stream", s: s1 }, { kind: "stream", s: s2 }]);
    await t.send("One?");
    s1.send("error", { error: "failed", message: "Something went wrong." });
    s1.close();
    await settle();
    expect(t.page.el("chat-status").textContent).toBe("");
    await t.send("Two?");
    t.page.el("chat-stop").fire("click");
    await settle();
    const answers = t.page.el("chat-turns").all("article").filter((_, i) => i % 2 === 1);
    expect(answers.map((a) => a.text)).toEqual(["Answer from Model One", "Answer from Model OneStopped."]);
  });

  it("then a second Send while an answer streams sends nothing, says why, and keeps the words; the note goes when the answer is done (FU-966)", async () => {
    const s = streamed();
    const t = setup([{ kind: "ok" }, { kind: "stream", s }]);
    await t.send("One?");
    await t.send("Two?");
    expect(t.calls).toHaveLength(2);
    expect(t.alert.textContent).toBe("Still working on your last question. Send this one when it's done.");
    expect(t.q.value).toBe("Two?");
    expect(t.page.focused).toBe(t.q);
    s.send("text", { text: "First." });
    s.send("done", {});
    s.close();
    await settle();
    expect(t.alert.textContent).toBe("");
    expect(t.q.value).toBe("Two?");
  });

  it("then a refusal that ends the answer replaces the note about waiting, and stays (FU-966)", async () => {
    const s = streamed();
    const t = setup([{ kind: "ok" }, { kind: "stream", s }]);
    await t.send("One?");
    await t.send("Two?");
    s.send("error", { error: "cap", message: "This model's daily limit is used up." });
    s.close();
    await settle();
    expect(t.alert.textContent).toBe("This model's daily limit is used up.");
  });

  it("then pressing Send again with the box already emptied says the page is still working, not that the box is required; with nothing under way the browser's own words show (FU-966)", async () => {
    const s = streamed();
    const t = setup([{ kind: "ok" }, { kind: "stream", s }]);
    // The browser fires "invalid" on the empty required box, and no submit.
    expect(t.q.fire("invalid")).toBe(false);
    expect(t.alert.textContent).toBeFalsy();
    await t.send("One?");
    t.page.focused = new El("button", t.page);
    expect(t.q.fire("invalid")).toBe(true);
    expect(t.alert.textContent).toBe("Still working on your last question.");
    expect(t.page.focused).toBe(t.q);
    s.send("done", {});
    s.close();
    await settle();
    expect(t.alert.textContent).toBe("");
    expect(t.q.fire("invalid")).toBe(false);
  });

  it("then a connection that breaks after the stream began and before any text leaves nothing saying it is answering (FU-966)", async () => {
    const s = streamed();
    const t = setup([{ kind: "ok" }, { kind: "stream", s }]);
    await t.send("One?");
    s.send("tool", { tool: "tonic.profile" });
    await settle();
    expect(t.page.el("chat-status").textContent).toBe("Answering");
    s.fail(new TypeError("network error"));
    await settle();
    t.clock.advance(ANNOUNCE_MS * 3);
    expect(t.page.el("chat-status").textContent).toBe("");
    expect(t.page.el("chat-turns").all("article")[1]?.text).toBe("Answer from Model OneLooked up the profile");
    expect(t.alert.textContent).toBe(REFUSALS.failed);
    expect(t.q.value).toBe("One?");
  });
});

describe("given a human check that doesn't pass by itself (FU-966)", () => {
  /** Fires one of the widget's callbacks, as Turnstile would. */
  const fire = async (t: ReturnType<typeof setup>, name: string, ...args: unknown[]) => {
    const callback = t.ts.renders[0]?.[name] as ((...a: unknown[]) => void) | undefined;
    if (!callback) throw new Error(`the widget has no ${name}`);
    callback(...args);
    await settle();
  };
  const CHECKING = "Checking you're human";
  const NEEDED = "Checking you're human. Complete the check below the question box.";

  it("then a slow check is spoken after a second, and \"Answering\" is said once it passes", async () => {
    const s = streamed();
    const t = setup([{ kind: "ok" }, { kind: "stream", s }], "waits");
    await t.send("Hi?");
    t.clock.advance(999);
    expect(t.said).toEqual([]);
    t.clock.advance(1);
    expect(t.said).toEqual([CHECKING]);
    t.clock.advance(ANNOUNCE_MS);
    await fire(t, "callback", "token");
    expect(t.said).toEqual([CHECKING, "Answering"]);
    expect(t.page.el("chat-turns").all("article")[1]?.text).toBe("Answer from Model OneAnswering...");
    t.clock.advance(ANNOUNCE_MS * 3);
    expect(t.said).toEqual([CHECKING, "Answering"]);
  });

  it("then a check that needs the visitor says so and where it is, on the page and aloud, once", async () => {
    const s = streamed();
    const t = setup([{ kind: "ok" }, { kind: "stream", s }], "waits");
    await t.send("Hi?");
    await fire(t, "before-interactive-callback");
    expect(t.page.el("chat-turns").all("article")[1]?.text).toBe(`Answer from Model One${NEEDED}`);
    t.clock.advance(ANNOUNCE_MS * 3);
    expect(t.said).toEqual([NEEDED]);
    await fire(t, "callback", "token");
    expect(t.calls.map((c) => c.url)).toEqual(["/chat/session", "/chat/turn"]);
    expect(t.said).toEqual([NEEDED, "Answering"]);
  });

  it("then an unsolved check that runs out of time says so, keeps the question, and the next Send checks again", async () => {
    const s = streamed();
    const t = setup([{ kind: "ok" }, { kind: "stream", s }], "waits");
    await t.send("Hi?");
    await fire(t, "before-interactive-callback");
    await fire(t, "timeout-callback");
    expect(t.alert.textContent).toBe("The check that you're human ran out of time. Press Send to try again.");
    expect(t.page.el("chat-status").textContent).toBe("");
    expect(t.page.el("chat-turns").children).toEqual([]);
    expect(t.page.el("chat-stop").hidden).toBe(true);
    expect(t.q.value).toBe("Hi?");
    expect(t.ts.resets).toBe(1);
    expect(t.calls).toEqual([]);
    // A late word from the old check changes nothing.
    await fire(t, "callback", "late");
    await fire(t, "before-interactive-callback");
    expect(t.calls).toEqual([]);
    expect(t.page.el("chat-status").textContent).toBe("");
    await t.send(t.q.value);
    expect(t.alert.textContent).toBe("");
    expect(t.ts.executes).toBe(2);
    await fire(t, "callback", "token");
    expect(t.calls.map((c) => c.url)).toEqual(["/chat/session", "/chat/turn"]);
    expect(t.calls[0]?.body).toEqual({ turnstile: "token" });
  });

  it("then Stop ends the check without an alert, gives the question back, and the next Send checks again", async () => {
    const t = setup([], "waits");
    await t.send("Hi?");
    t.page.el("chat-stop").focus();
    t.page.el("chat-stop").fire("click");
    await settle();
    t.clock.advance(ANNOUNCE_MS * 3);
    expect(t.said.at(-1)).toBe("Stopped");
    expect(t.said).not.toContain(CHECKING);
    expect(t.alert.textContent).toBe("");
    expect(t.page.el("chat-turns").children).toEqual([]);
    expect(t.page.el("chat-stop").hidden).toBe(true);
    expect(t.page.focused).toBe(t.q);
    expect(t.q.value).toBe("Hi?");
    expect(t.calls).toEqual([]);
    await t.send(t.q.value);
    expect(t.ts.executes).toBe(2);
  });

  it("then Send pressed again during the check says why it waits, and a question typed meanwhile and the one being checked are both kept when the check runs out", async () => {
    const t = setup([], "waits");
    await t.send("One?");
    await t.send("Two?");
    expect(t.alert.textContent).toBe("Still working on your last question. Send this one when it's done.");
    expect(t.ts.executes).toBe(1);
    await fire(t, "timeout-callback");
    expect(t.alert.textContent).toBe("The check that you're human ran out of time. Press Send to try again.");
    expect(t.q.value).toBe("Two?");
    expect(t.page.el("chat-turns").text).toBe("You askedOne?Answer from Model OneNot answered.");
    expect(t.page.el("chat-empty").hidden).toBe(true);
  });
});

describe("security: given the page script (security 5)", () => {
  it("then it never uses localStorage, sessionStorage, IndexedDB, the cache or document.cookie", () => {
    const src = readFileSync(new URL("../../public/connect/assets/chat.js", import.meta.url), "utf8");
    expect(src).not.toMatch(/\b(localStorage|sessionStorage|indexedDB|caches)\s*[.[]|\.cookie\b|document\s*\[/u);
  });
});
