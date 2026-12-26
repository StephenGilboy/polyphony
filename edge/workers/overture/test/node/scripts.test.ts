// The two browser scripts, run in node:vm with a stubbed document, storage
// and clipboard (acceptance 8 and 15, security 6 and 7). The a11y suite's
// own accent check is the proof in real browsers.
import { readFileSync } from "node:fs";
import { createContext, runInContext } from "node:vm";
import { describe, expect, it } from "vitest";
import { ACCENTS, ACCENT_STORAGE_KEY } from "../../src/domain/pages.ts";

const ACCENT_JS = readFileSync(new URL("../../public/connect/assets/accent.js", import.meta.url), "utf8");
const PAGE_JS = readFileSync(new URL("../../public/connect/assets/page.js", import.meta.url), "utf8");

class FakeElement {
  hidden = false;
  dataset: Record<string, string> = {};
  attributes = new Map<string, string>();
  listeners = new Map<string, (() => void)[]>();
  #text = "";
  innerHTMLWrites = 0;
  constructor(readonly id: string, text = "") {
    this.#text = text;
  }
  get textContent() {
    return this.#text;
  }
  set textContent(v: string) {
    this.#text = v;
  }
  set innerHTML(_: string) {
    this.innerHTMLWrites++;
  }
  setAttribute(k: string, v: string) {
    this.attributes.set(k, v);
  }
  getAttribute(k: string) {
    return this.attributes.get(k) ?? null;
  }
  addEventListener(type: string, f: () => void) {
    this.listeners.set(type, [...(this.listeners.get(type) ?? []), f]);
  }
  click() {
    for (const f of this.listeners.get("click") ?? []) f();
  }
}

class FakeStorage {
  writes: [string, string][] = [];
  constructor(
    readonly values = new Map<string, string>(),
    readonly broken = false,
  ) {}
  getItem(k: string) {
    if (this.broken) throw new Error("SecurityError");
    return this.values.get(k) ?? null;
  }
  setItem(k: string, v: string) {
    if (this.broken) throw new Error("QuotaExceededError");
    this.writes.push([k, v]);
    this.values.set(k, v);
  }
}

function browser(storage: FakeStorage, clipboard?: { writeText(t: string): Promise<void> }) {
  const html = new FakeElement("html");
  const url = new FakeElement("mcp-url", "https://example.com/mcp");
  const button = new FakeElement("copy-url");
  const status = new FakeElement("copy-status");
  const picker = new FakeElement("accent-picker");
  button.hidden = true;
  picker.hidden = true;
  const choices = ACCENTS.map((a) => {
    const e = new FakeElement(`accent-${a}`);
    e.dataset["accentChoice"] = a;
    return e;
  });
  const byId = new Map([url, button, status, picker].map((e) => [e.id, e]));
  const document = {
    documentElement: html,
    listeners: new Map<string, ((e: { target: unknown }) => void)[]>(),
    addEventListener(type: string, f: (e: { target: unknown }) => void) {
      this.listeners.set(type, [...(this.listeners.get(type) ?? []), f]);
    },
    getElementById: (id: string) => byId.get(id) ?? null,
    querySelectorAll: (sel: string) => (sel === "[data-accent-choice]" ? choices : []),
  };
  const context = createContext({ window: { localStorage: storage }, document, navigator: clipboard ? { clipboard } : {} });
  return { context, document, html, url, button, status, picker, choices };
}

const run = (b: ReturnType<typeof browser>, ...scripts: string[]) => {
  for (const s of scripts) runInContext(s, b.context);
};
const tick = () => new Promise((r) => setTimeout(r, 0));

describe("given the accent script runs before first paint", () => {
  it("then a stored accent from the fixed set is applied", () => {
    for (const a of ACCENTS) {
      const b = browser(new FakeStorage(new Map([[ACCENT_STORAGE_KEY, a]])));
      run(b, ACCENT_JS);
      expect(b.html.dataset["accent"]).toBe(a);
    }
  });

  it("then with nothing stored, or storage throwing, the default applies and nothing is set", () => {
    for (const storage of [new FakeStorage(), new FakeStorage(new Map(), true)]) {
      const b = browser(storage);
      expect(() => run(b, ACCENT_JS)).not.toThrow();
      expect(b.html.dataset["accent"]).toBeUndefined();
    }
  });

  it("security: then a stored value outside the fixed set is ignored, so storage can't inject a colour or CSS (security 7)", () => {
    for (const planted of ["red", "indigo;}", '"><script>', "Blue", " blue", "blue ", "__proto__", "constructor", "", "x".repeat(10_000)]) {
      const b = browser(new FakeStorage(new Map([[ACCENT_STORAGE_KEY, planted]])));
      run(b, ACCENT_JS);
      expect(b.html.dataset["accent"], planted).toBeUndefined();
    }
  });

  it("security: then it reads only its own key and writes nothing", () => {
    const storage = new FakeStorage(new Map([[ACCENT_STORAGE_KEY, "sky"]]));
    run(browser(storage), ACCENT_JS);
    expect(storage.writes).toEqual([]);
  });
});

describe("given a control takes focus (D-124, FU-803)", () => {
  const focused = (selector: string) => {
    const scrolls: unknown[] = [];
    return { scrolls, target: { matches: (s: string) => s.split(", ").includes(selector), scrollIntoView: (o: unknown) => scrolls.push(o) } };
  };
  const focus = (b: ReturnType<typeof browser>, target: unknown) => {
    for (const f of b.document.listeners.get("focusin") ?? []) f({ target });
  };

  it("then a text field, select or textarea is scrolled into view whole, to the nearest edge, so WebKit can't leave its rings off screen", () => {
    const b = browser(new FakeStorage());
    run(b, ACCENT_JS);
    for (const tag of ["input", "select", "textarea"]) {
      const f = focused(tag);
      focus(b, f.target);
      expect(f.scrolls, tag).toEqual([{ block: "nearest", inline: "nearest" }]);
    }
  });

  it("then a link or button is left to the browser, and a target without matches is ignored", () => {
    const b = browser(new FakeStorage());
    run(b, ACCENT_JS);
    for (const tag of ["a", "button"]) {
      const f = focused(tag);
      focus(b, f.target);
      expect(f.scrolls, tag).toEqual([]);
    }
    expect(() => focus(b, null)).not.toThrow();
    expect(() => focus(b, {})).not.toThrow();
  });
});

describe("given the page script runs (progressive enhancement)", () => {
  it("then the copy button and the accent picker are revealed, the current accent marked pressed", () => {
    const b = browser(new FakeStorage(new Map([[ACCENT_STORAGE_KEY, "violet"]])), { writeText: async () => {} });
    run(b, ACCENT_JS, PAGE_JS);
    expect(b.button.hidden).toBe(false);
    expect(b.picker.hidden).toBe(false);
    expect(b.choices.map((c) => c.getAttribute("aria-pressed"))).toEqual(ACCENTS.map((a) => String(a === "violet")));
  });

  it("then with no clipboard the copy button stays hidden, and the URL stays for copying by hand", () => {
    const b = browser(new FakeStorage());
    run(b, ACCENT_JS, PAGE_JS);
    expect(b.button.hidden).toBe(true);
    expect(b.picker.hidden).toBe(false);
  });

  it("then a click copies the MCP URL and says so through the polite status, as text (acceptance 15)", async () => {
    const copied: string[] = [];
    const b = browser(new FakeStorage(), { writeText: async (t) => void copied.push(t) });
    run(b, ACCENT_JS, PAGE_JS);
    b.button.click();
    await tick();
    expect(copied).toEqual(["https://example.com/mcp"]);
    expect(b.status.textContent).toBe("Copied the address.");
    expect(b.status.innerHTMLWrites).toBe(0);
  });

  it("then a refused copy says to copy it by hand", async () => {
    const b = browser(new FakeStorage(), { writeText: async () => Promise.reject(new Error("NotAllowedError")) });
    run(b, ACCENT_JS, PAGE_JS);
    b.button.click();
    await tick();
    expect(b.status.textContent).toBe("Couldn't copy. Select the address and copy it by hand.");
  });

  it("then picking an accent applies it, writes only the one key, and a later visit keeps it (acceptance 8, security 6)", () => {
    const storage = new FakeStorage();
    const b = browser(storage);
    run(b, ACCENT_JS, PAGE_JS);
    expect(storage.writes).toEqual([]);
    b.choices[ACCENTS.indexOf("orange")]?.click();
    expect(b.html.dataset["accent"]).toBe("orange");
    expect(storage.writes).toEqual([[ACCENT_STORAGE_KEY, "orange"]]);
    expect(b.choices.map((c) => c.getAttribute("aria-pressed"))).toEqual(ACCENTS.map((a) => String(a === "orange")));
    const later = browser(storage);
    run(later, ACCENT_JS);
    expect(later.html.dataset["accent"]).toBe("orange");
  });

  it("then with storage throwing, a pick still applies for this page and nothing breaks", () => {
    const b = browser(new FakeStorage(new Map(), true));
    run(b, ACCENT_JS, PAGE_JS);
    expect(() => b.choices[ACCENTS.indexOf("blue")]?.click()).not.toThrow();
    expect(b.html.dataset["accent"]).toBe("blue");
  });

  it("security: then a choice element carrying a value outside the set changes nothing", () => {
    const storage = new FakeStorage();
    const b = browser(storage);
    const first = b.choices[0];
    if (first) first.dataset["accentChoice"] = "red";
    run(b, ACCENT_JS, PAGE_JS);
    first?.click();
    expect(b.html.dataset["accent"]).toBeUndefined();
    expect(storage.writes).toEqual([]);
  });
});

describe("given the scripts' text", () => {
  it("then neither writes markup, evaluates code or reaches the network", () => {
    for (const s of [ACCENT_JS, PAGE_JS]) {
      expect(s).not.toMatch(/innerHTML|outerHTML|insertAdjacentHTML|document\.write|eval\(|new Function|fetch\(|XMLHttpRequest|sendBeacon|cookie/);
    }
  });

  it("then both name the same fixed set and key as the page registry", () => {
    for (const s of [ACCENT_JS, PAGE_JS]) {
      expect(s).toContain(JSON.stringify(ACCENT_STORAGE_KEY));
      expect(s).toContain(JSON.stringify([...ACCENTS]));
    }
  });
});
