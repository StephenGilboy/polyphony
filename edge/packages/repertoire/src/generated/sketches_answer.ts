// Generated from crates/repertoire-wasm/schema/sketches_answer.schema.json by scripts/gen.mjs. Do not edit: run `pnpm run gen`.

export type Line60 = string;
export type SketchRef = string;
/**
 * A Shelf's name: lowercase letters, digits and `-`, at most
 * [`MAX_SHELF_NAME_CHARS`].
 */
export type ShelfName = string;
/**
 * A Theme: lowercase letters, digits and `-`, at most
 * [`MAX_THEME_CHARS`].
 */
export type Theme = string;
export type Line100 = string;
export type Date = string;

/**
 * Sketches as a reader sees them, and the same Sketches as framed text
 * (`SKETCH_FRAMING` first, each naming its client). No Sketches: an empty
 * list and the framing alone.
 */
export interface SketchesAnswer {
  /**
   * Each Sketch, in the order given.
   */
  sketches: Sketch[];
  /**
   * The framed text for a model.
   */
  text: string;
}
/**
 * One note on a Shelf.
 */
export interface Sketch {
  /**
   * Who wrote a Sketch, as readers see it. Only [`ClientLabel::from_name`]
   * makes one; [`read_sketch`](crate::read_sketch) and
   * [`read_stored_proposal`](crate::read_stored_proposal) read one back.
   */
  client:
    | {
        kind: "name";
        label: Line60;
      }
    | {
        kind: "id";
        label: string;
      };
  id: SketchRef;
  shelf: ShelfName;
  synthetic?: boolean;
  /**
   * At most 4,096 bytes of UTF-8 (the character cap is looser).
   */
  text: string;
  themes: Theme[];
  title: Line100;
  written: Date;
}
