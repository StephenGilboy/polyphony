// Generated from crates/counterpoint/schema/panel_page_plan.schema.json by scripts/gen.mjs. Do not edit: run `pnpm run gen`.

/**
 * A page planned for a Viewer.
 */
export type PagePlan =
  | {
      type: "not_found";
    }
  | {
      type: "spine_only";
    }
  | {
      /**
       * Its items, in the Page's order.
       */
      items: PlanItem[];
      type: "page";
    };
/**
 * One item of a planned page, in the Page's order.
 */
export type PlanItem =
  | {
      /**
       * Its ordinal among the Page's own Blocks, from 0. Panels, kept or
       * not, never change it.
       */
      own: number;
      type: "own";
    }
  | {
      args: PanelArgs;
      /**
       * Its kind's name.
       */
      kind: string;
      /**
       * The read to make; none for a kind that reads nothing (`site.*`).
       */
      read?: PanelRead | null;
      /**
       * Its number among the kept Panels, 1 to n with no gap. Provisional:
       * an outcome can still drop a kept Panel, so the composer renumbers
       * what it shows with the same rule (OVT-0010).
       */
      section: number;
      type: "panel";
    };
/**
 * A checked argument's value.
 */
export type ArgValue = number | string;

/**
 * Its checked arguments.
 */
export interface PanelArgs {
  [k: string]: ArgValue;
}
/**
 * The read a kept Motif Panel needs: its kind's one read Tool, with the
 * Panel's checked arguments.
 */
export interface PanelRead {
  args: PanelArgs1;
  /**
   * The Tool to call.
   */
  tool: string;
}
/**
 * Its arguments, exactly the Panel's.
 */
export interface PanelArgs1 {
  [k: string]: ArgValue;
}
