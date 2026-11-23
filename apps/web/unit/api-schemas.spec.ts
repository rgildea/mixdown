// pg_net keeps its grants to anon/authenticated (ADR 0014, #116), so the `net` schema must never be exposed through
// the API. Locally the exposed schemas come from supabase/config.toml; pgTAP checks the role setting and the hosted
// dashboard is checked in docs/development.md.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "@playwright/test";

test("the local API exposes only public and graphql_public, never net", () => {
  const toml = readFileSync(join(__dirname, "../../../supabase/config.toml"), "utf8");
  const api = toml.split(/^\[api\]\s*$/m)[1]?.split(/^\[/m)[0] ?? "";
  const line = api.match(/^schemas\s*=\s*\[(.*)\]\s*$/m);
  expect(line, "[api] schemas is set").not.toBeNull();
  const schemas = [...line![1].matchAll(/"([^"]+)"/g)].map((m) => m[1]);
  expect(schemas).toEqual(["public", "graphql_public"]);
});
