import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import test from "node:test";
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
    assertFilesUnchanged(pmRoot, before, dryRun ? "Rejected preview" : "Rejected apply");
  }
}

test("the complete tracker has unique owners and retains both PR 192 delivery references", async () => {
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
  const cwd = mkdtempSync(join(tmpdir(), "brief-delivery-"));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const pmRoot = join(cwd, ".agents/pm");
  const recordPaths = records.flatMap(([folder, id]) => [`${folder}/${id}.toon`, `history/${id}.jsonl`]);
  const paths = [".gitignore", ".agents/pm/settings.json", ".agents/pm/schema",
    ...recordPaths.map(path => `.agents/pm/${path}`)];
  const before = readFiles(join(root, ".agents/pm"), recordPaths);
  for (const path of paths) cpSync(join(root, path), join(cwd, path), { recursive: true });

  const git = (...args: string[]) => execFileSync("git", args, { cwd, encoding: "utf8" }).trim();
  git("init", "--quiet");
  git("add", "--", ...paths);
  git("-c", "user.name=unbrained", "-c", "user.email=1153461+unbraind@users.noreply.github.com", "commit", "--no-gpg-sign", "-qm", "Delivery records");

  const preview = () => runImport(repo, pmRoot, { ...options, dryRun: true }, source);
  const plan = await preview();
  assert.ok("wouldImport" in plan && "gate" in plan);
  assert.equal(plan.gate?.idempotency?.new_entries, 1);
  assert.deepEqual([plan.wouldImport, plan.wouldUpdate], [1, 0]);
  assertFilesUnchanged(pmRoot, before, "First preview");
  assert.equal(git("status", "--porcelain"), "");
  assert.deepEqual(await preview(), plan);
  assertFilesUnchanged(pmRoot, before, "Repeat preview");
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
  const beforeReplay = readFiles(pmRoot, [...recordPaths, ...mirrorPaths]);
  git("add", "--", ...added);

  const replay = await runImport(repo, pmRoot, options, source);
  assert.ok("imported" in replay && "gate" in replay);
  assert.deepEqual([replay.gate?.verdict, replay.imported, replay.updated], ["pass", 0, 0]);
  assertFilesUnchanged(pmRoot, beforeReplay, "Replay");
  assert.equal(git("diff", "--name-only"), "");
  assert.equal(git("ls-files", "--others", "--exclude-standard"), "");
});

test("two explicit owners without reference tags refuse gated preview and apply before any write", async t => {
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
  const paths = owners.flatMap(id => [`tasks/${id}.toon`, `history/${id}.jsonl`]);
  const before = readFiles(pmRoot, paths);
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
  const before = readFiles(pmRoot, paths);
  for (const [path, bytes] of before) {
    const changed = Buffer.concat([bytes, Buffer.from("\n")]);
    for (const affectedPreview of [true, false]) {
      const phase = affectedPreview ? "preview" : "apply";
      const attempts: boolean[] = [];
      await assert.rejects(assertRefusalsPreserveFiles(pmRoot, before, async dryRun => {
        attempts.push(dryRun);
        // A second attempt could restore an earlier write. A final-only check would miss it.
        writeFileSync(join(pmRoot, path), dryRun === affectedPreview ? changed : bytes);
        throw Object.assign(new Error("Fixture conflict"), { code: "github_import_owner_conflict", expected: key });
      }), { name: "AssertionError", message: `Rejected ${phase} changed ${path}` });
      assert.deepEqual(attempts, affectedPreview ? [true] : [true, false]);
      writeFileSync(join(pmRoot, path), bytes);
    }
  }
});
