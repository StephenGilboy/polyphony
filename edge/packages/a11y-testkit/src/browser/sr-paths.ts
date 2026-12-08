// Where a screen-reader run writes (ACC-0003): target/a11y/screen-readers/
// <reader>/<package>/, holding results.json, run.json and one transcript per
// page sample and scenario. The reader comes from READER, set by
// screen-readers.sh.
import { basename, join } from "node:path";
import { READERS, type ScreenReader } from "../results.ts";
import { a11yOutDir, repoRoot } from "./paths.ts";

export function readerFromEnv(): ScreenReader {
  const r = process.env["READER"];
  if (!READERS.includes(r as ScreenReader)) throw new Error(`READER must be one of ${READERS.join(", ")}; it is ${JSON.stringify(r)}`);
  return r as ScreenReader;
}

export function srOutDir(reader: ScreenReader, packageDir = process.cwd()): string {
  return join(repoRoot(packageDir), "target", "a11y", "screen-readers", reader, basename(a11yOutDir(packageDir)));
}
