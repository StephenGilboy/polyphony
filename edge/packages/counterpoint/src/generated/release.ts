// Generated from crates/counterpoint/schema/release.schema.json by scripts/gen.mjs. Do not edit: run `pnpm run gen`.

/**
 * An address a Motif may call: `<host>/` or `<host>/<path>/`, always over
 * https. It covers everything that starts with it.
 */
export type ReleaseAddress = string;
/**
 * A site's host: a public name, in lower-case ASCII.
 */
export type ReleaseHost = string;
/**
 * Who a Tool with a view is for: the model, the view itself (app-only), or
 * both (the default). Never read by an access rule: an app-only Tool needs
 * its Scope exactly like any Tool (D-63). CAD-0009 maps it to MCP's
 * `visibility` array.
 */
export type Visibility = "both" | "model" | "app";
/**
 * Storage a Motif may ask for.
 */
export type ReleaseStorage = "database";

/**
 * A checked Release file. [`Release::read`] is the only way to hold one: it
 * can be written as JSON, for whoever shows it, but never read back.
 */
export interface Release {
  /**
   * The addresses it may call, always over https, in ascending order.
   */
  addresses: ReleaseAddress[];
  /**
   * Its files: `motif.js` first, then the table files by number.
   */
  files: ReleaseFile[];
  /**
   * The SHA-256 of the file's exact bytes: what an approval is of.
   */
  fingerprint: string;
  /**
   * The version of the Motif kit the file was made with.
   */
  kit: string;
  /**
   * The sites it may link to, in ascending order.
   */
  links: ReleaseHost[];
  manifest: ToolManifest;
  /**
   * The Motif's display name: the author's text, on one line.
   */
  name: string;
  /**
   * The npm packages its author says are inside its code.
   */
  packages: ReleasePackage[];
  /**
   * The Scopes, exactly those the Tools need, in ascending order.
   */
  scopes: ReleaseScope[];
  /**
   * The storage it asks for.
   */
  storage: ReleaseStorage[];
  /**
   * Its timers, in ascending order of name.
   */
  timers: ReleaseTimer[];
  /**
   * The Motif's own version.
   */
  version: string;
}
/**
 * One file of the release: `motif.js`, or a table file such as
 * `sql/0001_beds.sql`.
 */
export interface ReleaseFile {
  /**
   * Its size in bytes.
   */
  bytes: number;
  /**
   * Its path within the release.
   */
  path: string;
  /**
   * The SHA-256 of its bytes.
   */
  sha256: string;
}
/**
 * The Tool manifest, which also says the Motif's id.
 */
export interface ToolManifest {
  /**
   * The Contract version the Motif was built against.
   */
  contract: string;
  /**
   * The Motif these Tools belong to.
   */
  motif: string;
  /**
   * The Tools.
   */
  tools: ToolSpec[];
  /**
   * The views the Tools open, each with the SHA-256 of its HTML. Absent
   * means none.
   */
  views?: ViewSpec[];
}
/**
 * One Tool: its name, description, input JSON Schema and the Scope a caller
 * needs to see and call it.
 */
export interface ToolSpec {
  /**
   * MCP's Tool annotations: hints, never enforcement.
   */
  annotations?: ToolAnnotations | null;
  /**
   * What the Tool does. No invisible, bidi, variation-selector, tag or
   * control characters other than tab and newline.
   */
  description: string;
  /**
   * The JSON Schema of the Tool's arguments: an object with "type":
   * "object", nested at most 32 deep, only local references, no $id, no
   * x-mcp-header, no duplicate keys.
   */
  input_schema: {
    [k: string]: unknown;
  };
  /**
   * The Tool's name, under the manifest's Motif.
   */
  name: string;
  /**
   * The Scope a caller needs, belonging to the Tool's Motif.
   */
  required_scope: string;
  /**
   * The view the Tool opens, one its manifest lists, and who the Tool is
   * for. Never changes who may see or call the Tool.
   */
  ui?: ToolUi | null;
}
/**
 * MCP Tool annotations: hints only, never enforcement. readOnlyHint and
 * destructiveHint may not both be true. No other annotation is accepted.
 */
export interface ToolAnnotations {
  /**
   * The Tool may destroy data (meaningful only when not read-only).
   */
  destructiveHint?: boolean | null;
  /**
   * Calling the Tool again with the same arguments changes nothing more.
   */
  idempotentHint?: boolean | null;
  /**
   * The Tool reaches beyond its Motif's own data.
   */
  openWorldHint?: boolean | null;
  /**
   * The Tool changes nothing.
   */
  readOnlyHint?: boolean | null;
}
/**
 * The view a Tool opens, and who the Tool is for.
 */
export interface ToolUi {
  /**
   * The View URI, one the manifest lists.
   */
  view: string;
  /**
   * Who the Tool is for; "both" when absent.
   */
  visibility?: Visibility | null;
}
/**
 * One view of the Motif: its URI and the SHA-256 of its HTML.
 */
export interface ViewSpec {
  /**
   * The SHA-256 of the view's HTML, 64 lower-case hex characters.
   */
  sha256: string;
  /**
   * The View URI, under the manifest's Motif.
   */
  uri: string;
}
/**
 * One npm package inside the Motif's code, as its author lists it.
 */
export interface ReleasePackage {
  /**
   * Its name on npm.
   */
  name: string;
  /**
   * Its one exact version.
   */
  version: string;
}
/**
 * One Scope a Release lists, in its author's words.
 */
export interface ReleaseScope {
  /**
   * Whether it lets its holder change something, as the author says.
   */
  effect: "read" | "write";
  /**
   * What it allows: the author's text, on one line.
   */
  says: string;
  /**
   * The Scope.
   */
  scope: string;
  /**
   * Its short title: the author's text, on one line.
   */
  title: string;
}
/**
 * One timer: a name, and how often it runs.
 */
export interface ReleaseTimer {
  /**
   * The hours between two runs, 1 to 168.
   */
  every_hours: number;
  /**
   * Its name, in a Motif id's characters and length.
   */
  name: string;
}
