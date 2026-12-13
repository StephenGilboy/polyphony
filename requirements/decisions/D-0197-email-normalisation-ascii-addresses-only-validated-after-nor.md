---
group: "2026-12-07 Access policy (CTR-0005)"
---

### D-197 Email normalisation: ASCII addresses only, validated after normalising, and the normalised form is the address [PROPOSED 2026-12-07; refines D-11; the ASCII-only limit is a product choice for Stephen]
- `normalise_email` trims ASCII whitespace from both ends and lower-cases ASCII letters only, then checks the result: at most 254 bytes; exactly one `@`; a local part of at most 64 bytes in RFC 5322 dot-atom form (no quoted strings, no leading, trailing or doubled dot); a domain of at least two dot-separated labels of letters, digits and inner hyphens, each at most 63 bytes, the last holding a letter (IDN domains in their `xn--` form are accepted). Plus tags and dots are kept (D-11). Anything else is refused, and the error carries a reason code only, never the input.
- **ASCII only in v1.** An address with any non-ASCII character is refused. No Unicode case folding and no Unicode normalisation form is applied, so a look-alike or invisible character can never turn into an ASCII letter of someone else's address.
- **The normalised form is the address.** Fermata sends Sign-in links to, stores and derives the Subject from the normalised form only, never from the text as typed, so the address that receives the link is always the one the Subject belongs to.
*Why:* account takeovers keep coming from normalising after validating, or from matching on a folded form while mailing the typed one (CWE-178 and CWE-180; recent advisories in a sign-in library's magic-link normaliser and in a password reset). Refusing non-ASCII is the simplest rule that cannot have that bug.
*Alternatives:* accept SMTPUTF8 addresses with NFKC then validation (more reach, but every mail hop must agree on the same form, and a person with such an address is rare among the people this site is for); lower-case with Unicode rules (the Kelvin sign and dotless i become ASCII letters).
*Cost:* a person whose address has non-ASCII characters can't sign in; they can still use the chat and send a Message through it.
