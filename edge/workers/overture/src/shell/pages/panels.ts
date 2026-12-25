// The Panels of a composed page (OVT-0010, D-384, D-402): their Copies are
// looked up, and Cadence is asked for every Panel but those with a fresh
// Copy or a key that rests. An older Copy is only for when that read fails.
// What the read leaves to do (Copies to store, remove and refresh, keys that
// rest) waits until its caller says the answer is used: a read made on a
// Page that has changed since is dropped, and leaves nothing behind
// (OVT-0011).
import type { PageBlock } from "@polyphony/counterpoint";
import type { CheckedAnswer } from "../../domain/compose/answer.ts";
import { type AfterRead, afterRead } from "../../domain/compose/after.ts";
import type { Copy, PageAnswer, PageInput, PanelKind, PanelResult } from "../../domain/compose/page.ts";
import type { Holder } from "../../domain/compose/resting.ts";
import { copyKeys } from "./outcomes.ts";
import { askCadence } from "./read.ts";
import { blocksOf, refresh } from "./refresh.ts";
import type { Visit } from "./visit.ts";

export interface PanelRead {
  readonly read: CheckedAnswer;
  readonly copies: ReadonlyMap<string, Copy>;
  /** Uses the answer: its Copies are stored, removed and refreshed after the response. */
  readonly keep: () => void;
}

export interface PanelAsk {
  /** The Page's Blocks, as Counterpoint's PageBlocks JSON. */
  readonly blocksText: string;
  readonly done: Promise<PanelRead>;
  /** What was left of the reads' time when it was asked for, in milliseconds. */
  readonly readMs: number;
  /** Gives back the keys the read held, before or after it ends. */
  readonly drop: () => void;
}

export function askPanels(visit: Visit, input: Pick<PageInput, "place" | "tier" | "kinds">, blocksText: string): PanelAsk {
  const { resting, now, pages } = visit;
  const holder: Holder = Symbol("panels");
  const keys = panelKeys(input, blocksText);
  const held = new Set<string>();
  const readMs = visit.readLeft();
  let dropped = false;

  const done = (async (): Promise<PanelRead> => {
    const found = keys.size === 0 ? new Map<string, Copy>() : await visit.find(keys.keys());
    const copies = usable(found, keys, pages.copyStaleSecs, Math.floor(now() / 1000));
    const unread = [...keys.keys()].filter((key) => {
      if (spared(visit, key, copies.get(key))) return true;
      if (!dropped && retry(visit, key, holder)) held.add(key);
      return false;
    });
    const askedMs = now();
    const read = await askCadence(visit.publicChat, { place: input.place, blocksText, deadlineMs: Math.max(1, visit.readLeft()), waitMs: visit.left(), copyKeys: unread, requestId: visit.requestId });
    const keep = () => {
      const after = afterRead({ results: resultsOf(read.answer), keys, held, holder, now: now() }, resting);
      settle(visit, after, keys, holder, askedMs, async (refreshed, times) => {
        // From the page's own place, or the home page's would use up the other pages' count (D-442).
        const again = JSON.stringify({ place: input.place, blocks: blocksOf(read.answer, refreshed) satisfies PageBlock[] });
        return resultsOf((await askCadence(visit.publicChat, { place: input.place, blocksText: again, ...times, copyKeys: [], requestId: visit.requestId })).answer);
      });
    };
    return { read, copies, keep };
  })();

  return {
    blocksText,
    done,
    readMs,
    drop() {
      dropped = true;
      for (const key of held) resting.giveBack(key, holder, now());
    },
  };
}

/** Whether a key needs no read now: its Copy is fresh, or it rests after a failure. */
export const spared = ({ resting, now, pages }: Visit, key: string, copy: Copy | undefined): boolean => (copy !== undefined && Math.floor(now() / 1000) - copy.madeAt <= pages.copyFreshSecs) || resting.rests(key, now());

/** Takes a key whose rest is over, so that this request tries again and the others see it resting. */
export const retry = ({ resting, now }: Visit, key: string, holder: Holder): boolean => resting.due(key, now()) && resting.take(key, holder, now());

type Again = (keys: ReadonlyMap<string, PanelKind>, times: { readonly deadlineMs: number; readonly waitMs: number }) => Promise<readonly PanelResult[]>;

/** Leaves the Copies of a read asked for at `askedMs`, and its one more try for what was late, for after the response. */
export function settle(visit: Visit, after: AfterRead, keys: ReadonlyMap<string, PanelKind>, holder: Holder, askedMs: number, again: Again): void {
  if (after.store.size > 0 || after.remove.length > 0) visit.later(visit.change(after.store, after.remove, askedMs));
  if (after.refresh.length === 0) return;
  const late = new Map([...keys].filter(([key]) => after.refresh.includes(key)));
  visit.later(refresh(visit, late, holder, (times) => again(late, times)));
}

const resultsOf = (answer: PageAnswer): readonly PanelResult[] => (answer.type === "planned" ? answer.panels : []);

/** The Page's Panels that can have a Copy, each key with its kind as Overture shows it. */
function panelKeys({ kinds, tier }: Pick<PageInput, "tier" | "kinds">, blocksText: string): Map<string, PanelKind> {
  return new Map(
    [...copyKeys(blocksText, tier)].flatMap(([key, name]) => {
      const kind = kinds.get(name);
      return kind === undefined ? [] : [[key, kind] as const];
    }),
  );
}

/** The Copies that could show: any other is no Copy, so its Panel is read. */
export function usable(found: ReadonlyMap<string, Copy>, keys: ReadonlyMap<string, PanelKind>, staleSecs: number, now: number): Map<string, Copy> {
  return new Map([...found].filter(([key, { madeAt, value }]) => madeAt <= now && now - madeAt <= staleSecs && (keys.get(key)?.blocks(value) ?? null) !== null));
}
