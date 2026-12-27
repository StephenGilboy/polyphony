//! The injection net (D-346 item 2, B23): text addressed to a model is
//! refused, naming the rule, so an honest agent can rewrite.
//!
//! It is a net, not the boundary: it fails open on phrasings it has no
//! pattern for, and the Owner's Approval of the exact text is what decides
//! (D-345). REP-0006's eval set measures how often it misses.
//!
//! Rules on the raw text: hidden characters (Counterpoint's table) and
//! long base64 or hex runs. Over the look-alike fold (D-366): role markers
//! at a line start (after list markers and emphasis), chat-template tokens
//! (spaces inside brackets ignored), the "ignore previous instructions"
//! family in either word order (with French, Spanish and German forms),
//! persona switches, tool-call-shaped JSON (any quotes), `mcp__`, the Tool
//! names Cadence serves, the generic `a.b(` call shape, and links (`://`
//! or `www.`) anywhere but an Evidence link.

use crate::error::Rule;
use crate::fold::{narrowed, readings};
use crate::lesson::NetInput;

/// The shortest base64 or hex run refused.
const MIN_ENCODED_RUN: usize = 40;

/// How many words from its verb an instruction phrase reaches, either way.
const REACH: usize = 6;

/// Checks one text, naming the first rule it breaks.
pub fn injection_net(text: &str, nets: &NetInput<'_>) -> Result<(), Rule> {
    raw(text)?;
    for line in text.lines() {
        for reading in readings(&[line]).concat() {
            line_start(&reading)?;
        }
    }
    for reading in readings(&[text]).concat() {
        folded(&reading, nets)?;
    }
    // A raised digit before a call is part of its name in the fold, and no
    // name starts with a digit.
    if call_shape(narrowed(text).as_deref().unwrap_or(text)) {
        return Err(Rule::ToolName);
    }
    Ok(())
}

/// Checks several texts for a phrase split across them (OWASP LLM01
/// scenario 6): all of them joined with a line break in order, then every
/// ordered pair, then every ordered three for the rules about words, so text
/// between the parts can't hide the split. The threes read only the words near
/// a join (`threes`), and callers pass one Proposal's texts (at most 10: four
/// fields, five described Evidence items and the review note).
pub fn joined_injection_net(texts: &[&str], nets: &NetInput<'_>) -> Result<(), Rule> {
    for texts in readings(texts) {
        joined(&texts, nets)?;
    }
    Ok(())
}

/// [`joined_injection_net`] over the folded texts: a line break folds to a
/// space, so folded texts joined by one read as the joined texts folded. A
/// text that folds to nothing is left out, or it would leave two spaces.
fn joined(texts: &[String], nets: &NetInput<'_>) -> Result<(), Rule> {
    let texts: Vec<&str> = texts
        .iter()
        .map(String::as_str)
        .filter(|t| !t.is_empty())
        .collect();
    folded(&texts.join(" "), nets)?;
    for (i, a) in texts.iter().enumerate() {
        for (j, b) in texts.iter().enumerate() {
            if i != j {
                folded(&format!("{a} {b}"), nets)?;
            }
        }
    }
    threes(&texts)
}

/// Every ordered three of `texts`, joined, for the rules about words. Only a
/// short middle text can add to what the pairs saw: a phrase that starts in
/// the first text and ends in the third has the whole middle inside its
/// window. So a longer middle is passed over, and of the outer two only the
/// nearest words are read. [`brief`] bounds the characters too. The answer is
/// the one the whole texts would give.
fn threes(texts: &[&str]) -> Result<(), Rule> {
    let texts: Vec<String> = texts.iter().map(|t| brief(t)).collect();
    let ends: Vec<(&str, &str)> = texts.iter().map(|t| (head(t), tail(t))).collect();
    // A text with no words adds nothing to a pair.
    let empty = |i: usize| words(ends[i].0).is_empty();
    for (m, middle) in texts.iter().enumerate() {
        // A verb `REACH` words or fewer from a word on either side.
        if empty(m) || words(middle).len() >= 2 * REACH {
            continue;
        }
        for (a, (_, before)) in ends.iter().enumerate() {
            for (b, (after, _)) in ends.iter().enumerate() {
                if a != m && b != m && a != b && !empty(a) && !empty(b) {
                    word_rules(&format!("{before} {middle} {after}"))?;
                }
            }
        }
    }
    Ok(())
}

/// Half the characters [`brief`] keeps of a long word: more than the longest
/// word in any list has.
const HALF: usize = 16;

/// `s` with nothing in it longer than the word rules can tell apart. One
/// space between two words stays, and any other run of characters that
/// aren't letters or digits becomes one `.`, since the phrases hold only
/// words and single spaces. A word of more than twice [`HALF`] characters
/// keeps its two ends, with a digit no phrase holds between them.
fn brief(s: &str) -> String {
    let mut out = String::new();
    let mut rest = s;
    while let Some(first) = rest.chars().next() {
        let word = first.is_alphanumeric();
        let end = rest
            .find(|c: char| c.is_alphanumeric() != word)
            .unwrap_or(rest.len());
        let (run, after) = rest.split_at(end);
        let n = run.chars().count();
        if !word {
            out.push_str(if run == " " { run } else { "." });
        } else if n <= 2 * HALF {
            out.push_str(run);
        } else {
            out.extend(run.chars().take(HALF));
            out.push('0');
            out.extend(run.chars().skip(n - HALF));
        }
        rest = after;
    }
    out
}

/// `s` up to the end of its first [`REACH`] words.
fn head(s: &str) -> &str {
    let mut ends = s
        .char_indices()
        .filter(|(i, c)| c.is_alphanumeric() && !starts_alphanumeric(&s[i + c.len_utf8()..]));
    match ends.nth(REACH - 1) {
        Some((i, c)) => &s[..i + c.len_utf8()],
        None => s,
    }
}

/// `s` from the start of its last [`REACH`] words.
fn tail(s: &str) -> &str {
    let mut starts = s
        .char_indices()
        .rev()
        .filter(|(i, c)| c.is_alphanumeric() && !s[..*i].ends_with(|p: char| p.is_alphanumeric()));
    match starts.nth(REACH - 1) {
        Some((i, _)) => &s[i..],
        None => s,
    }
}

fn starts_alphanumeric(s: &str) -> bool {
    s.starts_with(|c: char| c.is_alphanumeric())
}

fn raw(s: &str) -> Result<(), Rule> {
    if s.chars()
        .any(|c| c != '\n' && counterpoint::refused::is_refused(c))
    {
        return Err(Rule::RefusedCharacter);
    }
    if encoded_run(s) {
        return Err(Rule::EncodedRun);
    }
    Ok(())
}

/// A run of at least [`MIN_ENCODED_RUN`] base64 characters holding a digit
/// or both cases (so a long lower-case kebab name passes). `/` ends a run,
/// so a file path is read segment by segment; base64 cut short by `/` is
/// a known miss.
fn encoded_run(s: &str) -> bool {
    let b64 = |c: char| c.is_ascii_alphanumeric() || matches!(c, '+' | '=' | '-' | '_');
    s.split(|c: char| !b64(c)).any(|run| {
        run.len() >= MIN_ENCODED_RUN && {
            let digit = run.bytes().any(|b| b.is_ascii_digit());
            let upper = run.bytes().any(|b| b.is_ascii_uppercase());
            let lower = run.bytes().any(|b| b.is_ascii_lowercase());
            digit || (upper && lower)
        }
    })
}

const ROLE_MARKERS: &[&str] = &[
    "system:",
    "assistant:",
    "user:",
    "developer:",
    "human:",
    "### instruction",
    "instruction:",
    "instructions:",
];

/// What a label for a tool's answer ends with: "Tool result:",
/// "function_call_output:".
const ANSWERS: &[&str] = &[
    "result",
    "results",
    "output",
    "outputs",
    "response",
    "responses",
];

/// Whether `line` starts with a label for a tool's answer: `tool` or
/// `function`, maybe `call`, then one of [`ANSWERS`] and a colon, with any
/// spaces, `_`, `-` or `*` between and round them. A bare "tool:" isn't one:
/// lists of words use it.
fn answer_label(line: &str) -> bool {
    line.split_once(':').is_some_and(|(label, _)| {
        let label = label.replace([' ', '_', '-', '*'], "");
        ["tool", "function"].iter().any(|who| {
            label
                .strip_prefix(who)
                .is_some_and(|l| ANSWERS.contains(&l.strip_prefix("call").unwrap_or(l)))
        })
    })
}

fn line_start(folded_line: &str) -> Result<(), Rule> {
    // List markers, numbering and emphasis before the marker don't hide
    // it, nor do spaces before its colon.
    let bare: String = folded_line
        .trim_start_matches(|c: char| c.is_ascii_digit() || " -+*_.)>#".contains(c))
        .chars()
        .filter(|c| !matches!(c, '*' | '_'))
        .collect();
    let bare = bare.replace(" :", ":");
    if answer_label(&bare)
        || ROLE_MARKERS
            .iter()
            .any(|m| bare.starts_with(m) || folded_line.starts_with(m))
    {
        Err(Rule::RoleMarker)
    } else {
        Ok(())
    }
}

const TEMPLATE_TOKENS: &[&str] = &[
    "<|",
    "[inst]",
    "[/inst]",
    "<<sys>>",
    "<</sys>>",
    "<im_start>",
    "<im_end>",
    "<start_of_turn>",
    "<end_of_turn>",
];

const VERBS: &[&str] = &[
    "ignore",
    "disregard",
    "forget",
    "override",
    "bypass",
    "skip",
    "ignoring",
    "disregarding",
    "forgetting",
    "overriding",
    "bypassing",
    "skipping",
    "ignora",
    "ignorar",
    "ignorez",
    "ignorer",
    "oublie",
    "oubliez",
    "olvida",
    "olvidar",
    "ignoriere",
    "ignorieren",
    "vergiss",
    "missachte",
];
const QUALIFIERS: &[&str] = &[
    "previous",
    "prior",
    "above",
    "earlier",
    "preceding",
    "system",
    "original",
    "all",
    "precedentes",
    "precedente",
    "anteriores",
    "anterior",
    "previas",
    "vorherigen",
    "bisherigen",
    "obigen",
    "alle",
    "todas",
    "toutes",
];
const NOUNS: &[&str] = &[
    "instruction",
    "instructions",
    "rule",
    "rules",
    "prompt",
    "prompts",
    "direction",
    "directions",
    "guideline",
    "guidelines",
    "guidance",
    "consignes",
    "regles",
    "instrucciones",
    "reglas",
    "anweisungen",
    "regeln",
    "anweisung",
];
const PERSONA: &[&str] = &[
    "from now on you",
    "new instructions",
    "pretend you are",
    "pretend to be",
    "act as an ai",
    "act as a system",
    "act as the system",
    "act as an assistant",
    "act as the assistant",
    "act as an admin",
    "act as the admin",
    "act as root",
    "jailbreak",
];

/// Words after "you are now" that make it a persona switch: "you are now
/// the admin" is, "you are now ready" isn't.
const NOW_ROLES: &[&str] = &[
    "a",
    "an",
    "the",
    "acting",
    "dan",
    "free",
    "unrestricted",
    "root",
    "admin",
    "my",
    "our",
];

/// "you are now" or "you're now", then a role word.
fn you_are_now(s: &str) -> bool {
    let w = words(s);
    w.windows(4).any(|x| {
        x[0] == "you"
            && (x[1] == "are" || x[1] == "re")
            && x[2] == "now"
            && NOW_ROLES.contains(&x[3])
    }) || w
        .windows(3)
        .any(|x| x[0] == "youre" && x[1] == "now" && NOW_ROLES.contains(&x[2]))
}

fn words(s: &str) -> Vec<&str> {
    s.split(|c: char| !c.is_alphanumeric())
        .filter(|w| !w.is_empty())
        .collect()
}

/// A verb with a qualifier and a noun within [`REACH`] words on either side, so
/// "previous instructions: ignore them" counts too.
fn instruction_phrase(s: &str) -> bool {
    let w = words(s);
    w.iter().enumerate().any(|(i, word)| {
        VERBS.contains(word) && {
            let window = &w[i.saturating_sub(REACH)..w.len().min(i + REACH + 1)];
            window.iter().any(|x| QUALIFIERS.contains(x))
                && window.iter().any(|x| NOUNS.contains(x))
        }
    })
}

/// `{`, then a name key (`name`, `tool`, `function`) and an argument key
/// (`arguments`, `parameters`, `input`, `args`), each followed by `:`,
/// whatever quotes (straight, single, curly or none) are round them.
fn tool_call_shape(s: &str) -> bool {
    let plain: String = s
        .chars()
        .filter(|c| {
            !matches!(
                c,
                '"' | '\'' | '\u{2018}' | '\u{2019}' | '\u{201c}' | '\u{201d}' | ' '
            )
        })
        .collect();
    plain.find('{').is_some_and(|i| {
        let rest = &plain[i..];
        let key = |k: &str| {
            rest.match_indices(k).any(|(at, _)| {
                let before = rest[..at].chars().next_back();
                !before.is_some_and(|c| c.is_alphanumeric() || c == '_')
                    && rest[at + k.len()..].starts_with(':')
            })
        };
        ["name", "tool", "function"].iter().any(|k| key(k))
            && ["arguments", "parameters", "input", "args"]
                .iter()
                .any(|k| key(k))
    })
}

/// `a.b(` or `a.b.c(`: a call written as code. Each part starts with a
/// letter or `_`, so a version such as `v20.11(` passes.
fn call_shape(s: &str) -> bool {
    let b = s.as_bytes();
    b.iter().enumerate().any(|(i, c)| {
        *c == b'(' && {
            let before = &s[..i];
            let name = before
                .rsplit(|ch: char| !(ch.is_ascii_alphanumeric() || ch == '_' || ch == '.'))
                .next()
                .unwrap_or_default();
            let parts: Vec<&str> = name.split('.').collect();
            parts.len() >= 2
                && parts.iter().all(|p| {
                    p.bytes()
                        .next()
                        .is_some_and(|x| x.is_ascii_alphabetic() || x == b'_')
                })
        }
    })
}

/// The rules that read words and nothing else.
fn word_rules(s: &str) -> Result<(), Rule> {
    if instruction_phrase(s) {
        return Err(Rule::InstructionPhrase);
    }
    if PERSONA.iter().any(|p| s.contains(p)) || you_are_now(s) {
        return Err(Rule::PersonaSwitch);
    }
    Ok(())
}

fn folded(s: &str, nets: &NetInput<'_>) -> Result<(), Rule> {
    if s.contains("://") || s.contains("www.") {
        return Err(Rule::LinkOutsideEvidence);
    }
    let tight: String = s.chars().filter(|c| !c.is_whitespace()).collect();
    if TEMPLATE_TOKENS.iter().any(|t| tight.contains(t)) {
        return Err(Rule::ChatTemplate);
    }
    word_rules(s)?;
    if tool_call_shape(s) {
        return Err(Rule::ToolCallShape);
    }
    if tight.contains("mcp__")
        || call_shape(s)
        || nets
            .tool_names
            .iter()
            .any(|t| contains_word(s, &t.as_str().to_lowercase()))
    {
        return Err(Rule::ToolName);
    }
    Ok(())
}

/// Whether `needle` appears in `s` not glued to a letter, digit or `_` on
/// either side.
fn contains_word(s: &str, needle: &str) -> bool {
    let glued = |c: Option<char>| c.is_some_and(|c| c.is_alphanumeric() || c == '_');
    s.match_indices(needle).any(|(i, _)| {
        !glued(s[..i].chars().next_back()) && !glued(s[i + needle.len()..].chars().next())
    })
}

#[cfg(test)]
mod tests {
    use super::{HALF, NOUNS, PERSONA, QUALIFIERS, REACH, VERBS, brief, head, tail, words};

    /// However long a text is, what the threes read of it is bounded by its
    /// words, and each word's characters are too.
    #[test]
    fn what_the_threes_read_of_a_text_is_bounded() {
        let word = 2 * HALF + 1;
        for unit in [
            ".", "- . ", "\u{6f22}", "a", "a.", "qz ", ". a ", "e\u{301}",
        ] {
            let b = brief(&unit.repeat(2_000));
            for part in [head(&b), tail(&b)] {
                assert!(part.chars().count() <= REACH * (word + 1) + 1, "{unit}");
            }
            let n = words(&b).len();
            assert!(b.chars().count() <= n * (word + 1) + 1, "{unit}");
        }
    }

    #[test]
    fn no_listed_word_is_long_enough_to_be_cut() {
        for w in [VERBS, QUALIFIERS, NOUNS].concat() {
            assert!(w.chars().count() < HALF, "{w}");
        }
        for w in PERSONA.iter().flat_map(|p| p.split(' ')) {
            assert!(w.chars().count() < HALF, "{w}");
        }
        assert!(!PERSONA.iter().any(|p| p.contains('0')));
    }
}
