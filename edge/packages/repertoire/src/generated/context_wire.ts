// Generated from crates/repertoire-wasm/schema/context_wire.schema.json by scripts/gen.mjs. Do not edit: run `pnpm run gen`.

/**
 * Everything a writing export needs beyond its own input, as one JSON
 * object, so no export goes past seven arguments (plan, shared shapes).
 * Every key once; anything else is `InvalidWire` naming `context`.
 */
export interface ContextWire {
  /**
   * The calling client's OAuth client id.
   */
  client_id: string;
  /**
   * The calling client's registered name, if it has one.
   */
  client_name?: string | null;
  /**
   * The Worker's own environment word (D-349).
   */
  environment: string;
  /**
   * 16 lower-case hex digits from `crypto.getRandomValues`, for the new
   * id.
   */
  random: string;
  /**
   * Today, `YYYY-MM-DD`.
   */
  today: string;
  /**
   * Every Tool name Cadence serves (`motif.tool`), for the injection
   * net; at most [`MAX_TOOL_NAMES`].
   */
  tool_names: string[];
}
