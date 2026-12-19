// Generated from crates/repertoire-wasm/schema/viewer_wire.schema.json by scripts/gen.mjs. Do not edit: run `pnpm run gen`.

/**
 * Who is asking, as the Worker passes it: `{"chat": {}}` for the public
 * chat's Subject, `{"visitor": {"groups": [GroupId, ...]}}` for a Visitor
 * with the Groups and person Audiences their membership rows hold, or
 * `{"owner": {}}`, built only from `Subject::owner()` on verified claims
 * (plan drift 4). One key, once; anything else is `InvalidViewer`.
 */
export type ViewerWire =
  | {
      chat: NoFields;
    }
  | {
      visitor: VisitorWire;
    }
  | {
      owner: NoFields;
    };

/**
 * An empty object, `{}`.
 */
export interface NoFields {}
/**
 * A Visitor's memberships.
 */
export interface VisitorWire {
  /**
   * The Group and person Audience ids, each once, at most
   * [`MAX_VIEWER_GROUPS`].
   */
  groups: string[];
}
