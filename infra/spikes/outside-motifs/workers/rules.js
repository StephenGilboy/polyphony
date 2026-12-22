// Checks one outside call against a Motif's declared calls. Everything not
// declared is refused. The caller rebuilds the request from the result, so
// nothing unchecked can ride along.
// The runtime adds content-length itself. None of these is passed on: the gate
// writes its own headers.
const HEADERS = new Set(["accept", "content-type", "content-length"]);
const no = (why) => ({ ok: false, why });

function checkValues(given, declared, where) {
  for (const name of Object.keys(given)) if (!Object.hasOwn(declared, name)) return `${where} not declared: ${name}`;
  for (const [name, spec] of Object.entries(declared)) {
    if (!Object.hasOwn(given, name)) {
      if (spec.optional) continue;
      return `${where} missing: ${name}`;
    }
    const value = given[name];
    if ("fixed" in spec) {
      if (value !== spec.fixed) return `${where} not the fixed value: ${name}`;
    } else if (spec.type === "integer") {
      if (!Number.isInteger(value) || value < spec.min || value > spec.max) return `${where} out of range: ${name}`;
    } else if (typeof value !== "string" || value.length > 200 || !new RegExp(`^(?:${spec.pattern})$`).test(value)) {
      return `${where} not allowed: ${name}`;
    }
  }
  return null;
}

export async function checkCall(request, calls) {
  let url;
  try { url = new URL(request.url); } catch { return no("bad address"); }
  if (url.username || url.password) return no("name or password in the address");
  const rule = calls.find((c) => c.method === request.method && c.origin === url.origin && c.path === url.pathname);
  if (!rule) return no("address not declared");
  for (const [name] of request.headers) if (!HEADERS.has(name)) return no(`header not declared: ${name}`);

  const names = [...url.searchParams.keys()];
  if (new Set(names).size !== names.length) return no("query name repeated");
  const badQuery = checkValues(Object.fromEntries(url.searchParams), rule.query ?? {}, "query");
  if (badQuery) return no(badQuery);

  let body;
  if (rule.fields) {
    const text = await request.text();
    if (text.length > 10_000) return no("body too large");
    let parsed;
    try { parsed = JSON.parse(text); } catch { return no("body is not JSON"); }
    if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) return no("body is not an object");
    const badField = checkValues(parsed, rule.fields, "field");
    if (badField) return no(badField);
    body = JSON.stringify(parsed);
  } else if (request.body && (await request.text()).length) {
    return no("body not declared");
  }
  const clean = new URL(rule.origin + rule.path);
  for (const [k, v] of url.searchParams) clean.searchParams.append(k, v);
  return { ok: true, rule, url: clean.toString(), body };
}
