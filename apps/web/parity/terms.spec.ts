// The current beta Terms version is written twice (ADR 0032, #734): TERMS_VERSION in src/lib/terms.ts, which /terms and
// /welcome show, and private.terms_version() in SQL, the only version accept_terms() records. A bump that changes one
// alone would ask everyone to accept a version the database refuses, or record one nobody was shown.
import { expect, test } from "@playwright/test";
import { adminSql } from "../e2e/tamper";
import { TERMS_VERSION } from "../src/lib/terms";

test("the database's current Terms version is TERMS_VERSION", () => {
  expect(adminSql("select private.terms_version();").split("\n").at(-1)).toBe(TERMS_VERSION);
});
