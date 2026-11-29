// Runs Next's TypeScript plugin (`"plugins": [{ "name": "next" }]` in tsconfig.json) from the command line, so the
// warnings it shows in the editor fail `npm run check` and CI too (#299). `tsc` and ESLint never load the plugin.
// It uses Next's internal `next/dist/server/typescript`; if a Next upgrade moves it, this script fails loudly.
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const dir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const require = createRequire(path.join(dir, "package.json"));
const ts = require("typescript");
const { createTSPlugin } = require("next/dist/server/typescript");
if (typeof createTSPlugin !== "function") throw new Error("next/dist/server/typescript no longer exports createTSPlugin");

const configPath = ts.findConfigFile(dir, ts.sys.fileExists);
const config = ts.parseJsonConfigFileContent(ts.readConfigFile(configPath, ts.sys.readFile).config, ts.sys, dir);
const pluginConfig = (config.options.plugins ?? []).find((p) => p.name === "next");
if (!pluginConfig) throw new Error(`${configPath} no longer lists the "next" plugin`);

const files = config.fileNames.filter((f) => !f.includes("/node_modules/") && !f.includes("/.next/"));
const languageService = ts.createLanguageService({
  getScriptFileNames: () => files,
  getScriptVersion: () => "1",
  getScriptSnapshot: (f) => (ts.sys.fileExists(f) ? ts.ScriptSnapshot.fromString(ts.sys.readFile(f)) : undefined),
  getCurrentDirectory: () => dir,
  getCompilationSettings: () => config.options,
  getDefaultLibFileName: (o) => ts.getDefaultLibFilePath(o),
  fileExists: ts.sys.fileExists,
  readFile: ts.sys.readFile,
  readDirectory: ts.sys.readDirectory,
  directoryExists: ts.sys.directoryExists,
  getDirectories: ts.sys.getDirectories,
});
const plugged = createTSPlugin({ typescript: ts }).create({
  languageService,
  config: pluginConfig,
  project: { getCurrentDirectory: () => dir, projectService: { logger: { info() {} } } },
});

// Report only what the plugin adds: plain type errors are `npm run typecheck`'s job.
let count = 0;
for (const file of files) {
  const plain = new Set(languageService.getSemanticDiagnostics(file).map((d) => `${d.start}:${d.code}`));
  for (const d of plugged.getSemanticDiagnostics(file)) {
    if (plain.has(`${d.start}:${d.code}`)) continue;
    const { line, character } = d.file.getLineAndCharacterOfPosition(d.start);
    const message = ts.flattenDiagnosticMessageText(d.messageText, " ");
    console.log(`${path.relative(dir, file)}:${line + 1}:${character + 1} [next ${d.code}] ${message}`);
    count++;
  }
}
console.log(`Next.js TypeScript plugin: ${count} warning(s) in ${files.length} files`);
process.exitCode = count ? 1 : 0;
