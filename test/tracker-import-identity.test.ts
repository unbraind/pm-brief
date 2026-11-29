import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { cpSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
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
  const paths = [".gitignore", ".agents/pm/settings.json", ".agents/pm/schema"];
  for (const [folder, id] of records) {
    paths.push(`.agents/pm/${folder}/${id}.toon`, `.agents/pm/history/${id}.jsonl`);
  }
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
  assert.deepEqual(await preview(), plan);
  assert.equal(git("status", "--porcelain"), "");

  const imported = await runImport(repo, pmRoot, options, source);
  assert.ok("imported" in imported && "gate" in imported);
  assert.deepEqual([imported.gate?.verdict, imported.imported, imported.updated], ["pass", 1, 0]);
  const snapshot = await readGithubOwnershipSnapshot(pmRoot, [repo]);
  const owners = [...(snapshot.claimants.get(key)?.keys() ?? [])];
  assert.equal(owners.length, 1);
  const mirror = owners[0];
  assert.equal(snapshot.byId.get(mirror)?.author, "pm-github");
  const added = [`.agents/pm/history/${mirror}.jsonl`, `.agents/pm/issues/${mirror}.toon`];
  assert.deepEqual(git("ls-files", "--others", "--exclude-standard").split("\n").sort(), added);
  git("add", "--", ...added);

  const replay = await runImport(repo, pmRoot, options, source);
  assert.ok("imported" in replay && "gate" in replay);
  assert.deepEqual([replay.gate?.verdict, replay.imported, replay.updated], ["pass", 0, 0]);
  assert.equal(git("diff", "--name-only"), "");
  assert.equal(git("ls-files", "--others", "--exclude-standard"), "");
  for (const [folder, id] of records) {
    for (const path of [`${folder}/${id}.toon`, `history/${id}.jsonl`]) {
      assert.deepEqual(readFileSync(join(pmRoot, path)), readFileSync(join(root, ".agents/pm", path)), path);
    }
  }
});

test("two explicit owners without reference tags refuse gated planning before any write", async t => {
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
  const before = owners.map(id => readFileSync(join(pmRoot, "history", id + ".jsonl")));
  for (const dryRun of [true, false]) {
    await assert.rejects(runImport(repo, pmRoot, { ...options, dryRun }, source), {
      code: "github_import_owner_conflict", expected: key,
    });
  }
  const snapshot = await readGithubOwnershipSnapshot(pmRoot, [repo]);
  assert.deepEqual([...snapshot.byId.keys()].sort(), owners.slice().sort());
  assert.deepEqual(owners.map(id => readFileSync(join(pmRoot, "history", id + ".jsonl"))), before);
});
