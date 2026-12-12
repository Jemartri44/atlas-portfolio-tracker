// `sync-ci-secrets.sh` against a fake `gh` that records its arguments and the hash of what
// arrives on its standard input. Nothing here reaches GitHub, and no value is ever printed.

import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { repoRoot } from "../lib/terraform.js";

const SCRIPT = join(repoRoot, "infra", "scripts", "sync-ci-secrets.sh");
const SECRET_LINE = 'oac_spa_id = "E0SECRETVALUE0"';

const setup = (overrides: { stack?: string; bootstrap?: string; skip?: string } = {}) => {
  const dir = mkdtempSync(join(tmpdir(), "atlas-sync-secrets-"));
  const bin = join(dir, "bin");
  const log = join(dir, "gh.log");
  mkdirSync(bin);
  writeFileSync(log, "");
  writeFileSync(
    join(bin, "gh"),
    `#!/usr/bin/env bash\nprintf '%s %s\\n' "$*" "$(sha256sum | cut -c1-64)" >> "${log}"\n`,
  );
  chmodSync(join(bin, "gh"), 0o755);
  const root = join(dir, "terraform", "prod");
  mkdirSync(root, { recursive: true });
  const files: Record<string, string> = {
    "stack.tfvars":
      overrides.stack ??
      `domain = "atlas.example.invalid"\nmail_sender = "a@example.invalid" # sender\n${SECRET_LINE}\n`,
    "terraform.tfvars":
      overrides.bootstrap ??
      `mail_sender = "a@example.invalid"\ndomain = "atlas.example.invalid"\n`,
    "backend.hcl": 'bucket = "atlas-account-tfstate-x"\n',
  };
  for (const [name, body] of Object.entries(files)) {
    if (name !== overrides.skip) writeFileSync(join(root, name), body);
  }
  const env = { PATH: `${bin}:${process.env.PATH}`, ATLAS_PRIVATE_DIR: dir, HOME: dir };
  const calls = () => readFileSync(log, "utf8").split("\n").filter(Boolean);
  return { env, calls, files };
};
const hash = (text: string) =>
  createHash("sha256").update(Buffer.from(text).toString("base64")).digest("hex");
const run = (env: NodeJS.ProcessEnv, args: string[], input?: string) =>
  spawnSync("bash", [SCRIPT, ...args], { env, encoding: "utf8", input });
const onTerminal = (env: NodeJS.ProcessEnv, typed: string) =>
  spawnSync("script", ["-qefc", `bash ${SCRIPT} --env prod`, "/dev/null"], {
    env,
    encoding: "utf8",
    input: `${typed}\n`,
  });

describe("sync-ci-secrets.sh", () => {
  it("lists the secrets of an environment on --dry-run and calls nothing", () => {
    const s = setup();
    const result = run(s.env, ["--env", "prod", "--dry-run"]);
    expect(result.status).toBe(0);
    expect(result.stdout.split("\n").filter(Boolean)).toEqual([
      "pondria ATLAS_PLAN_PROD_TFVARS_B64",
      "pondria ATLAS_PLAN_PROD_BACKEND_B64",
      "pondria ATLAS_PROD_TFVARS_B64",
      "pondria ATLAS_PROD_BACKEND_B64",
    ]);
    expect(s.calls()).toEqual([]);
  });

  it("refuses an unknown environment, a missing file and a domain that differs, naming no value", () => {
    expect(run(setup().env, ["--env", "staging"]).status).toBe(64);
    expect(run(setup({ skip: "backend.hcl" }).env, ["--env", "prod"]).status).toBe(2);
    const s = setup({
      bootstrap: 'mail_sender = "a@example.invalid"\ndomain = "other.example.invalid"\n',
    });
    const result = run(s.env, ["--env", "prod", "--dry-run"]);
    expect(result.status).toBe(2);
    expect(result.stderr).toContain("domain");
    expect(result.stderr + result.stdout).not.toMatch(/example\.invalid/);
    expect(s.calls()).toEqual([]);
  });

  it("does nothing without a terminal, or with another environment typed", () => {
    const s = setup();
    expect(run(s.env, ["--env", "prod"], "prod\n").status).toBe(4);
    expect(onTerminal(s.env, "dev").stdout).toContain("Cancelado");
    expect(s.calls()).toEqual([]);
  });

  it("pipes each file in base64 to gh, the deploy ones into the environment, and prints only names", () => {
    const s = setup();
    const result = onTerminal(s.env, "prod");
    const stack = s.files["stack.tfvars"] as string;
    const backend = s.files["backend.hcl"] as string;
    expect(s.calls()).toEqual([
      `secret set ATLAS_PLAN_PROD_TFVARS_B64 ${hash(stack)}`,
      `secret set ATLAS_PLAN_PROD_BACKEND_B64 ${hash(backend)}`,
      `secret set ATLAS_PROD_TFVARS_B64 --env prod ${hash(stack)}`,
      `secret set ATLAS_PROD_BACKEND_B64 --env prod ${hash(backend)}`,
    ]);
    expect(result.stdout).toContain("guardado ATLAS_PROD_TFVARS_B64");
    expect(result.stdout).not.toContain("E0SECRETVALUE0");
    expect(result.stdout).not.toContain(Buffer.from(stack).toString("base64").slice(0, 20));
  });
});
