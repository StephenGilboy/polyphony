// Every route-table row, requested in each environment it routes in, and
// every production row on staging too (PLAT-0020 PR 3). See scenarios.mjs.
import { ROUTE_TABLE } from "../../../edge/packages/testkit/src/environments.ts";
import { routeScenarios } from "./scenarios.mjs";

export const scenarios = routeScenarios(ROUTE_TABLE);
