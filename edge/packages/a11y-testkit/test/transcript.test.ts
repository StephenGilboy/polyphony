// ACC-0003 (acceptance 2, security 5): the spoken transcript per page and
// scenario, in a stable, diffable text form, never written if a phrase looks
// like a credential.
import { mkdtempSync, readFileSync, existsSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { credentialShape, renderTranscript, transcriptName, type TranscriptStep } from "../src/transcript.ts";
import { TranscriptSecret, writeTranscript } from "../src/browser/transcript-file.ts";

const STEPS: TranscriptStep[] = [
  { title: "heading walk", phrases: ["heading level 1   Trial chat", "heading level 2 Ask the trial"] },
  { title: "Tab walk", phrases: ["Ask\nbutton"] },
];

describe("renderTranscript", () => {
  it("given the same phrases twice, then the files are byte-identical, with a heading line per step and one phrase per line, LF only", () => {
    const a = renderTranscript(STEPS);
    expect(renderTranscript(structuredClone(STEPS))).toBe(a);
    expect(a).toBe("# heading walk\nheading level 1 Trial chat\nheading level 2 Ask the trial\n# Tab walk\nAsk button\n");
    expect(a).not.toMatch(/\r/);
  });

  it("given a step with nothing heard, then the step heading is kept with no lines under it", () => {
    expect(renderTranscript([{ title: "landmark walk", phrases: [] }])).toBe("# landmark walk\n");
  });

  it("given the same run twice, then no time or run id appears in it", () => {
    expect(renderTranscript(STEPS)).not.toMatch(/\d{4}-\d{2}-\d{2}|\d+ ms|run/);
  });

  it("given a site, page, sample and scenario, then the file name is stable and safe", () => {
    expect(transcriptName("clean", "form-plain", 0, "tab")).toBe("clean.form-plain.0.tab.txt");
  });
});

// Shapes are built at run time, so this file holds no literal token the secret scan would flag.
const gh = (kind: string, body: string) => ["gh", kind, "_", body].join("");
const jwtLike = () => [["ey", "JhbGciOiJIUzI1NiJ9"].join(""), ["ey", "JzdWIiOiIxIn0"].join(""), "c2lnbmF0dXJlLXNpZ25hdHVyZQ"].join(".");

describe("security: credential shapes", () => {
  it("given a phrase shaped like a GitHub token, a JWT or a PEM block, then it is named", () => {
    expect(credentialShape(gh("p", "a".repeat(36)))).toBe("github-token");
    expect(credentialShape(`the token ${gh("o", "B".repeat(36))} was read`)).toBe("github-token");
    expect(credentialShape(["github", "pat", "1".repeat(22), "x".repeat(59)].join("_"))).toBe("github-token");
    expect(credentialShape(jwtLike())).toBe("jwt");
    expect(credentialShape(["-----BEGIN", "PRIVATE KEY-----"].join(" "))).toBe("pem");
  });

  it("given ordinary page words, then nothing is named", () => {
    expect(credentialShape("heading level 1 Trial chat")).toBeNull();
    expect(credentialShape("Enter the six digits from your authenticator app")).toBeNull();
  });
});

describe("security: writing a transcript", () => {
  let dir = "";
  afterEach(() => {
    if (dir) rmSync(dir, { recursive: true, force: true });
  });

  it("given clean phrases, then the file is written under the reader's folder", () => {
    dir = mkdtempSync(join(tmpdir(), "transcript-"));
    const file = writeTranscript(dir, "clean.index.0.headings.txt", STEPS);
    expect(readFileSync(file, "utf8")).toBe(renderTranscript(STEPS));
  });

  it("given a phrase holding a credential shape, then no file is written and transcript:secret-shape is thrown", () => {
    dir = mkdtempSync(join(tmpdir(), "transcript-"));
    expect(() => writeTranscript(dir, "clean.index.0.tab.txt", [{ title: "Tab walk", phrases: [gh("s", "z".repeat(36))] }])).toThrow(TranscriptSecret);
    expect(existsSync(join(dir, "clean.index.0.tab.txt"))).toBe(false);
  });
});
