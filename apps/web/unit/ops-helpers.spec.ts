// The shell helpers in `scripts/ops.sh` (#842), sourced in bash and zsh from a stand-in checkout, with stand-ins for
// `op`, `curl` and `gh` that record what they were given: the right token, and no secret on any command line.
import { expect, test } from "@playwright/test";
import { spawnSync } from "node:child_process";
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

const TOKENS = { prod: "PROD", preview: "PREVIEW", "backup-source": "BACKUP_SOURCE", "backup-target": "BACKUP_TARGET" };

const STAND_INS = {
  // `op run --env-file=<file> -- <command>`: the file's variables reach the command only.
  op: `echo "op $*" >>"$LOG"; file=\${2#--env-file=}; shift 3; set -a; . "$file"; set +a; exec "$@"`,
  curl: `echo "curl $*" >>"$LOG"
while [[ $# -gt 0 ]]; do [[ $1 == -K ]] && echo "config $(cat "$2")" >>"$LOG"; shift; done
printf 'HTTP/1.1 200 OK\\nserver: x\\nx-amz-checksum-sha256: abc=\\n'`,
  gh: `echo "gh $*" >>"$LOG"; echo "stdin $(cat)" >>"$LOG"`,
};

let root: string;
test.beforeAll(() => {
  root = mkdtempSync(path.join(tmpdir(), "ops-helpers-"));
  mkdirSync(path.join(root, "scripts"));
  mkdirSync(path.join(root, "bin"));
  copyFileSync(path.join(__dirname, "../../../scripts/ops.sh"), path.join(root, "scripts/ops.sh"));
  const keys = Object.values(TOKENS).flatMap((name) => [
    `R2_${name}_ACCESS_KEY_ID=id-${name}`,
    `R2_${name}_SECRET_ACCESS_KEY=secret-${name}`,
  ]);
  writeFileSync(path.join(root, ".env.ops"), ["R2_ACCOUNT_ID=account", ...keys].join("\n"));
  for (const [name, body] of Object.entries(STAND_INS)) {
    writeFileSync(path.join(root, "bin", name), `#!/usr/bin/env bash\n${body}\n`);
    chmodSync(path.join(root, "bin", name), 0o755);
  }
});
test.afterAll(() => rmSync(root, { recursive: true }));

/** Sources ops.sh in a fresh shell in another folder, then runs `script`. `log` is what the stand-ins were given. */
function run(shell: string, script: string, input = "") {
  const log = path.join(root, "log");
  writeFileSync(log, "");
  const env = { ...process.env, PATH: `${path.join(root, "bin")}:${process.env.PATH}`, LOG: log };
  const flags = shell === "zsh" ? ["-f"] : ["--norc"];
  const { stdout, stderr, status } = spawnSync(shell, [...flags, "-c", `. ${root}/scripts/ops.sh\n${script}`], {
    cwd: tmpdir(),
    env,
    input,
    encoding: "utf8",
  });
  return { stdout, stderr, status, log: readFileSync(log, "utf8") };
}

for (const shell of ["bash", "zsh"]) {
  test.describe(shell, () => {
    // CI's Ubuntu image has no zsh; a Mac has both.
    test.skip(!(process.env.PATH ?? "").split(":").some((dir) => existsSync(path.join(dir, shell))), `no ${shell} here`);

    test("sourcing prints nothing, runs nothing and changes no shell option", () => {
      const options = shell === "zsh" ? "setopt" : "set +o; shopt";
      const plain = spawnSync(shell, [shell === "zsh" ? "-f" : "--norc", "-c", options], { encoding: "utf8" }).stdout;
      expect(run(shell, options)).toEqual({ stdout: plain, stderr: "", status: 0, log: "" });
    });

    for (const [token, name] of Object.entries(TOKENS)) {
      test(`r2 and r2head use the ${token} token and keep its secret off the command line`, () => {
        for (const call of [`r2 ${token} PUT bucket/key --data-binary x`, `r2head ${token} bucket/key`]) {
          const { status, log, stderr } = run(shell, call);
          expect({ status, stderr }).toEqual({ status: 0, stderr: "" });
          expect(log).toContain(`config user = "id-${name}:secret-${name}"`);
          expect(log).toContain("https://account.r2.cloudflarestorage.com/bucket/key");
          expect(log.split("\n").filter((line) => /^(op|curl) /.test(line)).join("\n")).not.toContain("secret-");
        }
      });
    }

    test("a missing or unknown token name stops before any request", () => {
      const calls = [
        "r2 GET bucket/key",
        "r2 GET bucket/key --verbose",
        "r2 production GET bucket/key",
        "r2head bucket/key",
        "r2head x bucket/key",
      ];
      for (const call of calls) {
        const { status, stderr, log } = run(shell, call);
        expect(status, call).not.toBe(0);
        expect(stderr, call).toMatch(/^(usage: r2|Unknown R2 token)/);
        expect(log, call).toBe("");
      }
    });

    test("r2 refuses HEAD, which would hang, and names r2head", () => {
      const { status, stderr, log } = run(shell, "r2 prod HEAD bucket/key");
      expect({ status, log }).toEqual({ status: 2, log: "" });
      expect(stderr).toContain("use r2head");
    });

    test("r2head shows the status and the stored SHA-256 only", () => {
      expect(run(shell, "r2head prod bucket/key").stdout).toBe("HTTP/1.1 200 OK\nx-amz-checksum-sha256: abc=\n");
    });

    test("s3keys turns a new token into its S3 pair, and fails when there is none", () => {
      const made = run(shell, "s3keys", '{"id":"abc","value":"hello"}');
      expect(made.stdout).toBe("abc 2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824\n");
      expect(run(shell, "s3keys", '{"errors":[]}')).toMatchObject({ stdout: "", status: 1 });
    });

    test("gh_secret_pair sends each value on stdin, to the environment it names", () => {
      expect(run(shell, "gh_secret_pair audio-backup BACKUP_SOURCE", "the-id the-secret\n").log).toBe(
        "gh secret set BACKUP_SOURCE_ACCESS_KEY_ID --env audio-backup --repo rgildea/mixdown\nstdin the-id\n" +
          "gh secret set BACKUP_SOURCE_SECRET_ACCESS_KEY --env audio-backup --repo rgildea/mixdown\nstdin the-secret\n",
      );
      expect(run(shell, "gh_secret_pair audio-backup BACKUP_SOURCE", "only-one\n")).toMatchObject({ status: 1, log: "" });
      expect(run(shell, "gh_secret_pair BACKUP_SOURCE", "the-id the-secret\n")).toMatchObject({ status: 2, log: "" });
    });

    test("cf_bucket_policy names one bucket, and needs the account", () => {
      const made = run(shell, "CLOUDFLARE_ACCOUNT_ID=acc cf_bucket_policy group1 mixdown-backup");
      expect(JSON.parse(made.stdout)).toEqual([
        {
          effect: "allow",
          permission_groups: [{ id: "group1" }],
          resources: { "com.cloudflare.edge.r2.bucket.acc_default_mixdown-backup": "*" },
        },
      ]);
      expect(run(shell, "unset CLOUDFLARE_ACCOUNT_ID; cf_bucket_policy group1 mixdown-backup").status).toBe(2);
    });
  });
}
