// Runs npm scripts at the same time and prints each one's output whole when it ends, so `npm run check` waits for the
// slowest of them instead of their sum (#719: typed linting made `lint` as slow as `typecheck`). Exits 1 if any failed.
//
//   node apps/web/scripts/parallel.mts lint lint:next typecheck
import { spawn } from "node:child_process";

const scripts = process.argv.slice(2);
if (scripts.length === 0) throw new Error("usage: node parallel.mts <npm script>...");

const results = await Promise.all(
  scripts.map(
    (name) =>
      new Promise<{ name: string; code: number }>((resolve) => {
        const started = Date.now();
        const child = spawn("npm", ["run", "--silent", name], { stdio: ["ignore", "pipe", "pipe"] });
        let output = "";
        child.stdout.on("data", (d: Buffer) => (output += d.toString()));
        child.stderr.on("data", (d: Buffer) => (output += d.toString()));
        child.on("close", (code) => {
          const secs = ((Date.now() - started) / 1000).toFixed(1);
          process.stdout.write(`\n> ${name} (${secs} s, ${code === 0 ? "passed" : "FAILED"})\n${output}`);
          resolve({ name, code: code ?? 1 });
        });
      }),
  ),
);

const failed = results.filter((r) => r.code !== 0).map((r) => r.name);
if (failed.length > 0) {
  console.error(`\nFailed: ${failed.join(", ")}`);
  process.exit(1);
}
