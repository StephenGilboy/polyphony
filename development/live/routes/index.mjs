// Every route-table row, requested in each environment it routes in, and
// every production row on staging too (PLAT-0020 PR 3), plus paths just
// outside the exact rows and a page shell asset (FU-081, FU-481). See scenarios.mjs.
import { ROUTE_TABLE } from "../../../edge/packages/testkit/src/environments.ts";
import ASSETS from "../../../edge/packages/site-shell/asset-manifest.json" with { type: "json" };
import { assetScenarios, outsideScenarios, routeScenarios } from "./scenarios.mjs";

export const scenarios = [...routeScenarios(ROUTE_TABLE), ...outsideScenarios(ROUTE_TABLE), ...assetScenarios(ASSETS)];
