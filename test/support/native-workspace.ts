import { spawnSync } from "node:child_process";
import { cp, mkdir, mkdtemp, rm, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import type { TestContext } from "node:test";
import { PmClient } from "@unbrained/pm-cli/sdk";
import { testTime } from "./time.ts";

const root = resolve(import.meta.dirname, "../..");

/** Allocate a disposable directory outside the package checkout. */
export function temporaryWorkspace(prefix: string): Promise<string> {
  return mkdtemp(join(tmpdir(), prefix));
}

/** Initialize a disposable non-git tracker, optionally pinning the client's cwd. */
export async function nativeWorkspace(t: TestContext, prefix: string, project: string, pinCwd = false) {
  const workspace = await temporaryWorkspace(prefix);
  t.after(() => rm(workspace, { recursive: true, force: true }));
  const pmRoot = join(workspace, ".agents/pm");
  const client = new PmClient({ ...(pinCwd ? { cwd: workspace } : {}), pmRoot, noExtensions: true, author: "fixture" });
  await client.init(project, { defaults: true, agentGuidance: "skip", mergeFence: false });
  return { workspace, pmRoot, client };
}

/** Install the compiled extension and the package metadata into a fixture tracker. */
export async function installBriefFixture(pmRoot: string): Promise<void> {
  const extensionRoot = join(pmRoot, "extensions/pm-brief");
  await mkdir(extensionRoot, { recursive: true });
  for (const file of ["manifest.json", "package.json"]) await cp(join(root, file), join(extensionRoot, file));
  await linkBriefRuntime(extensionRoot);
}

/** Attach compiled extension files and runtime dependencies to existing fixture metadata. */
export async function linkBriefRuntime(extensionRoot: string): Promise<void> {
  await cp(join(root, "dist"), join(extensionRoot, "dist"), { recursive: true });
  await symlink(join(root, "node_modules"), join(extensionRoot, "node_modules"));
}

/** Prepare an isolated home and a PATH with Node but no Git for the real CLI. */
export async function prepareNoGitCli(workspace: string): Promise<void> {
  const bin = join(workspace, "bin");
  await mkdir(bin);
  await symlink(process.execPath, join(bin, "node"));
  await mkdir(join(workspace, "home"));
}

/** Invoke the pinned CLI in a non-git workspace with the test's original timeout. */
export function noGitCli(workspace: string, pmRoot: string, timeout: number) {
  return (args: string[]) => spawnSync(process.execPath, [
    join(root, "node_modules/@unbrained/pm-cli/dist/cli.js"), "--pm-path", pmRoot, ...args,
  ], {
    cwd: workspace,
    env: { ...process.env, PATH: join(workspace, "bin"), GIT_CEILING_DIRECTORIES: dirname(workspace), HOME: join(workspace, "home") },
    encoding: "utf8",
    timeout: testTime(timeout),
  });
}
