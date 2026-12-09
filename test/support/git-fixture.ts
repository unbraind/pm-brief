import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmod, writeFile } from "node:fs/promises";
import { join } from "node:path";

/** Run a fixture command, preserving the arguments and stderr in failures. */
export function fixtureCommand(cwd: string, executable: string, name: string, prefix: string[] = [], maxBuffer?: number) {
  return (args: string[]): string => {
    const result = spawnSync(executable, [...prefix, ...args], { cwd, stdio: "pipe", encoding: "utf-8", maxBuffer });
    if (result.status !== 0) throw new Error(`${name} ${args.join(" ")} failed: ${result.stderr}`);
    return result.stdout.trim();
  };
}

/** Run a small fixture command with the normal assertion diagnostic. */
export function assertFixtureCommand(cwd: string, executable: string) {
  return (args: string[]): string => {
    const result = spawnSync(executable, args, { cwd, encoding: "utf8" });
    assert.equal(result.status, 0, result.stderr);
    return result.stdout.trim();
  };
}

/** Configure the fixture's repository-local identity, optionally with a specified default branch. */
export function initGitFixture(
  git: (args: string[]) => string, email: string, name: string, initialBranch?: string,
): void {
  git(initialBranch ? ["init", `--initial-branch=${initialBranch}`] : ["init"]);
  git(["config", "user.email", email]);
  git(["config", "user.name", name]);
}

/** Commit one known file so branch-selection tests have a real initial reference. */
export async function seedGitFixture(directory: string, git: (args: string[]) => string): Promise<void> {
  initGitFixture(git, "test@example.invalid", "pm-brief test", "main");
  await writeFile(join(directory, "README.md"), "fixture\n");
  git(["add", "README.md"]);
  git(["commit", "-m", "fixture"]);
}

/** Put a silent Git stand-in first on PATH and leave restoration to the fixture caller. */
export async function installSilentGit(directory: string, exitCode: number, previousPath: string | undefined): Promise<void> {
  const script = join(directory, "git");
  await writeFile(script, `#!/bin/sh\nexit ${exitCode}\n`, "utf8");
  await chmod(script, 0o755);
  process.env.PATH = `${directory}:${previousPath ?? ""}`;
}
