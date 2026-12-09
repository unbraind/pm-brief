import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { devNull, tmpdir } from "node:os";
import { join, resolve } from "node:path";
import test, { type TestContext } from "node:test";
import { PmClient } from "@unbrained/pm-cli/sdk";
import { type GhIssue, parseImportOptions, runImport } from "pm-github";
import { githubOwnedIdentityKeys, readGithubOwnershipSnapshot } from "pm-github/dist/import-ownership.js";

process.env.PM_TELEMETRY_DISABLED = "1";
process.env.PM_SENTRY_DISABLED = "1";

const root = resolve(import.meta.dirname, "..");
const repo = "unbraind/pm-brief";
const key = `${repo}#192`;
const records = [
  ["chores", "pm-brief-3y2c"],
  ["issues", "pm-brief-yanp"],
] as const;

const delivery: GhIssue = {
  number: 192, title: "Update the pm toolchain", body: "", state: "closed",
  labels: [], assignee: null, milestone: null, pull_request: {},
  html_url: `https://github.com/${repo}/pull/192`,
  created_at: "2026-10-28T21:26:04Z", updated_at: "2026-11-03T14:51:55Z", closed_at: "2026-11-03T14:51:52Z",
};
// Include the delivery PR explicitly so the gate must choose an owner for its number.
const options = parseImportOptions({ state: "all", includePrs: true, atomic: true, gate: true });
const source = { resolveToken: () => undefined, fetchIssues: async () => [delivery], fetchIssueTimeline: async () => [] };

const fixtureGitConfig = { GIT_CONFIG_GLOBAL: devNull, GIT_CONFIG_NOSYSTEM: "1" };

/** Strip Git location, configuration, hooks and other overrides inherited from the caller. */
function fixtureGitEnvironment(base: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const env = Object.fromEntries(Object.entries(base).filter(([name]) => !/^GIT_/i.test(name)));
  return { ...env, ...fixtureGitConfig };
}

/** Scope fixture Git state to this serial test, including Git subprocesses started by the importer and SDK. */
function isolateFixtureGit(t: TestContext): void {
  const original = Object.entries(process.env).filter(([name]) => /^GIT_/i.test(name));
  t.after(() => {
    for (const name of Object.keys(process.env)) {
      if (/^GIT_/i.test(name)) delete process.env[name];
    }
    for (const [name, value] of original) process.env[name] = value;
  });
  for (const [name] of original) delete process.env[name];
  Object.assign(process.env, fixtureGitConfig);
}

// Match the tracker runtime directories ignored by the repository. The native
// records, history, relationships and configuration all remain in scope.
const runtimeFolders = new Set(["locks", "runtime", "search", "transactions"]);

/** Enumerate durable tracker files even when no item links to them. */
function trackerFilePaths(pmRoot: string, folder = ""): string[] {
  return readdirSync(join(pmRoot, folder), { withFileTypes: true }).flatMap(entry => {
    const path = folder ? `${folder}/${entry.name}` : entry.name;
    if (!entry.isDirectory()) return [path];
    return !folder && runtimeFolders.has(entry.name) ? [] : trackerFilePaths(pmRoot, path);
  }).sort();
}

/** Read every supplied durable tracker file before the operation under test. */
function readFiles(pmRoot: string, paths: readonly string[]): ReadonlyMap<string, Buffer> {
  return new Map(paths.map(path => [path, readFileSync(join(pmRoot, path))]));
}

/** Require the same bytes even if a writer bypasses history or Git normalizes the file. */
function assertFilesUnchanged(pmRoot: string, before: ReadonlyMap<string, Buffer>, operation: string): void {
  for (const [path, bytes] of before) {
    assert.ok(readFileSync(join(pmRoot, path)).equals(bytes), `${operation} changed ${path}`);
  }
}

/** Check both the file inventory and contents at a boundary that promises no writes. */
function assertTrackerUnchanged(pmRoot: string, before: ReadonlyMap<string, Buffer>, operation: string): void {
  assert.deepEqual(trackerFilePaths(pmRoot), [...before.keys()], `${operation} changed the durable tracker file inventory`);
  assertFilesUnchanged(pmRoot, before, operation);
}

/** Check preservation at each refusal so a later attempt cannot hide an earlier write. */
async function assertRefusalsPreserveFiles(
  pmRoot: string,
  before: ReadonlyMap<string, Buffer>,
  attempt: (dryRun: boolean) => Promise<unknown>,
): Promise<void> {
  for (const dryRun of [true, false]) {
    await assert.rejects(() => attempt(dryRun), {
      code: "github_import_owner_conflict", expected: key,
    });
    assertTrackerUnchanged(pmRoot, before, dryRun ? "Rejected preview" : "Rejected apply");
  }
}

/** Instrument a simulated write to verify which rejected phase the file oracle saw. */
async function assertRejectedMutation(
  pmRoot: string, before: ReturnType<typeof readFiles>, affectedPreview: boolean,
  key: string, mutate: (dryRun: boolean) => void, message: string | RegExp,
): Promise<void> {
  const attempts: boolean[] = [];
  await assert.rejects(assertRefusalsPreserveFiles(pmRoot, before, async dryRun => {
    attempts.push(dryRun);
    mutate(dryRun);
    throw Object.assign(new Error("Fixture conflict"), { code: "github_import_owner_conflict", expected: key });
  }), { name: "AssertionError", message });
  assert.deepEqual(attempts, affectedPreview ? [true] : [true, false]);
}

test("the complete tracker has unique owners and retains both PR 192 delivery references", async t => {
  isolateFixtureGit(t);
  const snapshot = await readGithubOwnershipSnapshot(join(root, ".agents/pm"), [repo]);
  for (const item of snapshot.items) githubOwnedIdentityKeys(item, snapshot);

  for (const [, id] of records) {
    const item = snapshot.byId.get(id);
    assert.ok(item, id);
    assert.equal(item.status, "closed");
    assert.ok(item.tags?.includes(`gh:${key}`));
    assert.match(String(item.resolution), /merged in #192\b/i);
    assert.ok(!snapshot.claimants.get(key)?.has(id), `${id} claims its delivery PR`);
  }
  assert.ok(snapshot.byId.get("pm-brief-yanp")?.tags?.includes(`gh:${repo}#193`));
});

test("gated planning and replay preserve both records and their complete histories", async t => {
  isolateFixtureGit(t);
  const cwd = mkdtempSync(join(tmpdir(), "brief-delivery-"));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const pmRoot = join(cwd, ".agents/pm");
  const recordPaths = records.flatMap(([folder, id]) => [`${folder}/${id}.toon`, `history/${id}.jsonl`]);
  const paths = [".gitignore", ".agents/pm/settings.json", ".agents/pm/schema",
    ...recordPaths.map(path => `.agents/pm/${path}`)];
  for (const path of paths) cpSync(join(root, path), join(cwd, path), { recursive: true });

  const git = (...args: string[]) => execFileSync("git", args, { cwd, encoding: "utf8" }).trim();
  git("init", "--quiet");
  git("add", "--", ...paths);
  git("-c", "user.name=unbrained", "-c", "user.email=1153461+unbraind@users.noreply.github.com", "commit", "--no-gpg-sign", "-qm", "Delivery records");
  assertFilesUnchanged(pmRoot, readFiles(join(root, ".agents/pm"), recordPaths), "Fixture setup");
  const before = readFiles(pmRoot, trackerFilePaths(pmRoot));

  const preview = () => runImport(repo, pmRoot, { ...options, dryRun: true }, source);
  const plan = await preview();
  assert.ok("wouldImport" in plan && "gate" in plan);
  assert.equal(plan.gate?.idempotency?.new_entries, 1);
  assert.deepEqual([plan.wouldImport, plan.wouldUpdate], [1, 0]);
  assertTrackerUnchanged(pmRoot, before, "First preview");
  assert.equal(git("status", "--porcelain"), "");
  assert.deepEqual(await preview(), plan);
  assertTrackerUnchanged(pmRoot, before, "Repeat preview");
  assert.equal(git("status", "--porcelain"), "");

  const imported = await runImport(repo, pmRoot, options, source);
  assert.ok("imported" in imported && "gate" in imported);
  assert.deepEqual([imported.gate?.verdict, imported.imported, imported.updated], ["pass", 1, 0]);
  const snapshot = await readGithubOwnershipSnapshot(pmRoot, [repo]);
  const owners = [...(snapshot.claimants.get(key)?.keys() ?? [])];
  assert.equal(owners.length, 1);
  const mirror = owners[0];
  assert.equal(snapshot.byId.get(mirror)?.author, "pm-github");
  const mirrorPaths = [`history/${mirror}.jsonl`, `issues/${mirror}.toon`];
  const added = mirrorPaths.map(path => `.agents/pm/${path}`);
  assertFilesUnchanged(pmRoot, before, "First apply");
  assert.equal(git("diff", "HEAD", "--name-only"), "");
  assert.deepEqual(git("ls-files", "--others", "--exclude-standard").split("\n").sort(), added);
  const afterApplyPaths = trackerFilePaths(pmRoot);
  assert.deepEqual(afterApplyPaths, [...before.keys(), ...mirrorPaths].sort());
  const beforeReplay = readFiles(pmRoot, afterApplyPaths);
  git("add", "--", ...added);

  const replay = await runImport(repo, pmRoot, options, source);
  assert.ok("imported" in replay && "gate" in replay);
  assert.deepEqual([replay.gate?.verdict, replay.imported, replay.updated], ["pass", 0, 0]);
  assertTrackerUnchanged(pmRoot, beforeReplay, "Replay");
  assert.equal(git("diff", "--name-only"), "");
  assert.equal(git("ls-files", "--others", "--exclude-standard"), "");
});

test("two explicit owners without reference tags refuse gated preview and apply before any write", async t => {
  isolateFixtureGit(t);
  const cwd = mkdtempSync(join(tmpdir(), "brief-duplicate-"));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const pmRoot = join(cwd, ".agents/pm");
  const client = new PmClient({ cwd, pmRoot, noExtensions: true, author: "fixture" });
  await client.init("fixture", { defaults: true, agentGuidance: "skip", mergeFence: false });
  await client.schemaAddField("github_url", { type: "string" });
  const fields = { githubUrl: delivery.html_url };
  const owners: string[] = [];
  for (const title of ["First explicit owner", "Second explicit owner"]) {
    const { item } = await client.create({ type: "Task", title, ...fields });
    owners.push(item.id);
  }
  const before = readFiles(pmRoot, trackerFilePaths(pmRoot));
  await assertRefusalsPreserveFiles(pmRoot, before, dryRun =>
    runImport(repo, pmRoot, { ...options, dryRun }, source));
  const snapshot = await readGithubOwnershipSnapshot(pmRoot, [repo]);
  assert.deepEqual([...snapshot.byId.keys()].sort(), owners.slice().sort());
});

test("preservation checks catch item-only and history-only writes at either refusal", async t => {
  const pmRoot = mkdtempSync(join(tmpdir(), "brief-refusal-preservation-"));
  t.after(() => rmSync(pmRoot, { recursive: true, force: true }));
  const [folder, id] = records[0];
  const paths = [`${folder}/${id}.toon`, `history/${id}.jsonl`];
  for (const directory of [folder, "history"]) mkdirSync(join(pmRoot, directory));
  for (const path of paths) cpSync(join(root, ".agents/pm", path), join(pmRoot, path));
  const before = readFiles(pmRoot, trackerFilePaths(pmRoot));
  for (const [path, bytes] of before) {
    const changed = Buffer.concat([bytes, Buffer.from("\n")]);
    for (const affectedPreview of [true, false]) {
      const phase = affectedPreview ? "preview" : "apply";
      await assertRejectedMutation(pmRoot, before, affectedPreview, key, dryRun => {
        // A second attempt could restore an earlier write. A final-only check would miss it.
        writeFileSync(join(pmRoot, path), dryRun === affectedPreview ? changed : bytes);
      }, `Rejected ${phase} changed ${path}`);
      writeFileSync(join(pmRoot, path), bytes);
    }
  }
});

test("the gated import fixture preserves the caller's Git branch, index and config", t => {
  const caller = mkdtempSync(join(tmpdir(), "brief-git-caller-"));
  t.after(() => rmSync(caller, { recursive: true, force: true }));
  const env = fixtureGitEnvironment(process.env);
  const git = (...args: string[]) => execFileSync("git", args, { cwd: caller, env, encoding: "utf8" }).trim();
  git("init", "--quiet");
  writeFileSync(join(caller, "caller.txt"), "Original caller data\n");
  git("add", "caller.txt");
  git("-c", "user.name=unbrained", "-c", "user.email=1153461+unbraind@users.noreply.github.com", "commit", "--no-gpg-sign", "-qm", "Caller baseline");
  writeFileSync(join(caller, "caller.txt"), "Staged caller data\n");
  git("add", "caller.txt");
  const head = git("rev-parse", "HEAD");
  const before = readFiles(caller, [".git/HEAD", ".git/index", ".git/config", "caller.txt"]);

  const overrides = [
    { GIT_DIR: join(caller, ".git"), GIT_INDEX_FILE: join(caller, ".git", "index") },
    { GIT_WORK_TREE: caller },
    { GIT_CONFIG_COUNT: "1", GIT_CONFIG_KEY_0: "core.bare", GIT_CONFIG_VALUE_0: "true" },
  ];
  for (const override of overrides) {
    const childEnv: NodeJS.ProcessEnv = { ...env, ...override };
    // Start a fresh Node test runner rather than reusing the parent's test worker context.
    delete childEnv.NODE_TEST_CONTEXT;
    const result = spawnSync("node", [
      "--test", "--test-reporter=tap", "--test-name-pattern=^gated planning and replay preserve both records",
      resolve(root, "test/tracker-import-identity.test.ts"),
    ], { cwd: caller, env: childEnv, encoding: "utf8", timeout: 60_000 });

    assert.equal(git("rev-parse", "HEAD"), head, "the caller branch must keep its original head");
    assertFilesUnchanged(caller, before, "Import fixture");
    assert.ifError(result.error);
    assert.equal(result.status, 0, result.stdout + result.stderr);
    assert.match(result.stdout, /gated planning and replay preserve both records/);
  }
});

test("preservation checks catch added or removed durable files at either refusal", async t => {
  const pmRoot = mkdtempSync(join(tmpdir(), "brief-refusal-inventory-"));
  t.after(() => rmSync(pmRoot, { recursive: true, force: true }));
  const [folder, id] = records[0];
  const item = `${folder}/${id}.toon`;
  const history = `history/${id}.jsonl`;
  for (const directory of [folder, "history"]) mkdirSync(join(pmRoot, directory));
  for (const path of [item, history]) cpSync(join(root, ".agents/pm", path), join(pmRoot, path));
  const before = readFiles(pmRoot, trackerFilePaths(pmRoot));
  const orphan = join(pmRoot, "history", "pm-brief-orphan.jsonl");
  const extra = join(pmRoot, folder, "pm-brief-orphan.toon");
  const mutations = [
    () => cpSync(join(pmRoot, history), orphan),
    () => cpSync(join(pmRoot, item), extra),
    () => rmSync(join(pmRoot, history)),
    () => rmSync(join(pmRoot, item)),
  ];
  for (const mutate of mutations) {
    for (const affectedPreview of [true, false]) {
      const phase = affectedPreview ? "preview" : "apply";
      await assertRejectedMutation(pmRoot, before, affectedPreview, key, dryRun => {
        if (dryRun === affectedPreview) mutate();
      }, new RegExp(`^Rejected ${phase} changed the durable tracker file inventory`));
      for (const path of [orphan, extra]) rmSync(path, { force: true });
      for (const [path, bytes] of before) writeFileSync(join(pmRoot, path), bytes);
    }
  }
});
