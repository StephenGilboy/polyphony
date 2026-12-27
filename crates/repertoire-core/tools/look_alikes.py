#!/usr/bin/env python3
"""Writes src/look_alikes.rs, the wider table of look-alike letters.

Usage: tools/look_alikes.py <UnicodeData.txt> <confusables.txt>

Both files are Unicode's own, of one version (the one the Rust toolchain's
`char` tables have), from https://www.unicode.org/Public/<version>/: `ucd/`
and `security/`. They are read, never kept in the repo. Their SHA-256 below
must match, so a rerun gives the same table.

A character gets the first of these that is only ASCII letters and digits:

1. its compatibility form (NFKC), without marks: mathematical, circled,
   superscript letters and digits, ligatures. Its letters are looked up in turn;
2. the letter its name says: a letter with a stroke or hook, a small capital,
   a white letter on a black circle or square;
3. for a letter, the one letter UTS #39 calls confusable with it: Cherokee,
   Coptic, Lisu and so on. Several letters only for a Latin source. UTS #39
   gives `l` for a capital I too, so one whose name says I or iota is an `i`.

Case must not make two texts differ, so a letter that gets none has the letter of
its other case. Left out: what `fold.rs` lists itself, and a character that isn't
a letter or number, because a word ends there (but see SYMBOLS).
"""

import hashlib
import re
import sys
from pathlib import Path

VERSION = "18.0.0"
SHA256 = {
    "UnicodeData.txt": "0736451de439ae7baf1425136617da495e09ee5afbe6e394374db7009ea08950",
    "confusables.txt": "6ed3ee967c9dfdf6677d563c9985182fbc50a2efb7d6059cd57b2e2ce18f5b92",
}
HERE = Path(__file__).resolve().parent.parent / "src"
NAMED = re.compile(
    r"LATIN (?:SMALL|CAPITAL) LETTER ([A-Z])(?: WITH .*)?"
    r"|LATIN LETTER SMALL CAPITAL ([A-Z])"
    r"|NEGATIVE (?:CIRCLED|SQUARED) LATIN CAPITAL LETTER ([A-Z])"
)
SYMBOLS = re.compile(
    r"(?:PARENTHESIZED|OUTLINED) LATIN (?:SMALL|CAPITAL) LETTER ([A-Z])"
    r"|REGIONAL INDICATOR SYMBOL LETTER ([A-Z])"
)
PLAIN = re.compile(r"[a-z0-9]+")


def read(path: str, name: str) -> str:
    data = Path(path).read_bytes()
    if hashlib.sha256(data).hexdigest() != SHA256[name]:
        sys.exit(f"{path} is not {name} of Unicode {VERSION}")
    return data.decode("utf-8")


def listed_by_hand() -> set[int]:
    """What fold.rs has a letter for: its tables and full-width ASCII."""
    source = (HERE / "fold.rs").read_text(encoding="utf-8").split("#[cfg(test)]")[0]
    found = set(range(0xFF01, 0xFF5F))
    for first, last in re.findall(r"\(0x([0-9A-F]+), 0x([0-9A-F]+), '", source):
        found.update(range(int(first, 16), int(last, 16) + 1))
    found.update(int(c, 16) for c in re.findall(r"\('\\u\{([0-9A-F]+)\}', '", source))
    return found


def hand_letters() -> dict[int, str]:
    source = (HERE / "fold.rs").read_text(encoding="utf-8")
    return {int(c, 16): to for c, to in re.findall(r"\('\\u\{([0-9A-F]+)\}', '([a-z])'", source)}


def main() -> None:
    if len(sys.argv) != 3:
        sys.exit(__doc__)
    rows = [r.split(";") for r in read(sys.argv[1], "UnicodeData.txt").splitlines()]
    chars = {int(r[0], 16): r for r in rows if not r[1].startswith("<")}
    confusable: dict[int, list[int]] = {}
    for line in read(sys.argv[2], "confusables.txt").lstrip("\ufeff").splitlines():
        parts = line.split("#")[0].split(";")
        if len(parts) >= 3:
            confusable[int(parts[0], 16)] = [int(c, 16) for c in parts[1].split()]
    by_hand, hand = listed_by_hand(), hand_letters()

    def is_mark(n: int) -> bool:
        return n in chars and chars[n][2].startswith("M")

    def decomposed(n: int) -> list[int]:
        form = chars[n][5] if n in chars else ""
        if not form:
            return [n]
        parts = [int(c, 16) for c in form.split() if not c.startswith("<")]
        return [d for p in parts for d in decomposed(p)]

    def lower(n: int) -> str:
        return chr(n).lower() if n < 0x80 else hand.get(n, chr(n))

    def by_form(n: int) -> str:
        parts = [d for d in decomposed(n) if not is_mark(d)]
        # A raised small capital's form is a small capital, which has its own.
        return "".join(lower(d) if d == n or lower(d).isascii() else letters(d) or "?" for d in parts)

    def by_name(n: int) -> str:
        m = NAMED.fullmatch(chars[n][1])
        return next(g for g in m.groups() if g).lower() if m else ""

    def unconfused(n: int, seen: frozenset[int]) -> str:
        target = [t for t in confusable.get(n, []) if not is_mark(t)]
        name = chars[n][1]
        if n in seen or not chars[n][2].startswith("L"):
            return ""
        if len(target) != 1 and not name.startswith("LATIN "):
            return ""
        out = "".join(lower(t) if lower(t).isascii() else letters(t, seen | {n}) or "?" for t in target)
        if out == "l" and re.search(r" (I|IOTA)( |$)", name):
            return "i"
        return out if out.isalpha() else ""

    def letters(n: int, seen: frozenset[int] = frozenset()) -> str:
        if n not in chars:
            return ""
        for found in (by_form(n), by_name(n), unconfused(n, seen)):
            if PLAIN.fullmatch(found):
                return found
        return ""

    def counts_as_letter(n: int) -> bool:
        # Circled and squared letters are Alphabetic, though their category is So.
        blocks = ((0x24B6, 0x24E9), (0x1F130, 0x1F149), (0x1F150, 0x1F169), (0x1F170, 0x1F189))
        return chars[n][2][0] in "LN" or any(first <= n <= last for first, last in blocks)

    table = {
        n: letters(n) for n in chars if n > 0x7F and n not in by_hand and counts_as_letter(n) and letters(n)
    }
    # Each letter that got none takes the letter of its other case.
    pairs = [(n, int(o, 16)) for n, r in chars.items() for o in (r[12], r[13], r[14]) if o]
    pairs += [(b, a) for a, b in pairs]
    for _ in range(2):  # twice, for final sigma: its capital gets a letter first
        for n, other in sorted(pairs):
            letter = table.get(n) or hand.get(n)
            if letter and other > 0x7F and other not in by_hand and counts_as_letter(other):
                table.setdefault(other, letter)
    # A letter with a mark built in folds as its letter does with a mark after it.
    for n, r in chars.items():
        if r[5] and not r[5].startswith("<") and n not in by_hand and counts_as_letter(n):
            base = [d for d in decomposed(n) if not is_mark(d)]
            if len(base) == 1 and (letter := table.get(base[0]) or hand.get(base[0])):
                table.setdefault(n, letter)
    # `fold` tries the small form next, so a capital is listed only if it differs.
    small = {n: int(r[13], 16) for n, r in chars.items() if r[13]}
    of_small = {n: table.get(s) or (by_name(n) if s in by_hand else lower(s)) for n, s in small.items()}
    table = {n: s for n, s in table.items() if of_small.get(n) != s}

    symbols = {n: next(g for g in m.groups() if g).lower() for n, r in chars.items() if (m := SYMBOLS.fullmatch(r[1]))}
    out = [
        "//! Characters that look like Latin letters or digits, beside those",
        "//! `fold.rs` lists itself.",
        "//!",
        "//! Written by `tools/look_alikes.py`, never by hand; it says where each",
        f"//! letter comes from. Derived from Unicode {VERSION}'s `UnicodeData.txt` and",
        "//! `confusables.txt`, © Unicode, Inc., under the Unicode License v3 (in full",
        "//! in `tools/UNICODE-LICENSE.txt`).",
        "",
        "/// Runs of characters that follow each other, each run with its first",
        "/// character and the ASCII letter or digit of each, in order.",
        "pub(crate) const RUNS: &[(char, &str)] = &[",
    ]
    out += runs({n: s for n, s in table.items() if len(s) == 1})
    out += ["];", "", "/// Characters that stand for several letters or digits.", "pub(crate) const SEVERAL: &[(char, &str)] = &["]
    out += [f"    ('\\u{{{n:04X}}}', \"{s}\")," for n, s in sorted(table.items()) if len(s) > 1]
    out += [
        "];",
        "",
        "/// Symbols that show a letter: in parentheses, outlined, and the pairs that",
        "/// make a flag. They aren't letters, so a word ends where they start. In runs, as",
        "/// [`RUNS`].",
        "pub(crate) const SYMBOLS: &[(char, &str)] = &[",
    ]
    out += runs(symbols)
    out += ["];", ""]
    (HERE / "look_alikes.rs").write_text("\n".join(out), encoding="utf-8")


def runs(table: dict[int, str]) -> list[str]:
    found: list[tuple[int, str]] = []
    for n, s in sorted(table.items()):
        if found and found[-1][0] + len(found[-1][1]) == n:
            found[-1] = (found[-1][0], found[-1][1] + s)
        else:
            found.append((n, s))
    cut = [(n + i, s[i : i + 26]) for n, s in found for i in range(0, len(s), 26)]
    return [f"    ('\\u{{{n:04X}}}', \"{s}\")," for n, s in cut]


if __name__ == "__main__":
    main()
