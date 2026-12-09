// The nightly report's issue upkeep (ACC-0003, acceptance 4, plan Approach
// 10), planned purely from the open issues and each reader job's outputs.
// - An issue is ours only if github-actions[bot] opened it and its body holds
//   our marker; a person's issue is never commented on or closed.
// - A failing page scenario opens one issue per reader, or comments on it.
// - Only a key in a finished run's passed output closes its issue.
// - A reader whose outputs are missing or malformed "could not run": it opens
//   or comments on its outside issue only, and closes nothing.
// - At most 20 writes per run.
// Imports only relative .ts files with erasable syntax, so the report job
// loads it with plain Node and no install. Pure; no IO.

import { parseOutputs, READERS, type Results, type ScreenReader } from "./results.ts";

export const BOT = "github-actions[bot]";
export const WRITE_CAP = 20;

export interface OpenIssue {
  readonly number: number;
  readonly title: string;
  readonly body: string;
  readonly author: string;
}

export interface ReaderOutcome {
  readonly reader: ScreenReader;
  /** The job's result: success, failure, cancelled or skipped. */
  readonly result: string;
  readonly passed?: string;
  readonly failed?: string;
  readonly outside?: string;
  readonly artifactUrl?: string;
}

export interface RunInfo {
  readonly url: string;
}

export type IssueAction =
  | { readonly kind: "open"; readonly title: string; readonly body: string }
  | { readonly kind: "comment"; readonly number: number; readonly body: string }
  | { readonly kind: "close"; readonly number: number; readonly body: string };

export interface IssuePlan {
  readonly actions: readonly IssueAction[];
  readonly couldNotRun: readonly ScreenReader[];
  /** Lines for the job summary. */
  readonly summary: readonly string[];
}

const LABEL: Readonly<Record<ScreenReader, string>> = { voiceover: "VoiceOver", nvda: "NVDA" };
const SCENARIO: Readonly<Record<string, string>> = { headings: "heading walk", landmarks: "landmark walk", tab: "Tab walk", form: "form errors", chat: "chat stream", walks: "walks" };

export const marker = (key: string, reader: ScreenReader) => `<!-- screen-readers:${key}:${reader} -->`;
export const outsideMarker = (reader: ScreenReader) => `<!-- screen-readers:outside:${reader} -->`;

/** "Screen readers: clean /form sample 0, form errors fails on VoiceOver". */
export function titleFor(key: string, reader: ScreenReader): string {
  const [site = "", slug = "", index = "", scenario = ""] = key.split(".");
  const page = slug === "index" ? "/" : `/${slug}`;
  return `Screen readers: ${site} ${page} sample ${index}, ${SCENARIO[scenario] ?? scenario} fails on ${LABEL[reader]}`;
}

const outsideTitle = (reader: ScreenReader) => `Screen readers could not run on ${LABEL[reader]}`;
const ours = (i: OpenIssue, m: string) => i.author === BOT && i.body.includes(m);

function links(run: RunInfo, o: ReaderOutcome): string {
  return `Run: ${run.url}${o.artifactUrl ? `\nTranscripts (${LABEL[o.reader]}): ${o.artifactUrl}` : ""}`;
}

export function planIssues(open: readonly OpenIssue[], outcomes: readonly ReaderOutcome[], run: RunInfo, cap = WRITE_CAP): IssuePlan {
  const actions: IssueAction[] = [];
  const couldNotRun: ScreenReader[] = [];
  const summary: string[] = [];
  const find = (m: string) => open.find((i) => ours(i, m));
  const openOrComment = (m: string, title: string, body: string) => {
    const existing = find(m);
    actions.push(existing ? { kind: "comment", number: existing.number, body } : { kind: "open", title, body: `${m}\n${body}` });
  };
  for (const reader of READERS) {
    const o = outcomes.find((x) => x.reader === reader) ?? { reader, result: "missing" };
    const checked = parseOutputs(reader, o);
    if (!checked.ok) {
      couldNotRun.push(reader);
      summary.push(`${LABEL[reader]} could not run (job result: ${o.result}; ${checked.reason}). No page issue was opened or closed.`);
      openOrComment(outsideMarker(reader), outsideTitle(reader), `${LABEL[reader]} could not run, so no page was heard (job result: ${o.result}; ${checked.reason}).\n${links(run, o)}`);
      continue;
    }
    const r: Results = checked.results;
    for (const key of new Set(r.failed.map((f) => f.key))) {
      const causes = r.failed.filter((f) => f.key === key).map((f) => f.cause);
      summary.push(`${LABEL[reader]}: ${key} fails (${causes.join(", ")})`);
      openOrComment(marker(key, reader), titleFor(key, reader), `${titleFor(key, reader)}: ${causes.join(", ")}.\n${links(run, o)}`);
    }
    for (const key of r.passed) {
      const existing = find(marker(key, reader));
      if (existing) actions.push({ kind: "close", number: existing.number, body: `Passed on ${LABEL[reader]} in ${run.url}` });
    }
    const outsideIssue = find(outsideMarker(reader));
    if (r.outside.length > 0) {
      const causes = r.outside.map((x) => x.cause).join(", ");
      summary.push(`${LABEL[reader]} could not run some scenarios: ${causes}`);
      openOrComment(outsideMarker(reader), outsideTitle(reader), `${LABEL[reader]} could not run (${causes}). Page issues were left as they were.\n${links(run, o)}`);
    } else if (outsideIssue && r.passed.length + r.failed.length > 0) {
      actions.push({ kind: "close", number: outsideIssue.number, body: `${LABEL[reader]} ran in ${run.url}` });
    }
  }
  if (actions.length <= cap) return { actions, couldNotRun, summary };
  const kept = actions.slice(0, cap - 1);
  const left = actions.length - kept.length;
  const note = `${left} more issue updates were left for the next run (at most ${cap} writes per run). ${run.url}`;
  const anyOutside = open.find((i) => READERS.some((rd) => ours(i, outsideMarker(rd))));
  const first = READERS[0] ?? "voiceover";
  kept.push(anyOutside ? { kind: "comment", number: anyOutside.number, body: note } : { kind: "open", title: outsideTitle(first), body: `${outsideMarker(first)}\n${note}` });
  return { actions: kept, couldNotRun, summary: [...summary, note] };
}
