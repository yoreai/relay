import { expect, test } from "bun:test";
import { existsSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// Exercise the actual first-run CLI without inheriting installed tools or settings.
function cli(home: string, ...args: string[]) {
  return Bun.spawnSync([process.execPath, join(import.meta.dir, "../src/cli.ts"), ...args], {
    cwd: home,
    env: { HOME: home, PATH: home },
  });
}

test("dry-run previews policy without a backend; real tasks still require one", () => {
  const home = mkdtempSync(join(tmpdir(), "relay-preview-"));
  const preview = cli(home, "--dry-run", "review auth.ts");
  expect(preview.exitCode).toBe(0);
  const text = preview.stdout.toString();
  expect(text).toContain("lane: review");
  expect(text).toContain("tier: review → cursor/");
  expect(text).toContain("policy only");
  expect(text).toContain("write: none");

  const real = cli(home, "review auth.ts");
  expect(real.exitCode).toBe(1);
  expect(real.stderr.toString()).toContain("no candidate backend available");
});

test("dry-run respects installed fallbacks without launching external probes", () => {
  const home = mkdtempSync(join(tmpdir(), "relay-preview-"));
  for (const tool of ["opencode", "bd"]) {
    writeFileSync(join(home, tool), "#!/bin/sh\n: > \"$HOME/invoked\"\n", { mode: 0o755 });
  }
  const preview = cli(home, "review auth.ts", "--dry-run");
  expect(preview.exitCode).toBe(0);
  expect(preview.stdout.toString()).toContain("tier: review → opencode/");
  expect(preview.stdout.toString()).toContain("model availability not checked");
  expect(existsSync(join(home, "invoked"))).toBe(false);
});
