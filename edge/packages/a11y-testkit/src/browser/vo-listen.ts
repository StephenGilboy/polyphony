// VoiceOver's stream listener (ACC-0003, plan Approach 4). VoiceOver's
// scripting dictionary exposes only its last phrase, so the listener reads it
// continuously (one osascript per read, the faster of the two pollers in the
// trial run: about 72 ms a read) and keeps each change. It only reads: it
// sends no key and changes no setting. A phrase said twice back to back
// reads the same and counts once; that is the stated limit.

import { execFile } from "node:child_process";
import { ChangeList, type Heard } from "../stream.ts";

const READ = 'tell application "VoiceOver"\nwith transaction\nreturn content of last phrase\nend transaction\nend tell\n';

export interface VoListener {
  readonly heard: readonly Heard[];
  clear(): void;
  stop(): Promise<{ reads: number; errors: number }>;
}

/**
 * More than half the reads failed: VoiceOver's scripting stopped answering,
 * so what was heard says nothing about the page (an outside cause).
 */
export function pollerLost(counts: { reads: number; errors: number }): boolean {
  return counts.errors * 2 > counts.reads;
}

function readOnce(): Promise<string | null> {
  return new Promise((resolve) => {
    const child = execFile("/usr/bin/osascript", [], { timeout: 5_000 }, (error, stdout) => resolve(error ? null : stdout.replace(/\r?\n$/, "")));
    child.stdin?.end(READ);
  });
}

/** Starts reading; the phrase on screen at the start is the baseline, kept out of `heard` until it changes. */
export async function listenVoiceOver(opts: { now?: () => number; read?: () => Promise<string | null> } = {}): Promise<VoListener> {
  const now = opts.now ?? (() => performance.now());
  const read = opts.read ?? readOnce;
  const t0 = now();
  const baseline = await read();
  let list = new ChangeList(baseline);
  let reads = 1;
  let errors = baseline === null ? 1 : 0;
  let stopped = false;
  const loop = (async () => {
    while (!stopped) {
      const p = await read();
      reads++;
      if (p === null) {
        errors++;
        continue;
      }
      list.push(p, Math.round(now() - t0));
    }
  })();
  return {
    get heard() {
      return list.heard;
    },
    clear() {
      const last = list.heard.at(-1)?.text ?? baseline;
      list = new ChangeList(last);
    },
    async stop() {
      stopped = true;
      await loop;
      return { reads, errors };
    },
  };
}
