// ARIA snapshots (D-121 layer 2): the page's accessibility tree, as
// Playwright's `locator.ariaSnapshot()` prints it, compared exactly as text
// with the file committed beside the test. Not `toMatchAriaSnapshot`, which
// turns numbers, units and ids in a written file into patterns and matches
// children loosely by default. Pure: the caller reads and writes the file.


/** Playwright's `config.updateSnapshots`: "default" when no flag is given, "changed" for a bare `-u`. */
export type UpdateSnapshots = "all" | "changed" | "missing" | "none" | "default";

export type SnapshotOutcome =
  | { readonly kind: "same" }
  | { readonly kind: "written" }
  | { readonly kind: "missing" }
  | { readonly kind: "changed"; readonly diff: string };

/** Whether this run may write the file: never without an update flag, so the gate always reports. */
export function mayWrite(update: UpdateSnapshots, exists: boolean, differs: boolean): boolean {
  if (update === "all") return true;
  if (update === "changed") return !exists || differs;
  if (update === "missing") return !exists;
  return false;
}

/** LF line endings (a checkout with core.autocrlf writes CRLF) and a final newline. */
const withNewline = (raw: string) => {
  const s = raw.replaceAll("\r\n", "\n");
  return s.endsWith("\n") ? s : `${s}\n`;
};

/** Compares the page's tree with the committed text (null when there is no file). */
export function compareSnapshot(actual: string, committed: string | null, update: UpdateSnapshots): SnapshotOutcome {
  const want = committed === null ? null : withNewline(committed);
  const got = withNewline(actual);
  const differs = want !== null && want !== got;
  if (want !== null && !differs) return { kind: "same" };
  if (mayWrite(update, want !== null, differs)) return { kind: "written" };
  if (want === null) return { kind: "missing" };
  return { kind: "changed", diff: lineDiff(want, got) };
}

/** A short line diff: the committed lines that went (-) and the page's lines that came (+). */
export function lineDiff(committed: string, actual: string): string {
  const a = committed.split("\n");
  const b = actual.split("\n");
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start++;
  let endA = a.length - 1;
  let endB = b.length - 1;
  while (endA >= start && endB >= start && a[endA] === b[endB]) {
    endA--;
    endB--;
  }
  return [...a.slice(start, endA + 1).map((l) => `- ${l}`), ...b.slice(start, endB + 1).map((l) => `+ ${l}`)].join("\n");
}

export const SNAPSHOT_HELP = `development/backlog/stories/ACC-0002-live-regions-forms-snapshots.md (ARIA snapshots: samples need fixed data, no current dates, build ids or random ids; update with pnpm a11y --update-snapshots)`;
