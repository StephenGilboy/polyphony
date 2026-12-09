// Writes one transcript file (ACC-0003), refusing to write any phrase shaped
// like a credential: the run fails as transcript:secret-shape instead.
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { credentialShape, renderTranscript, type TranscriptStep } from "../transcript.ts";

export class TranscriptSecret extends Error {
  override readonly cause = "transcript:secret-shape";
  constructor(file: string, shape: string) {
    super(`transcript:secret-shape: ${file} would hold a ${shape}; nothing was written`);
  }
}

/** Writes `dir/name` and returns its path, or throws TranscriptSecret and writes nothing. */
export function writeTranscript(dir: string, name: string, steps: readonly TranscriptStep[]): string {
  for (const s of steps) {
    for (const p of [s.title, ...s.phrases]) {
      const shape = credentialShape(p);
      if (shape) throw new TranscriptSecret(name, shape);
    }
  }
  mkdirSync(dir, { recursive: true });
  const file = join(dir, name);
  writeFileSync(file, renderTranscript(steps));
  return file;
}
