// The upload Worker loads libflac.js from public/vendor/libflac/ (#305); the unit tests run the npm package. They must
// be the same build, or the tests would prove a different encoder from the one engineers run.
import { expect, test } from "@playwright/test";
import { readFileSync } from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";

const pkg = path.dirname(createRequire(__filename).resolve("libflacjs/package.json"));

test("public/vendor/libflac holds exactly the npm package's WASM build", () => {
  for (const name of ["libflac.min.wasm.js", "libflac.min.wasm.wasm"]) {
    const vendored = readFileSync(path.join(__dirname, "..", "public", "vendor", "libflac", name));
    expect(vendored.equals(readFileSync(path.join(pkg, "dist", name))), name).toBe(true);
  }
});
