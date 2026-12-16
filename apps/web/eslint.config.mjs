import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

// The "Control room" design rules a lint can see (docs/design-system.md, #719): semantic tokens, never Tailwind's raw
// palette, white/black, hex or other arbitrary colours; no depth shadow but `shadow-popover` (an inset
// `shadow-[inset_…]` is a line, and passes); amber text is `text-accent-text`, never `text-primary`; tracking is built
// into the type scale, so no named `tracking-*` utility (the mono labels' `tracking-[…em]` passes). Checked in every
// string and template literal. The palette list is Tailwind 4.3's (`tailwindcss/theme.css`).
const PALETTE = "(slate|gray|zinc|neutral|stone|mauve|olive|mist|taupe|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose)-[0-9]{2,3}";
const COLOUR_UTILITY = "(bg|text|border|ring|fill|stroke|from|via|to|outline|divide|decoration|caret|accent|placeholder|shadow)";
const HEX = ["^#([0-9a-fA-F]{3,4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$|-\\[#[0-9a-fA-F]", "Hex colour: use a semantic token from globals.css (docs/design-system.md)."];
const DESIGN_RULES = [
  [`(^|[\\s:])${COLOUR_UTILITY}-(${PALETTE}|white|black)(\\b|$)`, "Raw palette colour: use a semantic token (docs/design-system.md)."],
  [`(^|[\\s:])${COLOUR_UTILITY}-\\[(rgba?|hsla?|oklch|oklab|lab|lch|hwb|color:)`, "Arbitrary colour: use a semantic token (docs/design-system.md)."],
  [`--color-${PALETTE.slice(0, PALETTE.lastIndexOf(")") + 1)}-`, "Raw palette colour: use a semantic token (docs/design-system.md)."],
  ["(^|[\\s:])(inset-|drop-)?shadow(?!-popover(\\s|$))(?!-\\[inset)(-\\S*)?(\\s|$)", "Lines, not depth: the only shadow is shadow-popover (docs/design-system.md)."],
  ["(^|[\\s:])text-primary(\\s|$)", "Amber text is text-accent-text, never text-primary (docs/design-system.md)."],
  ["(^|[\\s:])tracking-(tighter|tight|normal|wide|wider|widest)(\\s|$)", "Tracking is built into the type scale (docs/design-system.md)."],
];
const restrict = (rules) =>
  rules.flatMap(([pattern, message]) => [
    { selector: `Literal[value=/${pattern}/]`, message },
    { selector: `TemplateElement[value.raw=/${pattern}/]`, message },
  ]);

// R2 credentials are server-only: only src/lib/r2.ts (which imports `server-only`) reads them (ADR 0003, #719).
const R2_ONLY_IN_R2_TS = [
  {
    selector: "MemberExpression[object.object.name='process'][object.property.name='env'][property.name=/^R2_/]",
    message: "R2 env vars are read only in src/lib/r2.ts (server-only).",
  },
  { selector: "Literal[value=/^R2_/]", message: "R2 env vars are read only in src/lib/r2.ts (server-only)." },
  {
    selector: "VariableDeclarator[init.object.name='process'][init.property.name='env'] > ObjectPattern > Property[key.name=/^R2_/]",
    message: "R2 env vars are read only in src/lib/r2.ts (server-only).",
  },
];

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  // Typed linting, for the one rule that needs types: no deprecated API (#719).
  {
    files: ["**/*.{ts,tsx,mts}"],
    languageOptions: { parserOptions: { projectService: true, tsconfigRootDir: import.meta.dirname } },
    rules: { "@typescript-eslint/no-deprecated": "error" },
  },
  // Scripts render no pages; this also keeps `check:skills` (linted from the repo root) quiet about a missing pages/.
  { files: ["**/*.mts"], rules: { "@next/next/no-html-link-for-pages": "off" } },
  {
    files: ["src/**/*.{ts,tsx}"],
    rules: { "no-restricted-syntax": ["error", ...restrict([...DESIGN_RULES, HEX]), ...R2_ONLY_IN_R2_TS] },
  },
  {
    files: ["src/lib/r2.ts"],
    rules: { "no-restricted-syntax": ["error", ...restrict([...DESIGN_RULES, HEX])] },
  },
  // Email clients don't read the app's CSS variables: the emails carry the tokens' values as hex.
  {
    files: ["src/lib/email-templates.ts"],
    rules: { "no-restricted-syntax": ["error", ...restrict(DESIGN_RULES), ...R2_ONLY_IN_R2_TS] },
  },
  // Override default ignores of eslint-config-next.
  globalIgnores([
    // Default ignores of eslint-config-next:
    ".next/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
    // Vendored third-party build (libflac.js, #305), kept byte-identical to its npm package.
    "public/vendor/**",
  ]),
]);

export default eslintConfig;
