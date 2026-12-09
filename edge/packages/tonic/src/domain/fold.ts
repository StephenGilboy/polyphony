// The fold (TON-0001, D-121): one comparison form for link text, ported
// from fugue-core's `fold.rs` so Tonic's link-text rule judges a label as
// Fugue's does. It lowers case, collapses white space, turns full-width ASCII
// into ASCII, drops combining marks, turns precomposed Latin letters into
// their base letter and maps a fixed table of Cyrillic and Greek look-alikes
// to Latin letters. Not a confusable skeleton. A Node test reads fold.rs and
// asserts these tables equal its tables (until FU-176 makes one copy).

/** Precomposed Latin letters and their base letter, as inclusive ranges of code points. */
export const PRECOMPOSED: readonly (readonly [number, number, string])[] = [
  [0x00E0, 0x00E5, "a"],
  [0x00E7, 0x00E7, "c"],
  [0x00E8, 0x00EB, "e"],
  [0x00EC, 0x00EF, "i"],
  [0x00F1, 0x00F1, "n"],
  [0x00F2, 0x00F6, "o"],
  [0x00F8, 0x00F8, "o"],
  [0x00F9, 0x00FC, "u"],
  [0x00FD, 0x00FD, "y"],
  [0x00FF, 0x00FF, "y"],
  [0x0100, 0x0105, "a"],
  [0x0106, 0x010D, "c"],
  [0x010E, 0x0111, "d"],
  [0x0112, 0x011B, "e"],
  [0x011C, 0x0123, "g"],
  [0x0124, 0x0127, "h"],
  [0x0128, 0x0131, "i"],
  [0x0134, 0x0135, "j"],
  [0x0136, 0x0137, "k"],
  [0x0139, 0x0142, "l"],
  [0x0143, 0x0148, "n"],
  [0x014C, 0x0151, "o"],
  [0x0154, 0x0159, "r"],
  [0x015A, 0x0161, "s"],
  [0x0162, 0x0167, "t"],
  [0x0168, 0x0173, "u"],
  [0x0174, 0x0175, "w"],
  [0x0176, 0x0178, "y"],
  [0x0179, 0x017E, "z"],
  [0x017F, 0x017F, "s"],
  [0x01A0, 0x01A1, "o"],
  [0x01AF, 0x01B0, "u"],
  [0x1E00, 0x1E01, "a"],
  [0x1E02, 0x1E07, "b"],
  [0x1E08, 0x1E09, "c"],
  [0x1E0A, 0x1E13, "d"],
  [0x1E14, 0x1E1D, "e"],
  [0x1E1E, 0x1E1F, "f"],
  [0x1E20, 0x1E21, "g"],
  [0x1E22, 0x1E2B, "h"],
  [0x1E2C, 0x1E2F, "i"],
  [0x1E30, 0x1E35, "k"],
  [0x1E36, 0x1E3D, "l"],
  [0x1E3E, 0x1E43, "m"],
  [0x1E44, 0x1E4B, "n"],
  [0x1E4C, 0x1E53, "o"],
  [0x1E54, 0x1E57, "p"],
  [0x1E58, 0x1E5F, "r"],
  [0x1E60, 0x1E69, "s"],
  [0x1E6A, 0x1E71, "t"],
  [0x1E72, 0x1E7B, "u"],
  [0x1E7C, 0x1E7F, "v"],
  [0x1E80, 0x1E89, "w"],
  [0x1E8A, 0x1E8D, "x"],
  [0x1E8E, 0x1E8F, "y"],
  [0x1E90, 0x1E95, "z"],
  [0x1E96, 0x1E96, "h"],
  [0x1E97, 0x1E97, "t"],
  [0x1E98, 0x1E98, "w"],
  [0x1E99, 0x1E99, "y"],
  [0x1EA0, 0x1EB7, "a"],
  [0x1EB8, 0x1EC7, "e"],
  [0x1EC8, 0x1ECB, "i"],
  [0x1ECC, 0x1EE3, "o"],
  [0x1EE4, 0x1EF1, "u"],
  [0x1EF2, 0x1EF9, "y"],
];

/** Cyrillic and Greek letters that look like a Latin letter, and that letter. Looked up before lower-casing. */
export const LOOK_ALIKES: readonly (readonly [string, string])[] = [
  ["\u0405", "s"],
  ["\u0406", "i"],
  ["\u0408", "j"],
  ["\u0410", "a"],
  ["\u0412", "b"],
  ["\u0415", "e"],
  ["\u041A", "k"],
  ["\u041C", "m"],
  ["\u041D", "h"],
  ["\u041E", "o"],
  ["\u0420", "p"],
  ["\u0421", "c"],
  ["\u0422", "t"],
  ["\u0423", "y"],
  ["\u0425", "x"],
  ["\u0430", "a"],
  ["\u0435", "e"],
  ["\u043E", "o"],
  ["\u0440", "p"],
  ["\u0441", "c"],
  ["\u0443", "y"],
  ["\u0445", "x"],
  ["\u0451", "e"],
  ["\u0455", "s"],
  ["\u0456", "i"],
  ["\u0457", "i"],
  ["\u0458", "j"],
  ["\u04CF", "l"],
  ["\u0501", "d"],
  ["\u0391", "a"],
  ["\u0392", "b"],
  ["\u0395", "e"],
  ["\u0396", "z"],
  ["\u0397", "h"],
  ["\u0399", "i"],
  ["\u039A", "k"],
  ["\u039C", "m"],
  ["\u039D", "n"],
  ["\u039F", "o"],
  ["\u03A1", "p"],
  ["\u03A4", "t"],
  ["\u03A5", "y"],
  ["\u03A7", "x"],
  ["\u03B1", "a"],
  ["\u03B9", "i"],
  ["\u03BA", "k"],
  ["\u03BD", "v"],
  ["\u03BF", "o"],
  ["\u03C1", "p"],
  ["\u03C4", "t"],
  ["\u03C5", "u"],
  ["\u03C7", "x"],
];

/** Combining marks dropped by the fold, as inclusive ranges. */
export const COMBINING: readonly (readonly [number, number])[] = [
  [0x0300, 0x036F],
  [0x1AB0, 0x1AFF],
  [0x1DC0, 0x1DFF],
  [0x20D0, 0x20FF],
  [0xFE20, 0xFE2F],
];

const LOOK_ALIKE = new Map<string, string>(LOOK_ALIKES.map(([from, to]) => [from, to]));

function baseLetter(c: string): string | undefined {
  const n = c.codePointAt(0) ?? 0;
  return PRECOMPOSED.find(([first, last]) => n >= first && n <= last)?.[2];
}

function isCombining(c: string): boolean {
  const n = c.codePointAt(0) ?? 0;
  return COMBINING.some(([first, last]) => n >= first && n <= last);
}

/** Full-width ASCII (U+FF01 to U+FF5E) as ASCII, and the ideographic space as a space. */
function narrow(c: string): string {
  const n = c.codePointAt(0) ?? 0;
  if (n >= 0xff01 && n <= 0xff5e) return String.fromCodePoint(n - 0xfee0);
  return n === 0x3000 ? " " : c;
}

function folded(c: string): string {
  const latin = LOOK_ALIKE.get(c);
  if (latin !== undefined) return latin;
  let out = "";
  for (const lower of c.toLowerCase()) {
    const alike = LOOK_ALIKE.get(lower);
    const base = baseLetter(lower);
    if (alike !== undefined) out += alike;
    else if (base !== undefined) out += base;
    else if (!isCombining(lower)) out += lower;
  }
  return out;
}

/** The folded form of `s`: white-space runs become one space, and leading and trailing white space goes. */
export function fold(s: string): string {
  let out = "";
  for (const c of s) out += folded(narrow(c));
  return out.split(/\p{White_Space}+/u).filter((w) => w !== "").join(" ");
}
