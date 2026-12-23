#!/usr/bin/env python3
"""The threat model's proofs (PLAT-0024): each trust boundary in
development/threat-model.md names, in development/threat-proofs.toml, the
tests and settings that prove its guards, and each proof must still be there.

backlog-lint.py loads this file by path and prints its findings with its own,
in the gate's backlog step, which always runs. So a renamed test fails the
gate even in a change that touches nothing else.

An entry sits under its boundary, has a `guard` in words, and one of:

  test = "<x>.test.ts or .test.mjs", name = the title as the file says it
  rust = "crates/**/<x>.rs", name = the #[test] function's name
  live = "development/live/**/<x>.mjs", id = the scenario's id
  config = "edge/workers/<w>/wrangler.jsonc", environment, setting =
      "key.key = true", "list[item]" or "list[name=ITEM]" (never a number:
      limits don't belong in the repo)
  config = "infra/{roots,modules}/**/<x>.tf", block = "outer > inner", line
  unproven = "FU-n", an open follow-up, while there is no proof

A line in an infra module proves nothing by itself, since a root may not use
the module: the boundary also names a root's `module` block and its source.

Pure functions over text; the caller passes in how to read a file. The code
readers (JavaScript, Rust, OpenTofu) know comments, strings and brackets, no
more. Nothing in a file is evaluated. So these stay with the reviewer: whether
the test fails when its guard is broken (a title can mislead), it.each([]), a
test inside `if (false)`, a Rust test under a #[cfg] that is off, a live
scenario no list exports, a module block with count = 0 or in another root.
"""

from __future__ import annotations

import json
import posixpath
import re
import tomllib
from collections.abc import Callable, Iterable
from dataclasses import dataclass, field

MODEL = "development/threat-model.md"
PROOFS = "development/threat-proofs.toml"
STILL_TO_COME = "still_to_come"
HOW_TO_CHANGE = (
    "if it was renamed or replaced, change the entry in the same PR; a fix(FU-n) PR that edits this file "
    "is the Owner's to merge, so label it needs-owner, not merge-ready"
)


class Problem(Exception):
    """Why an entry isn't a proof, in words for the finding."""


# ------------------------------------------------------------ JavaScript


@dataclass(frozen=True)
class Token:
    """kind: word, text (a string or a template with nothing in it), built
    (a template with ${}, its value the pieces between them), or mark."""

    kind: str
    value: str
    at: int  # its place in the text


WORD = re.compile(r"[A-Za-z_$][\w$]*")
NUMBER = re.compile(r"[0-9][\w.]*")
REGEX = re.compile(r"/(?![*/])(?:[^\\/\[\n]|\\.|\[(?:[^\]\\\n]|\\.)*\])+/[a-z]*")
# After one of these a slash starts a regular expression, not a division.
BEFORE_REGEX = frozenset("return typeof case in of do else void delete throw new await yield".split())
ESCAPE = re.compile(r"\\(?:u\{([0-9a-fA-F]+)\}|u([0-9a-fA-F]{4})|x([0-9a-fA-F]{2})|(\r\n|[\s\S]))")
SIMPLE_ESCAPES = {"n": "\n", "t": "\t", "r": "\r", "b": "\b", "f": "\f", "v": "\v", "0": "\0", "\n": "", "\r\n": ""}
HOLE = "\0"  # stands between a built template's pieces


def _unescaped(raw: str) -> str:
    def one(m: re.Match[str]) -> str:
        code = m.group(1) or m.group(2) or m.group(3)
        return chr(int(code, 16)) if code else SIMPLE_ESCAPES.get(m.group(4), m.group(4))

    return ESCAPE.sub(one, raw)


def _line(text: str, at: int) -> int:
    return text.count("\n", 0, at) + 1


def js_tokens(text: str) -> list[Token]:
    out: list[Token] = []
    end = _js_scan(text, 0, out, inner=False)
    assert end == len(text)
    return out


def _js_scan(text: str, i: int, out: list[Token], inner: bool) -> int:
    """Reads tokens from i to the end, or, inside a template's ${, to its }."""
    depth = 0
    while i < len(text):
        c = text[i]
        if c.isspace():
            i += 1
        elif text.startswith("//", i):
            end = text.find("\n", i)
            i = len(text) if end < 0 else end
        elif text.startswith("/*", i):
            end = text.find("*/", i + 2)
            if end < 0:
                raise Problem(f"line {_line(text, i)}: a comment that never ends")
            i = end + 2
        elif c in "\"'":
            m = re.compile(rf"{c}((?:[^\\\n{c}]|\\(?:\r\n|[\s\S]))*){c}").match(text, i)
            if not m:
                raise Problem(f"line {_line(text, i)}: a string that never ends")
            out.append(Token("text", _unescaped(m.group(1)), i))
            i = m.end()
        elif c == "`":
            i = _js_template(text, i, out)
        elif m := WORD.match(text, i):
            out.append(Token("word", m.group(), i))
            i = m.end()
        elif m := NUMBER.match(text, i):
            out.append(Token("mark", m.group(), i))
            i = m.end()
        elif c == "/" and _regex_may_start(out) and (m := REGEX.match(text, i)):
            out.append(Token("mark", "/regex/", i))
            i = m.end()
        else:
            if inner and c == "}" and depth == 0:
                return i + 1
            depth += {"{": 1, "}": -1}.get(c, 0)
            out.append(Token("mark", c, i))
            i += 1
    if inner:
        raise Problem("a template that never ends")
    return i


def _regex_may_start(before: list[Token]) -> bool:
    if not before:
        return True
    t = before[-1]
    if t.kind == "word":
        return t.value in BEFORE_REGEX
    return t.kind == "mark" and t.value not in (")", "]", "}", "/regex/") and not t.value[0].isdigit()


def _js_template(text: str, start: int, out: list[Token]) -> int:
    pieces = [""]
    holes: list[Token] = []
    i = start + 1
    while i < len(text):
        c = text[i]
        if c == "`":
            built = len(pieces) > 1
            out.append(Token("built" if built else "text", HOLE.join(_unescaped(p) for p in pieces), start))
            out.extend(holes)
            return i + 1
        if c == "\\":
            pieces[-1] += text[i : i + 2]
            i += 2
        elif text.startswith("${", i):
            holes.append(Token("mark", "${", i))
            i = _js_scan(text, i + 2, holes, inner=True)
            holes.append(Token("mark", "}", i - 1))
            pieces.append("")
        else:
            pieces[-1] += c
            i += 1
    raise Problem(f"line {_line(text, start)}: a template that never ends")


def _is(tokens: list[Token], i: int, *values: str) -> bool:
    return 0 <= i < len(tokens) and tokens[i].kind in ("mark", "word") and tokens[i].value in values


def _back_over(tokens: list[Token], i: int, opens: str, closes: str) -> int:
    """From a closing bracket at i, the index before the one that opens it."""
    depth = 0
    while i >= 0:
        if _is(tokens, i, closes) and not (closes == ">" and _is(tokens, i - 1, "=")):
            depth += 1
        elif _is(tokens, i, opens):
            depth -= 1
            if depth == 0:
                return i - 1
        i -= 1
    return -1


def _names_a_test(tokens: list[Token], i: int) -> bool:
    """Is the text at i the first argument of it(), test(), or their .each?"""
    if not _is(tokens, i - 1, "("):
        return False
    j = i - 2
    if _is(tokens, j, ")"):
        j = _back_over(tokens, j, "(", ")")
        if _is(tokens, j, ">"):
            j = _back_over(tokens, j, "<", ">")
    while _is(tokens, j - 1, ".") and tokens[j].kind == "word":
        j -= 2
    return j >= 0 and tokens[j].kind == "word" and tokens[j].value in ("it", "test") and not _is(tokens, j - 1, ".")


# What makes a runner pass over a test, run only some, or pass when it fails.
NOT_RUN = ("skip", "skipIf", "runIf", "todo", "only", "fails")


def not_run_forms(tokens: list[Token]) -> int | None:
    """The place of the first word that skips, focuses or defers a test: it.skip and its
    kin, node:test's and Vitest's options ({ skip: true }), t.skip() inside a
    test, or skip taken out of the test's context or the runner."""
    brackets: list[str] = []
    for i, t in enumerate(tokens):
        if t.kind == "mark" and t.value in ("{", "${", "(", "["):
            brackets.append(t.value)
        elif t.kind == "mark" and t.value in ("}", ")", "]") and brackets:
            brackets.pop()
        elif t.kind in ("word", "text") and t.value in NOT_RUN:
            member = t.kind == "word" and _is(tokens, i - 1, ".")
            looked_up = t.kind == "text" and _is(tokens, i - 1, "[") and _is(tokens, i + 1, "]") and i >= 2 and tokens[i - 2].kind == "word"
            key = bool(brackets) and brackets[-1] == "{" and _is(tokens, i - 1, "{", ",") and _is(tokens, i + 1, ":", ",", "}")
            if member or looked_up or key:
                return t.at
    return None


def no_body(tokens: list[Token]) -> int | None:
    """The place of the first test with a title and nothing to run: it("x")
    is a todo to Vitest, whatever options or time limit come after the title."""
    for i, t in enumerate(tokens):
        if t.kind not in ("text", "built") or not _names_a_test(tokens, i):
            continue
        depth, body = 1, False
        for j in range(i, len(tokens)):
            if _is(tokens, j, "(", "[", "{", "${"):
                depth += 1
            elif _is(tokens, j, ")", "]", "}"):
                depth -= 1
                if depth == 0:
                    break
            elif depth == 1 and _is(tokens, j, ",") and j + 1 < len(tokens):
                after = tokens[j + 1]
                body = body or not (_is(tokens, j + 1, "{", ")", "undefined", "null") or after.value[:1].isdigit())
        each = _is(tokens, j + 1, "(")  # it.each("...")("title", ...): the call after it has the title
        if not body and not each:
            return t.at
    return None


def check_test(text: str, title: str) -> None:
    tokens = js_tokens(text)
    at = not_run_forms(tokens)
    if at is None:
        at = no_body(tokens)
    if at is not None:
        raise Problem(f"line {_line(text, at)} skips, focuses or defers a test, so nothing in the file is a proof")
    _once(sum(t.kind == "text" and t.value == title and _names_a_test(tokens, i) for i, t in enumerate(tokens)), "test", title)


def _once(n: int, what: str, name: str) -> None:
    if n != 1:
        raise Problem(f"{'no' if n == 0 else n} {what}{'' if n == 0 else 's'} named {name!r}; {HOW_TO_CHANGE}")


def _builders(tokens: list[Token]) -> list[tuple[str, str]]:
    """(function, prefix) for each function that makes its first argument
    into an id: `scenario`, `cadence.` for (name, ...) => ({ id: `cadence.${name}` })."""
    out = []
    function: tuple[str, str] | None = None  # the last one opened: its name, its first argument's
    for i, t in enumerate(tokens):
        if t.kind != "word":
            continue
        after = i + 2 if _is(tokens, i + 1, "=") else i + 1
        after += _is(tokens, after, "async")
        declares = _is(tokens, i - 1, "function") if after == i + 1 else _is(tokens, i - 1, "const")
        if declares and _is(tokens, after, "(") and after + 1 < len(tokens) and tokens[after + 1].kind == "word":
            function = (t.value, tokens[after + 1].value)
        if t.value != "id" or not _is(tokens, i + 1, ":") or function is None or i + 5 >= len(tokens):
            continue
        made, hole = tokens[i + 2], tokens[i + 4]
        if made.kind == "built" and made.value.count(HOLE) == 1 and made.value.endswith(HOLE) and _is(tokens, i + 5, "}"):
            if hole.kind == "word" and hole.value == function[1]:
                out.append((function[0], made.value[: -len(HOLE)]))
    return out


def check_live(text: str, scenario: str) -> None:
    tokens = js_tokens(text)
    whole = sum(t.kind == "text" and t.value == scenario and _is(tokens, i - 1, ":") and _is(tokens, i - 2, "id") for i, t in enumerate(tokens))
    built = 0
    for function, prefix in _builders(tokens):
        if scenario.startswith(prefix):
            rest = scenario[len(prefix):]
            built += sum(
                t.kind == "text" and t.value == rest and _is(tokens, i - 1, "(") and _is(tokens, i - 2, function)
                for i, t in enumerate(tokens)
            )
    _once(whole + built, "scenario", scenario)


# ------------------------------------------------------------------ Rust

RUST_SKIPPED = re.compile(
    r"""(?P<line>//[^\n]*)|(?P<block>/\*)|(?P<raw>\b[bc]?r(?P<h>\#*)"[\s\S]*?"(?P=h))"""
    r"""|(?P<str>\b[bc]?"(?:[^"\\]|\\[\s\S])*"|"(?:[^"\\]|\\[\s\S])*")|(?P<char>'(?:[^'\\\n]|\\[^\n][^'\n]*)')"""
)


def rust_code(text: str) -> str:
    """The text without its comments, strings and character literals."""
    out, i = [], 0
    while m := RUST_SKIPPED.search(text, i):
        out.append(text[i : m.start()])
        end = m.end()
        if m.group("block"):
            depth = 1
            while depth:
                n = re.compile(r"/\*|\*/").search(text, end)
                if not n:
                    raise Problem(f"line {_line(text, m.start())}: a comment that never ends")
                depth += 1 if n.group() == "/*" else -1
                end = n.end()
        out.append(" ")
        i = end
    return "".join([*out, text[i:]])


ATTRIBUTE = r"\#!?\[(?:[^\[\]]|\[[^\[\]]*\])*\]"


def check_rust(text: str, name: str) -> None:
    code = rust_code(text)
    if any(re.search(r"\bignore\b", a) for a in re.findall(ATTRIBUTE, code)):
        raise Problem("the file has an ignored test, so nothing in it is a proof")
    tests = re.findall(rf"((?:{ATTRIBUTE}\s*)+)(?:pub\s+)?(?:async\s+)?fn\s+(\w+)", code)
    _once(sum(fn == name and re.search(r"\#\[\s*(?:\w+::)*test\s*[\](]", a) is not None for a, fn in tests), "test", name)


# -------------------------------------------------------- Wrangler config

JSON_PART = re.compile(r'"(?:[^"\\]|\\.)*"|//[^\n]*|/\*[\s\S]*?\*/|,(?=(?:\s|//[^\n]*|/\*[\s\S]*?\*/)*[}\]])')
STEP = re.compile(r"([A-Za-z_][\w-]*)(?:\[(?:([A-Za-z_]\w*)=)?([^\[\]=]+)\])?")
ENVIRONMENTS = ("local", "staging", "production")


def _no_twice(pairs: list[tuple[str, object]]) -> dict[str, object]:
    seen: dict[str, object] = {}
    for k, v in pairs:
        if k in seen:
            raise Problem(f"the key {k!r} is there twice")
        seen[k] = v
    return seen


def check_setting(text: str, environment: str, setting: str) -> None:
    if environment not in ENVIRONMENTS:
        raise Problem(f"environment {environment!r} isn't one of {', '.join(ENVIRONMENTS)}")
    path, equals, raw = setting.partition(" = ")
    steps, at = [], 0
    while m := STEP.match(path, at):
        steps.append(m.groups())
        at = m.end()
        if at == len(path):
            break
        if path[at] != ".":
            break
        at += 1
    if not steps or at != len(path) or not (equals or steps[-1][2]):
        raise Problem(f"the setting {setting!r} isn't `key.key = true`, `list[item]` or `list[name=ITEM]`")
    try:
        wanted = json.loads(raw) if equals else None
    except ValueError:
        wanted = 0
    if equals and not isinstance(wanted, (str, bool)):
        raise Problem(f"the setting {setting!r} needs a true, a false or a quoted text, never a number (D-06)")

    try:
        # A comma before a closing bracket and every comment go; strings stay.
        config = json.loads(JSON_PART.sub(lambda m: m.group() if m.group()[0] == '"' else " ", text), object_pairs_hook=_no_twice)
    except ValueError as e:
        raise Problem(f"not JSON with comments: {e}") from None
    here: object = config
    if environment != "local":
        here = config.get("env", {}).get(environment) if isinstance(config, dict) and isinstance(config.get("env", {}), dict) else None
    for key, field_name, item in steps:
        here = here.get(key) if isinstance(here, dict) else None
        if item is not None:
            items = here if isinstance(here, list) else []
            hits = [x for x in items if (x.get(field_name) if field_name and isinstance(x, dict) else None if field_name else x) == item]
            here = hits[0] if len(hits) == 1 else None
    if here is None or (equals and (type(here) is not type(wanted) or here != wanted)):
        raise Problem(f"{environment} doesn't have {setting!r}; {HOW_TO_CHANGE}")


# -------------------------------------------------------------- OpenTofu


@dataclass
class Block:
    header: str
    own: str = ""  # its text without its inner blocks'
    inner: list[Block] = field(default_factory=list)


HEREDOC = re.compile(r"<<-?(\w+)[^\n]*\n[\s\S]*?^[ \t]*\1[ \t]*$", re.M)


def _tf_string(text: str, i: int) -> int:
    """The index after the string that starts at i, ${ ... "..." } included."""
    j, depth = i + 1, 0
    while j < len(text):
        c = text[j]
        if depth == 0 and c == "\\":
            j += 2
        elif text.startswith("${", j) or text.startswith("%{", j):
            depth += 1
            j += 2
        elif c == '"':
            if depth == 0:
                return j + 1
            j = _tf_string(text, j)
        else:
            depth += {"{": 1, "}": -1}.get(c, 0) if depth else 0
            j += 1
    raise Problem(f"line {_line(text, i)}: a string that never ends")


def tf_blocks(text: str) -> Block:
    top = Block("")
    open_blocks = [top]
    i = 0
    while i < len(text):
        c = text[i]
        now = open_blocks[-1]
        if c == "#" or text.startswith("//", i):
            end = text.find("\n", i)
            i = len(text) if end < 0 else end
        elif text.startswith("/*", i):
            end = text.find("*/", i)
            if end < 0:
                raise Problem("a comment that never ends")
            i = end + 2
        elif c == '"':
            end = _tf_string(text, i)
            now.own += text[i:end]
            i = end
        elif c == "<" and (m := HEREDOC.match(text, i)):
            now.own += "<<"
            i = m.end()
        elif c == "{":
            start = now.own.rfind("\n") + 1
            block = Block(_squeezed(now.own[start:]))
            now.own = now.own[:start]
            now.inner.append(block)
            open_blocks.append(block)
            i += 1
        elif c == "}":
            if len(open_blocks) == 1:
                raise Problem("a } that closes nothing")
            open_blocks.pop()
            i += 1
        else:
            now.own += c
            i += 1
    if len(open_blocks) > 1:
        raise Problem("a { that is never closed")
    return top


def _squeezed(line: str) -> str:
    return " ".join(line.split())


def check_tf(text: str, block: str, line: str) -> None:
    here = tf_blocks(text)
    for header in block.split(" > "):
        hits = [b for b in here.inner if b.header == _squeezed(header)]
        if len(hits) != 1:
            raise Problem(f"{'no' if not hits else len(hits)} block{'s' if len(hits) > 1 else ''} {header!r}; {HOW_TO_CHANGE}")
        here = hits[0]
    n = [_squeezed(x) for x in here.own.split("\n")].count(_squeezed(line))
    if n != 1 or not line.strip():
        raise Problem(f"{line!r} is in the block {block!r} {n} times, not once; {HOW_TO_CHANGE}")


# --------------------------------------------------------------- entries

KINDS = ("test", "rust", "live", "config", "unproven")
WRANGLER = re.compile(r"edge/workers/[\w-]+/wrangler\.jsonc")
TOFU = re.compile(r"infra/(roots|modules)/([\w-]+)/[\w-]+\.tf")
FILES = {
    "test": (re.compile(r".+\.test\.(ts|mjs)"), "a .test.ts or .test.mjs file"),
    "rust": (re.compile(r"crates/.+\.rs"), "a .rs file in crates/"),
    "live": (re.compile(r"development/live/.+\.mjs"), "an .mjs file in development/live/"),
    "config": (re.compile(f"{WRANGLER.pattern}|{TOFU.pattern}"), "a Worker's wrangler.jsonc or a .tf file of an infra root or module"),
}
# Folders whose tests the gate doesn't run as this repo's own.
NOT_OURS = ("fixtures", "spikes", "node_modules")


def _fields(kind: str, path: str) -> tuple[str, ...]:
    if kind == "config":
        return ("environment", "setting") if WRANGLER.fullmatch(path) else ("block", "line")
    return {"test": ("name",), "rust": ("name",), "live": ("id",), "unproven": ()}[kind]


def path_problem(kind: str, path: str) -> str | None:
    """Why the lint won't open this file, judged by its path alone."""
    if not path or path.startswith("/") or "\\" in path or posixpath.normpath(path) != path or path.split("/")[0] == "..":
        return "not a plain path from the repo's root"
    allowed, words = FILES[kind]
    if not allowed.fullmatch(path) or any(part in NOT_OURS for part in path.split("/")):
        return f"this file can't be a proof of kind {kind}; it needs {words}"
    return None


def _check_proof(kind: str, path: str, entry: dict[str, str], read: Callable[[str], str]) -> None:
    text = read(path)
    if kind == "test":
        check_test(text, entry["name"])
    elif kind == "rust":
        check_rust(text, entry["name"])
    elif kind == "live":
        check_live(text, entry["id"])
    elif WRANGLER.fullmatch(path):
        check_setting(text, entry["environment"], entry["setting"])
    else:
        check_tf(text, entry["block"], entry["line"])


def _check_unproven(followup: str, statuses: dict[str, str]) -> None:
    if followup not in statuses:
        raise Problem("there is no follow-up with that number; write it as FU-n")
    status = statuses[followup]
    if status.startswith("waived"):
        raise Problem("the follow-up is waived; take the entry out and put the gap under the threat model's Accepted risks")
    if not status.startswith("open"):
        raise Problem(f"the follow-up's status is {status!r}, not open; add its proof here in place of unproven")


def _uses_module(entries: Iterable[object], module: str) -> bool:
    return any(
        isinstance(e, dict)
        and str(e.get("config", "")).startswith("infra/roots/")
        and str(e.get("block", "")).startswith('module "')
        and _squeezed(str(e.get("line", ""))) == f'source = "../../modules/{module}"'
        for e in entries
    )


def _check_entry(entry: object, siblings: list[object], read: Callable[[str], str], statuses: dict[str, str]) -> str | None:
    """What is wrong with one entry, or None."""
    if not isinstance(entry, dict) or not isinstance(entry.get("guard"), str) or not entry["guard"].strip():
        return "an entry with no guard in words"
    where = entry["guard"]
    kinds = [k for k in KINDS if k in entry]
    if len(kinds) != 1:
        return f"{where}: needs one of test, rust, live, config or unproven"
    kind = kinds[0]
    path = entry[kind]
    if not isinstance(path, str):
        return f"{where}: {kind} must be a text"
    if kind != "unproven" and (problem := path_problem(kind, path)):
        return f"{where}: {path}: {problem}"
    needs = _fields(kind, path)
    for k in needs:
        if not isinstance(entry.get(k), str) or not entry[k]:
            return f"{where}: {path}: needs {k}"
    extra = sorted(set(entry) - {"guard", kind, *needs})
    if extra:
        return f"{where}: {path}: unknown field {extra[0]}"
    try:
        if kind == "unproven":
            _check_unproven(path, statuses)
        else:
            _check_proof(kind, path, entry, read)
            m = TOFU.fullmatch(path) if kind == "config" else None
            if m and m.group(1) == "modules" and not _uses_module(siblings, m.group(2)):
                return (
                    f"{where}: {path}: a line in a module doesn't show the module is used; add an entry for a root's "
                    f"module block, with the line source = \"../../modules/{m.group(2)}\""
                )
    except Problem as e:
        return f"{where}: {path}: {e}"
    return None


BOUNDARY_ROW = re.compile(r"^\| *(B[0-9]+) *\|", re.M)


def boundaries(model: str) -> list[str]:
    section = re.search(r"^## Trust boundaries$([\s\S]*?)(?=^## |\Z)", model, re.M)
    return BOUNDARY_ROW.findall(section.group(1)) if section else []


def odd_rows(model: str) -> list[str]:
    """The table rows, after the heading and the line under it, whose first
    cell isn't a plain B<n>: their boundary would need no entry."""
    section = re.search(r"^## Trust boundaries$([\s\S]*?)(?=^## |\Z)", model, re.M)
    rows = re.findall(r"^[ \t]*(\|[^|\n]*\|)", section.group(1), re.M) if section else []
    return [row for row in rows[2:] if not BOUNDARY_ROW.match(row)]


def check(model: str, proofs: str, statuses: dict[str, str], read: Callable[[str], str]) -> list[str]:
    """Everything wrong with the proofs, one line each. statuses: each
    follow-up's, by FU-n. read gives a file's text or raises Problem."""
    known = boundaries(model)
    if not known:
        return [f"{MODEL} has no boundary under ## Trust boundaries"]
    out = [f"{MODEL}: write a boundary's row as '| B<n> |', not {row!r}" for row in odd_rows(model)]
    out += [f"{b} is in {MODEL}'s table twice" for b in sorted({b for b in known if known.count(b) > 1})]
    try:
        data = tomllib.loads(proofs)
    except tomllib.TOMLDecodeError as e:
        return [*out, f"not TOML: {e}"]
    to_come = data.pop(STILL_TO_COME, [])
    if not isinstance(to_come, list) or not all(isinstance(b, str) for b in to_come):
        return [*out, f"{STILL_TO_COME} must be a list of boundaries"]
    out += [f"{b} isn't a boundary in {MODEL}" for b in sorted({*data, *to_come} - set(known))]
    out += [f"{b} has entries, so take it out of {STILL_TO_COME}" for b in to_come if b in data]
    out += [f"{b} has no entry; name what proves its guards" for b in dict.fromkeys(known) if b not in data and b not in to_come]
    for boundary, entries in data.items():
        if not isinstance(entries, list) or not entries:
            out.append(f"{boundary}: write each entry under [[{boundary}]]")
            continue
        out += [f"{boundary}: {problem}" for e in entries if (problem := _check_entry(e, entries, read, statuses))]
    return out
