// Asks the local database whether its CHECK constraints accept a row (#780). A probe is a table and some of its
// columns; every CHECK on that table that reads only those columns is evaluated on them, the way Postgres would on an
// insert (null passes). Other columns stay null, and a CHECK that reads any of them is skipped, so a probe tests the
// rule for its own columns and nothing else. One psql call for a list of probes.
import { adminSql } from "../e2e/tamper";

export type Probe = {
  table: string;
  row: Record<string, unknown>;
  /** What the TypeScript rule says about these values. */
  passes: boolean;
  /** Names the rule and the value, for the failure message. */
  why: string;
};

type Answer = { checked: string[]; failed: string[] };

// pg_temp: the function lives only for this psql session, so the database is left as it was.
const FUNCTION = `
create function pg_temp.check_passes(p_table regclass, p_row jsonb) returns jsonb
language plpgsql as $fn$
declare
  cols int2[];
  c record;
  ok boolean;
  checked text[] := '{}';
  failed text[] := '{}';
begin
  select array_agg(a.attnum) into cols
  from pg_catalog.pg_attribute a
  where a.attrelid = p_table and not a.attisdropped and a.attnum > 0
    and a.attname in (select jsonb_object_keys(p_row));
  if coalesce(cardinality(cols), 0) <> (select count(*) from jsonb_object_keys(p_row)) then
    raise exception '% has no column named in %', p_table, p_row;
  end if;
  for c in
    select con.conname::text as name, pg_catalog.pg_get_expr(con.conbin, con.conrelid) as expr
    from pg_catalog.pg_constraint con
    where con.conrelid = p_table and con.contype = 'c' and cardinality(con.conkey) > 0 and con.conkey <@ cols
    order by con.conname
  loop
    execute format('select coalesce((%s), true) from jsonb_populate_record(null::%s, $1)', c.expr, p_table)
      into ok using p_row;
    checked := checked || c.name;
    if not ok then failed := failed || c.name; end if;
  end loop;
  if cardinality(checked) = 0 then
    raise exception 'no CHECK on % reads only the columns in %', p_table, p_row;
  end if;
  return jsonb_build_object('checked', checked, 'failed', failed);
end
$fn$;
`;

/**
 * JSON with every non-ASCII character as `\uXXXX`: the SQL text stays plain ASCII whatever psql's client encoding, and
 * no character in a failure line is invisible.
 */
export const asciiJson = (v: unknown) =>
  JSON.stringify(v).replace(/[\u007f-\uffff]/g, (ch) => `\\u${ch.charCodeAt(0).toString(16).padStart(4, "0")}`);

/**
 * Runs the probes against the local stack's database and returns the ones whose answer differs from `passes`, as
 * readable lines (empty when the database and the TypeScript rules agree). A probe naming a column the table doesn't
 * have, or columns no CHECK reads, fails the run: the rule was renamed or dropped.
 */
export function mismatches(probes: readonly Probe[]): string[] {
  const input = asciiJson(probes.map((p) => ({ table: p.table, row: p.row })));
  if (input.includes("$probes$")) throw new Error("probe text contains the SQL quote tag");
  const out = adminSql(`${FUNCTION}
select jsonb_agg(pg_temp.check_passes((p ->> 'table')::regclass, p -> 'row') order by n)
from jsonb_array_elements($probes$${input}$probes$::jsonb) with ordinality as t (p, n);`);
  const answers = JSON.parse(out.split("\n").at(-1) ?? "") as Answer[];
  if (answers.length !== probes.length) throw new Error(`expected ${probes.length} answers, got ${answers.length}`);
  return probes.flatMap((p, i) => {
    const a = answers[i];
    const passed = a.failed.length === 0;
    if (passed === p.passes) return [];
    const said = passed ? `accepts it (checked ${a.checked.join(", ")})` : `refuses it (${a.failed.join(", ")})`;
    return [`${p.table}: ${p.why}: TypeScript ${p.passes ? "accepts" : "refuses"} it, the database ${said}`];
  });
}

/** A text column of `min` to `max` characters: both ends pass, one past either end is refused. */
export function textLength(table: string, column: string, max: number, rule: string, min = 1): Probe[] {
  const of = (n: number) => ({ [column]: "x".repeat(n) });
  const probes: Probe[] = [
    { table, row: of(min), passes: true, why: `${column} of ${min} characters (${rule})` },
    { table, row: of(max), passes: true, why: `${column} of ${max} characters (${rule})` },
    { table, row: of(max + 1), passes: false, why: `${column} of ${max + 1} characters (${rule})` },
  ];
  if (min > 0) probes.push({ table, row: of(min - 1), passes: false, why: `${column} of ${min - 1} characters (${rule})` });
  return probes;
}

/**
 * A number column from `min` to `max`: both ends pass, `step` past either end is refused. `step` is the smallest
 * difference the column can hold that the rule should still notice (1 for integers, 0.1 for loudness).
 */
export function numberRange(table: string, column: string, min: number, max: number, rule: string, step = 1): Probe[] {
  const at = (v: number, passes: boolean) => ({ table, row: { [column]: v }, passes, why: `${column} = ${v} (${rule})` });
  const r = (v: number) => Math.round(v * 1e6) / 1e6;
  return [at(min, true), at(max, true), at(r(min - step), false), at(r(max + step), false)];
}
