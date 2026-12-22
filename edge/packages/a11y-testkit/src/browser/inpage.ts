// Functions that run inside the page (passed to page.evaluate). Each is
// self-contained: Playwright serialises it, so it may not use anything from
// this module's scope. They only read the page and keep the focus stops in a
// window property; they never write markup (no innerHTML, Trusted Types).

declare global {
  interface Window {
    __a11yStops?: Element[];
    __a11yTarget?: (el: Element) => TargetSize;
  }
}

/** Target size (D-88): at least 44 x 44, or exempt. */
export interface TargetSize {
  readonly ok: boolean;
  readonly width: number;
  readonly height: number;
}

/** An interactive element Tab never reaches, measured where it stands. */
export interface StaticTarget extends TargetSize {
  readonly name: string;
}

export interface StopsInfo {
  readonly count: number;
  readonly names: readonly string[];
  readonly positive: readonly string[];
  readonly skipLinkOk: boolean;
  /** Visible interactive elements that are not focus stops (tabindex="-1", disabled), with their target sizes. */
  readonly untabbable: readonly StaticTarget[];
}

/**
 * The expected tab order: tabbable elements in DOM order. Also installs the
 * one target-size measure (window.__a11yTarget, used by stopGeometry at each
 * stop) and measures every visible interactive element that is not a stop.
 */
export function collectStops(): StopsInfo {
  const targetOf = (el: Element): TargetSize => {
    let box = el.getBoundingClientRect();
    let exempt = false;
    if (el instanceof HTMLAnchorElement && getComputedStyle(el).display === "inline") {
      // 2.5.8's inline exception: a link inside a sentence, in a block that has text outside the link.
      let block: HTMLElement | null = el.parentElement;
      while (block && getComputedStyle(block).display.startsWith("inline")) block = block.parentElement;
      const outside = (block?.textContent ?? "").replace(el.textContent ?? "", "").trim();
      exempt = outside.length > 0;
    }
    if (el instanceof HTMLPreElement) exempt = true; // a scroll-only code block is not a pointer target
    if (el instanceof HTMLInputElement && (el.type === "checkbox" || el.type === "radio")) {
      for (const label of el.labels ?? []) {
        const l = label.getBoundingClientRect();
        const left = Math.min(box.left, l.left), top = Math.min(box.top, l.top);
        box = new DOMRect(left, top, Math.max(box.right, l.right) - left, Math.max(box.bottom, l.bottom) - top);
      }
    }
    const tolerance = 0.01;
    return { ok: exempt || (box.width >= 44 - tolerance && box.height >= 44 - tolerance), width: box.width, height: box.height };
  };
  window.__a11yTarget = targetOf;
  const nameOf = (el: Element): string => {
    if (el.id) return `#${el.id}`;
    const parts: string[] = [];
    for (let e: Element | null = el; e && e !== document.documentElement; e = e.parentElement) {
      const parent: Element | null = e.parentElement;
      const same = parent ? [...parent.children].filter((c) => c.tagName === e?.tagName) : [];
      parts.unshift(same.length > 1 ? `${e.tagName.toLowerCase()}:nth-of-type(${same.indexOf(e) + 1})` : e.tagName.toLowerCase());
      if (e.id) break;
    }
    return parts.join(" > ");
  };
  const selector =
    'a[href], area[href], button, input:not([type="hidden"]), select, textarea, iframe, summary, audio[controls], video[controls], [contenteditable]:not([contenteditable="false"]), [tabindex]';
  const all = [...document.querySelectorAll(selector)] as HTMLElement[];
  const reachable = all.filter(
    (el) => el.tabIndex >= 0 && !(el as HTMLButtonElement).disabled && !el.closest("[inert]") && el.checkVisibility({ visibilityProperty: true }),
  );
  // A named radio group is one Tab stop: its checked radio, else its first
  // (arrow keys move inside the group). activeStop maps any radio of the
  // group to that stop, since Shift+Tab into an unchecked group lands on its last.
  const groupOf = (el: Element): string | null =>
    el instanceof HTMLInputElement && el.type === "radio" && el.name ? `${el.form ? [...document.forms].indexOf(el.form) : -1}:${el.name}` : null;
  const chosen = new Map<string, HTMLElement>();
  for (const el of reachable) {
    const g = groupOf(el);
    if (g && (!chosen.has(g) || (el as HTMLInputElement).checked && !(chosen.get(g) as HTMLInputElement).checked)) chosen.set(g, el);
  }
  const stops = reachable.filter((el) => {
    const g = groupOf(el);
    return !g || chosen.get(g) === el;
  });
  window.__a11yStops = stops;
  const first = stops[0];
  let skipLinkOk = false;
  if (first instanceof HTMLAnchorElement && first.getAttribute("href")?.startsWith("#")) {
    const target = document.getElementById(decodeURIComponent(first.hash.slice(1)));
    const main = document.querySelector("main");
    skipLinkOk = !!target && !!main && (target === main || main.contains(target));
  }
  // Pointer targets Tab never reaches (the other radios of a group included): native controls and widget roles, but
  // not a bare [tabindex="-1"] (a skip target such as main is no control).
  const interactive =
    'a[href], area[href], button, input:not([type="hidden"]), select, textarea, iframe, summary, audio[controls], video[controls], [contenteditable]:not([contenteditable="false"]), ' +
    '[role="button"], [role="link"], [role="checkbox"], [role="radio"], [role="switch"], [role="tab"], [role="menuitem"], [role="menuitemcheckbox"], [role="menuitemradio"], [role="option"], [role="slider"], [role="spinbutton"], [role="combobox"], [role="treeitem"], [role="gridcell"]';
  const untabbable = [...document.querySelectorAll<HTMLElement>(interactive)]
    .filter((el) => !stops.includes(el) && !el.closest("[inert]") && el.checkVisibility({ visibilityProperty: true }) && el.getClientRects().length > 0)
    .map((el) => ({ name: nameOf(el), ...targetOf(el) }));
  return { count: stops.length, names: stops.map(nameOf), positive: all.filter((el) => el.tabIndex > 0).map(nameOf), skipLinkOk, untabbable };
}

/**
 * Resolves once the key press that just moved focus has finished. WebKit
 * scrolls a newly focused element into view on a zero-delay timer
 * (LocalFrameView::scheduleScrollToFocusedElement), not during the key
 * press, so a read straight after Tab can find the stop still below the
 * fold, where elementFromPoint misses it and the walk calls it covered
 * (nightly runs 49205022978, 50644486003, 50961600301). A timer set after
 * that one fires after it, and the frame after lays the scroll out, so
 * every measure after this sees the page the visitor sees.
 */
export function afterKeyPress(): Promise<void> {
  return new Promise((done) => setTimeout(() => requestAnimationFrame(() => done()), 0));
}

/** Index of the focused element among the stops, or -1. */
export function activeStop(): number {
  const stops = window.__a11yStops ?? [];
  let a: Element | null = document.activeElement;
  while (a?.shadowRoot?.activeElement) a = a.shadowRoot.activeElement;
  if (!a) return -1;
  const at = stops.indexOf(a);
  if (at !== -1 || !(a instanceof HTMLInputElement) || a.type !== "radio" || !a.name) return at;
  const radio = a;
  return stops.findIndex((s) => s instanceof HTMLInputElement && s.type === "radio" && s.name === radio.name && s.form === radio.form);
}

export interface StopGeometry {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  /** 2.4.11: the centre and four inset corners all hit the element. */
  readonly covered: boolean;
  /** Target size (D-88): at least 44 x 44, or exempt. */
  readonly targetOk: boolean;
  readonly targetWidth: number;
  readonly targetHeight: number;
  readonly viewportWidth: number;
  readonly viewportHeight: number;
}

export function stopGeometry(i: number): StopGeometry | null {
  const stop = (window.__a11yStops ?? [])[i] as HTMLElement | undefined;
  if (!stop) return null;
  // In a radio group the focused radio may not be the group's stop (Shift+Tab lands on the last).
  const focused = document.activeElement;
  const sameGroup =
    focused instanceof HTMLInputElement && stop instanceof HTMLInputElement && focused.type === "radio" && stop.type === "radio" && !!focused.name && focused.name === stop.name && focused.form === stop.form;
  const el = sameGroup ? focused : stop;
  const rect = el.getClientRects()[0] ?? el.getBoundingClientRect();
  const inset = 2;
  const points: [number, number][] = [
    [rect.left + rect.width / 2, rect.top + rect.height / 2],
    [rect.left + inset, rect.top + inset],
    [rect.right - inset - 1, rect.top + inset],
    [rect.left + inset, rect.bottom - inset - 1],
    [rect.right - inset - 1, rect.bottom - inset - 1],
  ];
  // A control's own label can't obscure it: a radio or checkbox is hit-tested
  // as a circle or box inside its label, so its corners hit the label.
  const labels: readonly Element[] = [...((el as HTMLInputElement).labels ?? [])];
  const owns = (hit: Element | null) => !!hit && (hit === el || el.contains(hit) || labels.includes(hit));
  const covered = points.some(([x, y]) => !owns(document.elementFromPoint(x, y)));

  const measure = window.__a11yTarget;
  if (!measure) throw new Error("collectStops installs the target measure; call it first");
  const target = measure(el);
  return {
    x: rect.left,
    y: rect.top,
    width: rect.width,
    height: rect.height,
    covered,
    targetOk: target.ok,
    targetWidth: target.width,
    targetHeight: target.height,
    viewportWidth: document.documentElement.clientWidth,
    viewportHeight: window.innerHeight,
  };
}

/** Links a same-origin stylesheet and waits for it (the CSP refuses inline styles). */
export async function linkStylesheet(href: string): Promise<boolean> {
  const link = document.createElement("link");
  link.rel = "stylesheet";
  link.href = href;
  const loaded = new Promise<boolean>((done) => {
    link.addEventListener("load", () => done(true));
    link.addEventListener("error", () => done(false));
  });
  document.head.append(link);
  const ok = await loaded;
  await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
  return ok;
}

export interface TextProblem {
  readonly rule: "clipped-text" | "overlapping-text";
  readonly selector: string;
  readonly message: string;
}

/** 1.4.12 and 1.4.4: text that is clipped, or text of two blocks that overlaps. */
export function textProblems(): TextProblem[] {
  const nameOf = (el: Element) => (el.id ? `#${el.id}` : `${el.tagName.toLowerCase()}${el.classList.length ? `.${[...el.classList].join(".")}` : ""}`);
  const out: TextProblem[] = [];
  // Measure the settled layout, not whichever animation frame the engine
  // happens to be on: a transform mid-animation (a spinner's eighth of a
  // turn) widens its text's boxes for a moment, so a slow engine could catch
  // an overlap that isn't there. A transition or a finite animation on the
  // document timeline is finished, so its end state (the overridden font
  // size, a faded-in paragraph) is what gets measured; anything else
  // (infinite, or driven by scrolling) is cancelled, leaving the style it
  // animates from. Setting an absolute time would throw on a scroll-driven
  // animation and rewinding would measure text before the override applied.
  for (const a of document.getAnimations()) {
    const end = a.effect?.getComputedTiming().endTime;
    const finite = typeof end === "number" && Number.isFinite(end);
    if (a.timeline === document.timeline && (a instanceof CSSTransition || finite)) a.finish();
    else a.cancel();
  }
  for (const el of document.body.querySelectorAll("*")) {
    const cs = getComputedStyle(el);
    const clipX = cs.overflowX === "hidden" || cs.overflowX === "clip";
    const clipY = cs.overflowY === "hidden" || cs.overflowY === "clip";
    const clamp = cs.getPropertyValue("-webkit-line-clamp");
    const clamped = clamp !== "" && clamp !== "none";
    if (!clipX && !clipY && !clamped) continue;
    if (el.clientWidth <= 1 || el.clientHeight <= 1) continue; // the visually hidden pattern
    if (!(el.textContent ?? "").trim()) continue;
    if (((clipY || clamped) && el.scrollHeight > el.clientHeight + 1) || (clipX && el.scrollWidth > el.clientWidth + 1)) {
      out.push({ rule: "clipped-text", selector: nameOf(el), message: `text needs ${el.scrollWidth}x${el.scrollHeight} px but is clipped to ${el.clientWidth}x${el.clientHeight}` });
    }
  }
  const blockOf = (node: Node): Element | null => {
    let e = node.parentElement;
    while (e && /^inline|^contents$/.test(getComputedStyle(e).display)) e = e.parentElement;
    return e;
  };
  // Text inside the visually hidden pattern (a box of 1 px or less that
  // clips what overflows it) is read by screen readers and never seen: its
  // text's boxes spill past the clip, but nothing of it shows, so it can't
  // overlap anything a reader sees.
  const visuallyHidden = (el: Element): boolean => {
    for (let e: Element | null = el; e && e !== document.body; e = e.parentElement) {
      const cs = getComputedStyle(e);
      const clips = cs.overflowX === "hidden" || cs.overflowX === "clip" || cs.overflowY === "hidden" || cs.overflowY === "clip";
      if (clips && (e.clientWidth <= 1 || e.clientHeight <= 1)) return true;
    }
    return false;
  };
  const items: { block: Element; rect: DOMRect }[] = [];
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    if (!(n.textContent ?? "").trim()) continue;
    const parent = n.parentElement;
    if (!parent || !parent.checkVisibility({ visibilityProperty: true, opacityProperty: true }) || visuallyHidden(parent)) continue;
    const block = blockOf(n);
    if (!block) continue;
    const range = document.createRange();
    range.selectNodeContents(n);
    for (const rect of range.getClientRects()) if (rect.width > 0 && rect.height > 0) items.push({ block, rect });
  }
  const seen = new Set<string>();
  for (let i = 0; i < items.length; i++) {
    for (let j = i + 1; j < items.length; j++) {
      const a = items[i], b = items[j];
      if (!a || !b || a.block === b.block || a.block.contains(b.block) || b.block.contains(a.block)) continue;
      const w = Math.min(a.rect.right, b.rect.right) - Math.max(a.rect.left, b.rect.left);
      const h = Math.min(a.rect.bottom, b.rect.bottom) - Math.max(a.rect.top, b.rect.top);
      if (w > 1 && h > 1) {
        const key = `${nameOf(a.block)}|${nameOf(b.block)}`;
        if (seen.has(key)) continue;
        seen.add(key);
        out.push({ rule: "overlapping-text", selector: `${nameOf(a.block)} and ${nameOf(b.block)}`, message: "text of two blocks overlaps" });
      }
    }
  }
  return out;
}

export interface ReflowProblem {
  readonly selector: string;
  readonly message: string;
}

/** 1.4.10 at 320 px: nothing scrolls sideways except a focusable, named code block. */
export function reflowProblems(): ReflowProblem[] {
  const out: ReflowProblem[] = [];
  const doc = document.documentElement;
  if (doc.scrollWidth > doc.clientWidth + 1) out.push({ selector: "html", message: `the page is ${doc.scrollWidth} px wide in a ${doc.clientWidth} px viewport` });
  for (const el of document.body.querySelectorAll("*")) {
    const cs = getComputedStyle(el);
    if (!(cs.overflowX === "auto" || cs.overflowX === "scroll") || el.scrollWidth <= el.clientWidth + 1) continue;
    const named = el.hasAttribute("aria-label") || el.hasAttribute("aria-labelledby");
    if (el instanceof HTMLPreElement && el.tabIndex === 0 && named) continue;
    out.push({ selector: el.id ? `#${el.id}` : el.tagName.toLowerCase(), message: "scrolls sideways at 320 px and is not a focusable, named code block" });
  }
  return out;
}

export interface MotionProblem {
  readonly rule: "animation" | "transition";
  readonly selector: string;
}

/** Under prefers-reduced-motion: reduce, nothing animates or transitions. */
export function motionProblems(): MotionProblem[] {
  const out: MotionProblem[] = [];
  const nameOf = (el: Element) => (el.id ? `#${el.id}` : `${el.tagName.toLowerCase()}${el.classList.length ? `.${[...el.classList].join(".")}` : ""}`);
  for (const a of document.getAnimations()) {
    const target = (a.effect as KeyframeEffect | null)?.target;
    out.push({ rule: a instanceof CSSTransition ? "transition" : "animation", selector: target ? nameOf(target) : "(document)" });
  }
  const moving = (cs: CSSStyleDeclaration) => ({
    transition: cs.transitionDuration.split(",").some((d) => parseFloat(d) > 0),
    animation: cs.animationName.split(",").some((n) => n.trim() !== "none"),
  });
  for (const el of [document.documentElement, ...document.documentElement.querySelectorAll("*")]) {
    for (const pseudo of [null, "::before", "::after"]) {
      const m = moving(getComputedStyle(el, pseudo));
      if (m.animation) out.push({ rule: "animation", selector: `${nameOf(el)}${pseudo ?? ""}` });
      if (m.transition) out.push({ rule: "transition", selector: `${nameOf(el)}${pseudo ?? ""}` });
    }
  }
  return out;
}

export interface PageFacts {
  readonly title: string;
  readonly lang: string;
  readonly h1: string;
  readonly links: readonly string[];
  readonly accent: string | null;
}

export function pageFacts(): PageFacts {
  return {
    title: document.title.trim(),
    lang: document.documentElement.lang.trim(),
    h1: (document.querySelector("h1")?.textContent ?? "").replace(/\s+/g, " ").trim(),
    links: [...document.querySelectorAll("a[href]")].map((a) => (a as HTMLAnchorElement).href),
    accent: document.documentElement.dataset["accent"] ?? null,
  };
}
