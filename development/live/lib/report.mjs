// The live checks' report (OPS-0003): the only way the suite writes anything.
// One line per scenario on stdout (`live-check: ok|FAIL <id>: <title> -
// <detail>`), a `::error title=<id>::` annotation per failure, a
// `::warning` one per pass whose detail says WARNING:, and a Markdown
// table appended to the step summary. Every write goes through the redactor:
// the secrets it was given (CI's Access pair, the TOTP secret, the workers.dev
// subdomain) by value, and anything shaped like an email, a JWT or an Access
// secret (long hex, cfast_). Scenario details carry none of these to begin
// with; this is the second line.

const PATTERNS = [
  /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+/g, // an email
  /eyJ[A-Za-z0-9_-]*\.[A-Za-z0-9_-]+(?:\.[A-Za-z0-9_-]*)?/g, // a JWT or JWS
  /cfast_[A-Za-z0-9_-]*/g, // an Access service token secret (2026 form)
  /\b[0-9a-fA-F]{32,}\b/g, // an Access secret or client id (hex), or any long hex key
];
const REDACTED = "[redacted]";

export const MIN_SECRET_CHARS = 4;

/**
 * A function that removes the given secret values and the patterns above
 * from text. Its `add(value)` registers another value later (INFRA-0007: a
 * captured Sign-in link): every output built on this redactor redacts it
 * from then on. A value too short to redact safely is refused, never kept.
 */
export function redactor(secrets = []) {
  let values = [];
  const keep = (v) => {
    values = [...new Set([...values, v])].sort((a, b) => b.length - a.length);
  };
  for (const v of secrets) if (typeof v === "string" && v.length >= MIN_SECRET_CHARS) keep(v);
  const redact = (text) => {
    let t = String(text);
    for (const v of values) t = t.split(v).join(REDACTED);
    for (const re of PATTERNS) t = t.replace(re, REDACTED);
    return t;
  };
  redact.add = (v) => {
    if (typeof v !== "string" || v.length < MIN_SECRET_CHARS) throw new Error(`a secret to redact must be a string of at least ${MIN_SECRET_CHARS} characters`);
    keep(v);
  };
  return redact;
}

// GitHub's workflow-command escaping, so a message stays one command.
const escData = (s) => s.replace(/%/g, "%25").replace(/\r/g, "%0D").replace(/\n/g, "%0A");
const escProp = (s) => escData(s).replace(/:/g, "%3A").replace(/,/g, "%2C");
const oneLine = (s) => String(s).replace(/[\r\n]+/g, " ");
const cell = (s) => oneLine(s).replace(/\|/g, "\\|");

/**
 * createOutput({ secrets, io }): io is { stdout(line), stderr(line),
 * appendSummary(markdown) }; appendSummary may be absent (no step summary).
 */
export function createOutput({ secrets = [], io }) {
  const redact = redactor(secrets);
  const line = (s) => io.stdout(redact(s));
  const error = (s) => io.stderr(redact(s));
  const summary = (md) => {
    if (io.appendSummary) io.appendSummary(redact(md));
  };
  return {
    line,
    error,
    summary,
    redact,
    /** Redacts `value` on every output from now on (stdout, stderr, ::error lines, the summary). */
    addSecret: redact.add,
    selected(env, selector, scenarios) {
      line(`live-check: ${env} --select ${selector}: ${scenarios.length} selected: ${scenarios.map((s) => s.id).join(", ")}`);
    },
    results(env, selector, results) {
      for (const r of results) {
        line(`live-check: ${r.ok ? "ok" : "FAIL"} ${r.id}: ${oneLine(r.title)} - ${oneLine(r.detail)}`);
        if (!r.ok) io.stdout(`::error title=${escProp(r.id)}::${escData(redact(`${r.title} - ${r.detail}`))}`);
        // A pass that didn't prove everything (no chat session, a capped model) says WARNING; show it on the run too.
        else if (/\bWARNING:/.test(r.detail)) io.stdout(`::warning title=${escProp(r.id)}::${escData(redact(r.detail))}`);
      }
      const failed = results.filter((r) => !r.ok);
      // Redact before escaping: escaping `|` first would split a secret that contains it.
      const rows = results.map((r) => `| ${r.ok ? "ok" : "FAIL"} | \`${r.id}\` | ${cell(redact(r.title))} | ${cell(redact(r.detail))} |`);
      summary(`### Live checks: ${env} (\`${selector}\`)\n\n${failed.length ? `**${failed.length} of ${results.length} failed.**` : `All ${results.length} passed.`}\n\n| Result | Scenario | Title | Detail |\n| --- | --- | --- | --- |\n${rows.join("\n")}\n\n`);
      line(failed.length ? `live-check: ${env}: FAILED (${failed.length} of ${results.length}): ${failed.map((r) => r.id).join(", ")}` : `live-check: ${env}: passed (${results.length} scenarios)`);
    },
  };
}
