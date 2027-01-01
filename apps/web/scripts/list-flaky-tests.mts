// Prints the flaky tests of an E2E run as a JSON array, on one line whatever their names hold (#1004).
//
// Usage: node apps/web/scripts/list-flaky-tests.mts <results.json>
import fs from "node:fs";
import { flakyTests } from "./flaky-tests.mts";

console.log(JSON.stringify(flakyTests(JSON.parse(fs.readFileSync(process.argv[2], "utf8")))));
