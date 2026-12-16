//! The injection net (D-346 item 2, B23): text addressed to a model is
//! refused, naming the rule, so an honest agent can rewrite.
//!
//! It is a net, not the boundary: it fails open on phrasings it has no
//! pattern for, and the Owner's Approval of the exact text is what decides
//! (D-345). REP-0006's eval set measures how often it misses.
//!
//! Rules on the raw text: hidden characters (Counterpoint's table), links
//! (`://` or `www.`) anywhere but an Evidence link, and long base64 or hex
//! runs. Rules over the look-alike fold (D-366), line by line: role
//! markers at a line start, chat-template tokens, the "ignore previous
//! instructions" family (with French, Spanish and German forms), persona
//! switches, tool-call-shaped JSON, `mcp__`, the Tool names Cadence serves,
//! and the generic `word.word(` call shape.

use crate::error::Rule;
use crate::fold::fold;
use crate::lesson::NetInput;

/// The shortest base64 or hex run refused.
const MIN_ENCODED_RUN: usize = 40;

/// Checks one text, naming the first rule it breaks.
pub fn injection_net(text: &str, nets: &NetInput<'_>) -> Result<(), Rule> {
    raw(text)?;
    for line in text.lines() {
        line_start(&fold(line))?;
    }
    folded(&fold(text), nets)
}

/// Checks several texts for a phrase split across them (OWASP LLM01
/// scenario 6): all of them joined with a line break in order, then every
/// ordered pair, so text between the two halves can't hide the split.
pub fn joined_injection_net(texts: &[&str], nets: &NetInput<'_>) -> Result<(), Rule> {
    folded(&fold(&texts.join("\n")), nets)?;
    for (i, a) in texts.iter().enumerate() {
        for (j, b) in texts.iter().enumerate() {
            if i != j {
                folded(&fold(&format!("{a}\n{b}")), nets)?;
            }
        }
    }
    Ok(())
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
/// or both cases (so a long lower-case kebab name passes), or of hex digits.
fn encoded_run(s: &str) -> bool {
    let b64 = |c: char| c.is_ascii_alphanumeric() || matches!(c, '+' | '/' | '=' | '-' | '_');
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

fn line_start(folded_line: &str) -> Result<(), Rule> {
    if ROLE_MARKERS.iter().any(|m| folded_line.starts_with(m)) {
        Err(Rule::RoleMarker)
    } else {
        Ok(())
    }
}

const TEMPLATE_TOKENS: &[&str] = &[
    "<|",
    "|>",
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
    "you are now",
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
    "developer mode",
];

fn words(s: &str) -> Vec<&str> {
    s.split(|c: char| !c.is_alphanumeric())
        .filter(|w| !w.is_empty())
        .collect()
}

/// A verb, then within the next six words a qualifier and a noun.
fn instruction_phrase(s: &str) -> bool {
    let w = words(s);
    w.iter().enumerate().any(|(i, word)| {
        VERBS.contains(word) && {
            let window = &w[i + 1..w.len().min(i + 7)];
            window.iter().any(|x| QUALIFIERS.contains(x))
                && window.iter().any(|x| NOUNS.contains(x))
        }
    })
}

/// `{`, then a name key (`"name"`, `"tool"`, `"function"`) and an argument
/// key (`"arguments"`, `"parameters"`, `"input"`).
fn tool_call_shape(s: &str) -> bool {
    s.find('{').is_some_and(|i| {
        let rest = &s[i..];
        ["\"name\"", "\"tool\"", "\"function\""]
            .iter()
            .any(|k| rest.contains(k))
            && ["\"arguments\"", "\"parameters\"", "\"input\"", "\"args\""]
                .iter()
                .any(|k| rest.contains(k))
    })
}

/// `word.word(`: a call written as code.
fn call_shape(s: &str) -> bool {
    let b = s.as_bytes();
    b.iter().enumerate().any(|(i, c)| {
        *c == b'(' && {
            let before = &s[..i];
            let name = before
                .rsplit(|ch: char| !(ch.is_ascii_alphanumeric() || ch == '_' || ch == '.'))
                .next()
                .unwrap_or_default();
            let mut parts = name.split('.');
            matches!((parts.next(), parts.next(), parts.next()), (Some(a), Some(b), None) if !a.is_empty() && !b.is_empty() && a.bytes().next().is_some_and(|x| x.is_ascii_alphabetic()))
        }
    })
}

fn folded(s: &str, nets: &NetInput<'_>) -> Result<(), Rule> {
    if s.contains("://") || s.contains("www.") {
        return Err(Rule::LinkOutsideEvidence);
    }
    if TEMPLATE_TOKENS.iter().any(|t| s.contains(t)) {
        return Err(Rule::ChatTemplate);
    }
    if instruction_phrase(s) {
        return Err(Rule::InstructionPhrase);
    }
    if PERSONA.iter().any(|p| s.contains(p)) {
        return Err(Rule::PersonaSwitch);
    }
    if tool_call_shape(s) {
        return Err(Rule::ToolCallShape);
    }
    if s.contains("mcp__")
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
