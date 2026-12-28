#!/usr/bin/env node
// The resolving domain-import check (MOT-0001, FU-006): a Worker's
// src/domain may import, at runtime and as types, only files in that same
// src/domain and the src/ of @polyphony/counterpoint, @polyphony/fugue, @polyphony/antiphon
// (ANT-0002), @polyphony/repertoire (REP-0002) and
// @polyphony/tonic (TON-0002; pure TypeScript, no WASM), and the src/domain
// of @polyphony/motif (KIT-0002; the rest of it is shell), as they really
// resolve. edge-lint runs it for every edge/workers/* with a wrangler.jsonc,
// after edge-wasm (the bundle needs the WASM builds).
//
//   node development/scripts/edge/domain-imports.mjs <edge dir> <worker dir>...
//
// For each Worker:
//   - package.json: @polyphony/counterpoint, @polyphony/fugue, @polyphony/antiphon, @polyphony/repertoire,
//     @polyphony/tonic and @polyphony/motif are `workspace:*`; no `link:` or
//     `file:` dependency and no `imports` map (package-name redirects);
//   - tsconfig.json and every file it extends: no `paths`, `baseUrl` or
//     `rootDirs`;
//   - runtime: the production bundle's metafile (wrangler's own bundler, so
//     aliases, conditions and re-exports resolve as they will deploy): every
//     import from a domain file resolves inside the allowed roots, and none
//     is external (`cloudflare:*`, `node:*`);
//   - types: TypeScript's own resolution (`tsc --explainFiles`), which sees
//     type-only imports the bundle erases: every file a domain file imports
//     or references is inside the allowed roots;
//   - a Motif's Worker (its folder starts with motif-): no file in its src/
//     names Counterpoint's verifyClaims or authorizeCall. Only
//     @polyphony/motif checks a call, so that a fix to the check is made once
//     (KIT-0002). The names alone are refused, in a comment too: a rule that
//     read only imports would miss `import * as` and a re-export.
// Exit 0 when every Worker passes; 1 with every finding printed otherwise.
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join, relative, resolve, sep } from "node:path";
import { dryRunBundle } from "./bundle.mjs";

const [edgeArg, ...workerArgs] = process.argv.slice(2);
if (!edgeArg || workerArgs.length === 0) {
  console.error("usage: domain-imports.mjs <edge dir> <worker dir>...");
  process.exit(2);
}
const edgeDir = realpathSync(edgeArg);
// The packages domain code may import, by name: their src/ is an allowed root, or the part of it `src` names.
const packages = [
  { name: "@polyphony/counterpoint", label: "Counterpoint", dir: "counterpoint", wasm: "counterpoint_wasm_bg.wasm" },
  { name: "@polyphony/fugue", label: "Fugue", dir: "fugue", wasm: "fugue_wasm_bg.wasm" },
  { name: "@polyphony/antiphon", label: "Antiphon", dir: "antiphon", wasm: "antiphon_wasm_bg.wasm" },
  { name: "@polyphony/repertoire", label: "Repertoire", dir: "repertoire", wasm: "repertoire_wasm_bg.wasm" },
  // Tonic's domain is plain TypeScript: no WASM build to require.
  { name: "@polyphony/tonic", label: "Tonic", dir: "tonic", wasm: null },
  // Only the pure half: @polyphony/motif itself is the shell every Motif shares.
  { name: "@polyphony/motif", label: "Motif", dir: "motif", src: "src/domain", wasm: null },
];
const packageSrcs = packages.map((p) => join(edgeDir, "packages", p.dir, p.src ?? "src"));
for (const p of packages) {
  if (p.wasm !== null && !existsSync(join(edgeDir, "packages", p.dir, "wasm", p.wasm))) {
    console.error(`${p.label}'s WASM build is missing (edge/packages/${p.dir}/wasm): run the edge-wasm step first (check.sh --only edge-wasm)`);
    process.exit(1);
  }
}
const allowedNames = "src/domain, @polyphony/counterpoint, @polyphony/fugue, @polyphony/antiphon, @polyphony/repertoire, @polyphony/tonic and @polyphony/motif/domain";

function inside(file, root) {
  return file === root || file.startsWith(root + sep);
}

function allowed(file, domain) {
  return inside(file, domain) || packageSrcs.some((root) => inside(file, root));
}

function real(p) {
  try {
    return realpathSync(p);
  } catch {
    return undefined;
  }
}

function readJson(file, findings, what) {
  try {
    return JSON.parse(readFileSync(file, "utf8"));
  } catch {
    findings.push(`${what}: not readable as plain JSON (the check reads it as JSON; comments are not allowed here)`);
    return undefined;
  }
}

function checkPackage(workerDir, findings) {
  const pkg = readJson(join(workerDir, "package.json"), findings, "package.json");
  if (!pkg) return;
  if (pkg.imports !== undefined) findings.push("package.json: an `imports` map is not allowed (it redirects module names)");
  const specs = new Map();
  for (const field of ["dependencies", "devDependencies", "optionalDependencies", "peerDependencies"]) {
    for (const [name, spec] of Object.entries(pkg[field] ?? {})) {
      if (packages.some((p) => p.name === name)) specs.set(name, spec);
      if (typeof spec !== "string" || /^(link|file):/.test(spec) || /^[./~]/.test(spec)) {
        findings.push(`package.json: ${name} is ${JSON.stringify(spec)}; link:, file: and path dependencies are not allowed`);
      }
    }
  }
  for (const [name, spec] of specs) {
    if (spec !== "workspace:*") findings.push(`package.json: ${name} must be "workspace:*", not ${JSON.stringify(spec)}`);
  }
}

function checkTsconfig(workerDir, findings) {
  let file = join(workerDir, "tsconfig.json");
  const seen = new Set();
  while (file && !seen.has(file)) {
    seen.add(file);
    const cfg = readJson(file, findings, file.startsWith(workerDir) ? file.slice(workerDir.length + 1) : file);
    if (!cfg) return;
    for (const key of ["paths", "baseUrl", "rootDirs"]) {
      if (cfg.compilerOptions?.[key] !== undefined) findings.push(`${file}: compilerOptions.${key} is not allowed (it redirects module names)`);
    }
    if (cfg.extends === undefined) break;
    if (typeof cfg.extends !== "string" || !cfg.extends.startsWith(".")) {
      findings.push(`${file}: extends must be one relative path`);
      break;
    }
    file = resolve(dirname(file), cfg.extends);
  }
}

function checkRuntime(workerDir, domain, findings) {
  const scratch = mkdtempSync(join(tmpdir(), "domain-imports-"));
  try {
    let meta;
    try {
      ({ meta } = dryRunBundle(edgeDir, workerDir, scratch, "production"));
    } catch (e) {
      const why = String(e.stderr ?? e).split("\n").filter((l) => l.trim()).slice(-5).join("\n    ");
      findings.push(`the production bundle failed to build:\n    ${why}`);
      return;
    }
    for (const [input, info] of Object.entries(meta.inputs ?? {})) {
      const from = real(resolve(workerDir, input));
      if (from === undefined || !inside(from, domain)) continue;
      for (const imp of info.imports ?? []) {
        const spec = imp.original ?? imp.path;
        if (imp.external) {
          if (imp.path === "<runtime>") continue;
          findings.push(`${input}: imports ${JSON.stringify(spec)}, a module outside the bundle (runtime)`);
          continue;
        }
        const to = real(resolve(workerDir, imp.path));
        if (to === undefined || !allowed(to, domain)) {
          findings.push(`${input}: imports ${JSON.stringify(spec)}, which resolves to ${imp.path}, outside ${allowedNames} (runtime)`);
        }
      }
    }
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}

function checkTypes(workerDir, domain, findings) {
  const tsc = join(edgeDir, "node_modules", ".bin", "tsc");
  let out;
  try {
    out = execFileSync(tsc, ["-p", ".", "--explainFiles", "--noEmit", "--pretty", "false"], { cwd: workerDir, encoding: "utf8", stdio: "pipe" });
  } catch (e) {
    // Type errors exit non-zero; the file list is still printed (typecheck reports the errors).
    out = String(e.stdout ?? "");
  }
  if (!out.trim()) {
    findings.push("tsc printed no file list (is tsconfig.json there?)");
    return;
  }
  let target;
  for (const line of out.split("\n")) {
    if (line.length > 0 && !/^\s/.test(line)) {
      target = line.trim();
      continue;
    }
    const m = /via (["'])(.*?)\1 from file '(.*?)'/.exec(line);
    if (!m || target === undefined) continue;
    const from = real(resolve(workerDir, m[3]));
    if (from === undefined || !inside(from, domain)) continue;
    const to = real(resolve(workerDir, target));
    if (to === undefined || !allowed(to, domain)) {
      findings.push(`${m[3]}: imports ${JSON.stringify(m[2])}, which resolves to ${target}, outside ${allowedNames} (types)`);
    }
  }
}

/** The call pipeline is @polyphony/motif's alone: no Motif holds a copy (KIT-0002). */
function checkNoCopy(workerDir, findings) {
  const src = join(workerDir, "src");
  if (!basename(workerDir).startsWith("motif-") || !existsSync(src)) return;
  for (const entry of readdirSync(src, { recursive: true }).sort()) {
    const file = join(src, entry);
    if (!statSync(file).isFile()) continue;
    for (const name of new Set(readFileSync(file, "utf8").match(/\b(verifyClaims|authorizeCall)\b/g))) {
      findings.push(`${relative(workerDir, file)}: names ${name}; only @polyphony/motif checks a call, so build the Motif on it (KIT-0002)`);
    }
  }
}

let bad = 0;
for (const arg of workerArgs) {
  const workerDir = realpathSync(arg);
  const domain = join(workerDir, "src", "domain");
  const findings = [];
  if (!existsSync(join(workerDir, "wrangler.jsonc"))) {
    console.log(`${arg}: skipped (no wrangler.jsonc; the environments check refuses such a Worker)`);
    continue;
  }
  checkPackage(workerDir, findings);
  checkTsconfig(workerDir, findings);
  checkNoCopy(workerDir, findings);
  if (existsSync(domain)) {
    checkRuntime(workerDir, realpathSync(domain), findings);
    checkTypes(workerDir, realpathSync(domain), findings);
  }
  if (findings.length > 0) {
    bad = 1;
    console.log(`${arg}: domain imports refused:`);
    for (const f of findings) console.log(`  ${f}`);
  } else {
    console.log(`${arg}: domain imports ok`);
  }
}
process.exit(bad);
