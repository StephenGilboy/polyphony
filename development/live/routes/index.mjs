// Every route-table row, requested in each environment it routes in, and
// every production row on staging too (PLAT-0020 PR 3), plus paths
// outside the named rows, pages with a query string and a page shell asset
// (FU-081, FU-481, FU-921). See scenarios.mjs.
import { ROUTE_TABLE } from "../../../edge/packages/testkit/src/environments.ts";
import ASSETS from "../../../edge/packages/site-shell/asset-manifest.json" with { type: "json" };
import { assetScenarios, outsideScenarios, queryScenarios, routeScenarios } from "./scenarios.mjs";

export const scenarios = [...routeScenarios(ROUTE_TABLE), ...outsideScenarios(ROUTE_TABLE), ...queryScenarios(ROUTE_TABLE), ...assetScenarios(ASSETS)];
