// The fixtures' contrast table, declared by hand (D-121): every text,
// control, border and focus pairing the fixture pages use.
import type { Pairing } from "../src/contrast.ts";

export const fixturePairings: readonly Pairing[] = [
  { fg: "--fg", bg: "--bg", kind: "text" },
  { fg: "--fg", bg: "--surface", kind: "text" },
  { fg: "--accent", bg: "--bg", kind: "text" },
  { fg: "--accent", bg: "--surface", kind: "text" },
  { fg: "--on-accent", bg: "--accent", kind: "text" },
  { fg: "--border", bg: "--bg", kind: "non-text" },
  { fg: "--border", bg: "--surface", kind: "non-text" },
  // D-124's two rings: the accent ring against the inner page-colour ring,
  // and against each surface it may sit on.
  { fg: "--accent", bg: "--bg", kind: "focus" },
  { fg: "--accent", bg: "--surface", kind: "focus" },
];
