// Builds the bench page (spike #556) into one HTML file: node build.mjs [lib dir] [out file]
// The lib dir must hold the app's src/lib plus #455's preview-copy files (branch s12/455-preview-copy).
// Needs esbuild (not a repo dependency): run it from a folder where `npm i esbuild` was done.
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const esbuild = createRequire(path.join(process.cwd(), "x"))("esbuild");
const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, "../../../..");
const lib = path.resolve(process.argv[2] ?? path.join(repo, "apps/web/src/lib"));
const out = path.resolve(process.argv[3] ?? "bench.html");
const flacDir = path.join(repo, "node_modules/libflacjs/dist/");
const empty = { name: "empty", setup: (b) => {
  b.onResolve({ filter: /^(client|server)-only$/ }, () => ({ path: "empty", namespace: "empty" }));
  b.onLoad({ filter: /.*/, namespace: "empty" }, () => ({ contents: "" }));
} };
const bundle = async (entry, define = {}) =>
  (await esbuild.build({ entryPoints: [entry], bundle: true, write: false, target: "es2020", minify: true, format: "iife", alias: { "@lib": lib }, plugins: [empty], define })).outputFiles[0].text;

// libflac.js runs as the Worker's own top-level script (no eval, so it works under a strict content security policy).
const wasm = fs.readFileSync(flacDir + "libflac.min.wasm.wasm").toString("base64");
const prelude = `self.FLAC_SCRIPT_LOCATION={"libflac.min.wasm.wasm":URL.createObjectURL(new Blob([Uint8Array.from(atob("${wasm}"),function(c){return c.charCodeAt(0)})],{type:"application/wasm"}))};\n`;
const flac = prelude + fs.readFileSync(flacDir + "libflac.min.wasm.js", "utf8") + "\n;" + (await bundle(path.join(here, "flac-worker.ts")));
const main = await bundle(path.join(here, "bench.ts"), {
  __FLAC_WORKER__: JSON.stringify(flac),
  __HASH_WORKER__: JSON.stringify(await bundle(path.join(here, "hash-worker.ts"))),
  __PREVIEW_WORKER__: JSON.stringify(await bundle(path.join(lib, "preview-copy.worker.ts"))),
});
const html = fs.readFileSync(path.join(here, "page.html"), "utf8").replace("/*BENCH*/", () => main.replace(/<\/script/gi, "<\\/script").replace(/<!--/g, "<\\!--"));
fs.writeFileSync(out, html);
console.log(out, (html.length / 1024).toFixed(0), "KB");
