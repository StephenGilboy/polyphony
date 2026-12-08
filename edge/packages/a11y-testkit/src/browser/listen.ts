// In-page code for the virtual screen reader and the recorder (ACC-0002).
// Each export is passed to page.evaluate, so it must not reference anything
// outside its own body. The recorder's MutationObserver is created before
// Guidepup's, so for every batch of DOM changes it runs first: it reads the
// phrases Guidepup has logged since the previous batch (giving them the
// previous batch's time and live regions), then notes this batch's fake time
// and live regions. A step-boundary read (drainRecorder) does the same for
// the last batch. Times come from performance.now(), which Playwright's fake
// clock controls, so they are the exact time of the timer that caused them.

export interface RawAnnouncement {
  readonly raw: string;
  readonly at: number;
  readonly regions: readonly { readonly path: string; readonly text: string }[];
}

/** Loads the virtual screen reader (same origin, so the page's CSP allows it), starts it and the recorder. Returns the fake time. */
export async function startRecorder(vsrUrl: string): Promise<number> {
  interface Batch {
    at: number;
    regions: { path: string; text: string }[];
  }
  interface Virtual {
    start(o: { container: Element }): Promise<void>;
    spokenPhraseLog(): Promise<string[]>;
    clearSpokenPhraseLog(): Promise<void>;
  }
  interface Recorder {
    virtual: Virtual;
    log: string[];
    seen: number;
    t0: number;
    last: Batch | null;
    out: { raw: string; at: number; regions: { path: string; text: string }[] }[];
    /** Whether any article has been aria-busy="true" at a batch since the last clear. */
    sawBusy: boolean;
    take(): void;
  }
  const w = window as unknown as { __a11yRecorder?: Recorder };
  const cssPath = (el: Element): string => {
    if (el.id) return `#${el.id}`;
    const parts: string[] = [];
    for (let e: Element | null = el; e && e !== document.body; e = e.parentElement) {
      if (e.id) {
        parts.unshift(`#${e.id}`);
        break;
      }
      const same = e.parentElement ? [...e.parentElement.children].filter((c) => c.tagName === e?.tagName) : [];
      parts.unshift(same.length > 1 ? `${e.tagName.toLowerCase()}:nth-of-type(${same.indexOf(e) + 1})` : e.tagName.toLowerCase());
    }
    return parts.join(" > ") || "body";
  };
  const regionOf = (n: Node): Element | null => {
    for (let e: Element | null = n instanceof Element ? n : n.parentElement; e; e = e.parentElement) {
      const liveAttr = e.getAttribute("aria-live");
      const role = e.getAttribute("role");
      if ((liveAttr !== null && !/^off$/i.test(liveAttr)) || role === "status" || role === "alert" || role === "log") return e;
    }
    return null;
  };
  const rec: Recorder = {
    virtual: null as unknown as Virtual,
    log: [],
    seen: 0,
    t0: performance.now(),
    last: null,
    out: [],
    sawBusy: false,
    take() {
      for (; rec.seen < rec.log.length; rec.seen++) {
        rec.out.push({ raw: rec.log[rec.seen] ?? "", at: (rec.last?.at ?? performance.now()) - rec.t0, regions: rec.last?.regions ?? [] });
      }
    },
  };
  new MutationObserver((mutations) => {
    rec.take();
    const regions = new Map<Element, true>();
    for (const m of mutations) {
      const r = regionOf(m.target);
      if (r) regions.set(r, true);
    }
    if (document.querySelector('article[aria-busy="true"]')) rec.sawBusy = true;
    rec.last = { at: performance.now(), regions: [...regions.keys()].map((r) => ({ path: cssPath(r), text: r.textContent ?? "" })) };
  }).observe(document, { attributes: true, characterData: true, childList: true, subtree: true });
  let mod: { virtual: Virtual };
  try {
    mod = (await import(vsrUrl)) as { virtual: Virtual };
  } catch {
    // An engine that refuses import() from an evaluated script: load it as
    // a module script through a policy that admits only the testkit's own
    // same-origin file (the page's CSP still applies; nothing is bypassed).
    const tt = (globalThis as { trustedTypes?: { createPolicy(n: string, p: { createScriptURL(u: string): string }): { createScriptURL(u: string): string } } }).trustedTypes;
    const policy = tt?.createPolicy("a11y-testkit", { createScriptURL: (u) => (u === vsrUrl || u.endsWith("/__a11y/vsr-global.js") ? u : "") });
    const src = new URL("/__a11y/vsr-global.js", vsrUrl).href;
    await new Promise<void>((done, fail) => {
      const s = document.createElement("script");
      s.type = "module";
      (s as unknown as { src: unknown }).src = policy ? policy.createScriptURL(src) : src;
      s.addEventListener("load", () => done());
      s.addEventListener("error", () => fail(new Error("the virtual screen reader did not load")));
      document.head.append(s);
    });
    mod = { virtual: (window as unknown as { __a11yVirtual: Virtual }).__a11yVirtual };
  }
  await mod.virtual.start({ container: document.body });
  await mod.virtual.clearSpokenPhraseLog();
  rec.virtual = mod.virtual;
  rec.log = await mod.virtual.spokenPhraseLog();
  rec.seen = 0;
  rec.out = [];
  rec.last = null;
  rec.sawBusy = false;
  rec.t0 = performance.now();
  w.__a11yRecorder = rec;
  return Date.now();
}

/** Forgets everything heard so far and restarts the recording's clock at now. */
export async function clearRecorder(): Promise<void> {
  const rec = (window as unknown as { __a11yRecorder?: { virtual: { clearSpokenPhraseLog(): Promise<void>; spokenPhraseLog(): Promise<string[]> }; log: string[]; seen: number; out: unknown[]; last: unknown; t0: number; sawBusy: boolean } }).__a11yRecorder;
  if (!rec) throw new Error("the recorder is not running");
  await rec.virtual.clearSpokenPhraseLog();
  rec.log = await rec.virtual.spokenPhraseLog();
  rec.seen = 0;
  rec.out = [];
  rec.last = null;
  rec.sawBusy = false;
  rec.t0 = performance.now();
}

/** Whether an answer article was aria-busy="true" at any DOM change since the last clear. */
export function recorderSawBusy(): boolean {
  return (window as unknown as { __a11yRecorder?: { sawBusy: boolean } }).__a11yRecorder?.sawBusy ?? false;
}

/** Takes the phrases logged since the last read and returns everything recorded so far. */
export function drainRecorder(): RawAnnouncement[] {
  const rec = (window as unknown as { __a11yRecorder?: { take(): void; out: RawAnnouncement[] } }).__a11yRecorder;
  if (!rec) throw new Error("the recorder is not running");
  rec.take();
  return rec.out;
}

/** Moves focus to an element by selector (what is heard when a person reaches it); false if absent. */
export function focusBySelector(selector: string): boolean {
  const el = document.querySelector(selector);
  if (!(el instanceof HTMLElement)) return false;
  // Focus arriving is what a reader speaks, so leave whatever has it first.
  if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
  el.focus();
  return document.activeElement === el;
}

// -------------------------------------------------------- the form audit

export interface ControlFact {
  readonly selector: string;
  readonly kind: string;
  readonly name: string;
  readonly labelled: boolean;
  readonly words: string;
  readonly required: boolean;
  readonly describedBy: readonly { readonly id: string; readonly exists: boolean; readonly text: string }[];
  readonly inLegendFieldset: boolean;
  readonly autocomplete: string | null;
}

export interface FormFacts {
  readonly controls: readonly ControlFact[];
  readonly orphanHints: readonly string[];
  readonly disabledSubmits: readonly string[];
  readonly pasteFields: readonly string[];
}

/** What the form audit needs to know about every control on the page (D-123). */
export function formFacts(): FormFacts {
  const nameOf = (el: Element) => (el.id ? `#${el.id}` : `${el.tagName.toLowerCase()}${el.classList.length ? `.${[...el.classList].join(".")}` : ""}`);
  const text = (el: Element | null) => (el?.textContent ?? "").replace(/\s+/g, " ").trim();
  const byIds = (ids: string | null) => (ids ?? "").split(/\s+/).filter(Boolean);
  const controls: ControlFact[] = [];
  const referenced = new Set<string>();
  const skip = new Set(["hidden", "submit", "button", "reset", "image"]);
  for (const el of document.querySelectorAll("input, select, textarea")) {
    const input = el as HTMLInputElement;
    const kind = el.tagName === "INPUT" ? (input.type || "text") : el.tagName.toLowerCase();
    if (el.tagName === "INPUT" && skip.has(kind)) continue;
    const labels = [...((el as HTMLInputElement).labels ?? [])].map(text).filter(Boolean);
    const labelledBy = byIds(el.getAttribute("aria-labelledby")).map((id) => text(document.getElementById(id))).filter(Boolean);
    const described = byIds(el.getAttribute("aria-describedby")).map((id) => {
      const target = document.getElementById(id);
      referenced.add(id);
      return { id, exists: target !== null, text: text(target) };
    });
    const fieldset = el.closest("fieldset");
    const legend = fieldset?.querySelector(":scope > legend") ?? null;
    controls.push({
      selector: nameOf(el),
      kind,
      name: el.getAttribute("name") ?? "",
      labelled: labels.length + labelledBy.length > 0,
      words: [...labels, ...labelledBy, text(legend), ...described.map((d) => d.text)].join(" "),
      required: input.required || el.getAttribute("aria-required") === "true",
      describedBy: described,
      inLegendFieldset: fieldset !== null && text(legend) !== "",
      autocomplete: el.getAttribute("autocomplete"),
    });
  }
  const orphanHints = [...document.querySelectorAll("[data-hint], [data-error]")].filter((el) => !el.id || !referenced.has(el.id)).map(nameOf);
  const disabledSubmits = [...document.querySelectorAll('button:not([type]), button[type="submit"], input[type="submit"]')]
    .filter((el) => (el as HTMLButtonElement).disabled || el.getAttribute("aria-disabled") === "true")
    .map(nameOf);
  const pasteFields = [...document.querySelectorAll('input[type="password"], input[autocomplete]')]
    .filter((el) => (el as HTMLInputElement).type === "password" || /(^|\s)one-time-code(\s|$)/i.test(el.getAttribute("autocomplete") ?? ""))
    .map(nameOf);
  return { controls, orphanHints, disabledSubmits, pasteFields };
}

/** 3.3.8: whether the field cancels a paste, by the paste event or by beforeinput. */
export function pasteCancelled(selector: string): { paste: boolean; beforeinput: boolean } {
  const el = document.querySelector(selector);
  if (!(el instanceof HTMLInputElement)) return { paste: false, beforeinput: false };
  el.focus();
  let data: DataTransfer | null = null;
  try {
    data = new DataTransfer();
    data.setData("text/plain", "123456");
  } catch {
    data = null;
  }
  const paste = new ClipboardEvent("paste", { bubbles: true, cancelable: true, clipboardData: data });
  const pasteCancelledIt = !el.dispatchEvent(paste);
  const before = new InputEvent("beforeinput", { bubbles: true, cancelable: true, inputType: "insertFromPaste", data: "123456" });
  const beforeCancelledIt = !el.dispatchEvent(before);
  return { paste: pasteCancelledIt, beforeinput: beforeCancelledIt };
}
