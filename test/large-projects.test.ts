import assert from "node:assert/strict";
import fsPromises, { mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import test, { type TestContext } from "node:test";
import { PmClient, createExtensionCommandSdk, listAllComplete, runWithActiveExtensions, scanMutationSecrets } from "@unbrained/pm-cli/sdk";
import { runRegisteredCommandForTest } from "@unbrained/pm-cli/sdk/testing";
import {
  buildBrief, collectGovernanceSignals, findItemSecrets, governanceIsEmpty, renderAgentPrompt, renderMarkdownBrief, renderMarkdownGovernance,
  renderSlackBrief, renderTextGovernance, readNextOrderedIds, type DuplicateSweepSummary, type PmItem, readPmItems,
} from "../index.ts";
import { activateBrief } from "./support/brief-activation.ts";
import { installBriefFixture, nativeWorkspace, noGitCli, prepareNoGitCli } from "./support/native-workspace.ts";

/** Write many items as copies of one real item file; creating them through pm would take minutes. */
async function fillWorkspace(t: TestContext, count: number, title: (index: number) => string, isClosed: (index: number) => boolean) {
  const fixture = await nativeWorkspace(t, "brief-large-", "large");
  const { item } = await fixture.client.create({ title: "Original title", type: "Task", description: "A task", priority: "2" });
  const folder = join(fixture.pmRoot, "tasks");
  const original = await readFile(join(folder, `${item.id}.toon`), "utf8");
  assert.match(original, /^status: open$/m);
  await Promise.all(Array.from({ length: count }, (_, index) => {
    const id = `${item.id}${String(index).padStart(4, "0")}`;
    const copy = original.replaceAll(item.id, id).replaceAll("Original title", title(index));
    return writeFile(join(folder, `${id}.toon`), isClosed(index) ? copy.replace(/^status: open$/m, "status: closed") : copy);
  }));
  assert.equal((await readdir(folder)).length, count + 1);
  return fixture;
}

/** Run a registered command without the client of a host, as in a pm that passes none. */
async function runBrief(pmRoot: string, command: string, options: Record<string, unknown>): Promise<string> {
  const { commands } = await activateBrief();
  const { result } = await runRegisteredCommandForTest(commands, { command, options, pmRoot });
  return (result as { output: string }).output;
}

test("brief governance reuses its certified items for duplicate analysis and fallback", async t => {
  const { pmRoot } = await fillWorkspace(t, 1_500, index => index < 2 ? "Repair the watering can" : `Plant row number ${index}`, index => index >= 2);
  const { commands } = await activateBrief();
  const directories = t.mock.method(fsPromises, "readdir");
  const { result } = await runRegisteredCommandForTest(commands, {
    command: "brief", options: { format: "json", dependencyOrder: true }, pmRoot,
    sdk: createExtensionCommandSdk(pmRoot, new PmClient({ pmRoot })),
  });
  const brief = JSON.parse((result as { output: string }).output) as ReturnType<typeof buildBrief>;
  assert.equal(brief.workspace.itemCount, 1_501);
  assert.equal(brief.governance?.duplicateClustersTotal, 1);
  assert.deepEqual(brief.governance?.notChecked, ["duplicates of finished items (too many items for one search)"]);
  const taskReads = directories.mock.calls.filter(({ arguments: [path] }) => path === join(pmRoot, "tasks"));
  assert.equal(taskReads.length, 2);
});

test("a cluster with many members names the oldest five and says how many are left", async (t) => {
  const { pmRoot, client } = await fillWorkspace(t, 8, () => "Water the plants", () => false);
  const items = (await client.listAllComplete()).items as PmItem[];
  // The last id is the oldest item, so the order by age differs from the order by id.
  const oldest = items.map(({ id }) => id).sort().at(-1)!;
  const dated = items.map((item) => ({ ...item, created_at: item.id === oldest ? "2026-01-01T00:00:00.000Z" : "2026-02-01T00:00:00.000Z" }));
  const summary = await collectGovernanceSignals(dated, { pmRoot });
  const [cluster] = summary.duplicateClusters;
  assert.equal(cluster?.items.length, 5);
  assert.equal(cluster.itemsTotal, 8);
  assert.equal(cluster.items[0]?.id, oldest);
  const commands = cluster.remediation.split(" && ");
  assert.equal(commands.length, 4);
  assert.ok(commands.every((command) => command.endsWith(`--dep id=${oldest},kind=related`)));
  assert.match(renderTextGovernance(summary), /^ {4}\+3 more$/m);
  assert.match(renderMarkdownGovernance(summary), /^ {2}- \+3 more$/m);
  assert.match(await runBrief(pmRoot, "brief prompt", {}), /, \+3 more$/m);
});

test("members without a date come after the dated ones, and the oldest is always named", async (t) => {
  const { pmRoot, client } = await fillWorkspace(t, 8, () => "Water the plants", () => false);
  const ids = (await client.listAllComplete()).items.filter(({ title }) => title === "Water the plants").map(({ id }) => id).sort();
  const summary = await collectGovernanceSignals([
    { id: ids[7]!, created_at: "2026-01-01T00:00:00Z" }, { id: ids[6]!, created_at: "2026-01-02T00:00:00Z" }, { id: ids[0]!, created_at: "no date" },
  ], { pmRoot });
  assert.deepEqual(summary.duplicateClusters[0]?.items.map(({ id }) => id), [ids[7], ids[6], ids[0], ids[1], ids[2]]);
});

test("a cluster with five members names all of them, without a total", async (t) => {
  const { pmRoot } = await fillWorkspace(t, 5, () => "Water the plants", () => false);
  const { duplicateClusters: [cluster] } = await collectGovernanceSignals([], { pmRoot });
  assert.equal(cluster?.items.length, 5);
  assert.equal(cluster.itemsTotal, undefined);
});

test("a project too large for one duplicate search still compares its unfinished work, and says what it left out", async (t) => {
  const { pmRoot } = await fillWorkspace(t, 1_500, (index) => index < 2 ? "Repair the watering can" : `Plant row number ${index}`, (index) => index >= 2);
  const summary = await collectGovernanceSignals([], { pmRoot });
  assert.equal(summary.duplicateClustersTotal, 1);
  assert.deepEqual(summary.duplicateClusters[0]?.items.map(({ title }) => title), ["Repair the watering can", "Repair the watering can"]);
  assert.deepEqual(summary.notChecked, ["duplicates of finished items (too many items for one search)"]);
});

test("a check that did not run is named in every format, also without a finding", async () => {
  const item = { id: "pm-a", title: "Water the plants", type: "Task", status: "open" };
  const governance = await collectGovernanceSignals([item], { pmRoot: "/no/such/place" });
  assert.deepEqual(governance.notChecked, ["duplicates (tracker_root_missing)"], "the reason holds no path of this machine");
  assert.equal(governanceIsEmpty(governance), false);
  assert.equal(governanceIsEmpty({ ...governance, notChecked: undefined }), true);
  const line = /^Not checked: duplicates \(tracker_root_missing\)$/m;
  assert.match(renderTextGovernance(governance), line);
  assert.match(renderMarkdownGovernance(governance), line);
  const brief = buildBrief([item], { governance });
  assert.match(renderMarkdownBrief(brief), line);
  assert.match(renderSlackBrief(brief), line);
  assert.match(renderAgentPrompt(brief), /^- not checked: duplicates \(tracker_root_missing\)$/m);
});

test("the secret check sees names, lists and nested texts, and reports the field", async (t) => {
  const { pmRoot } = await nativeWorkspace(t, "brief-secrets-", "secrets");
  const value = "a1B2c3D4e5F6g7H8i9J0";
  const token = `ghp_${"a1B2".repeat(9)}`;
  const { secretFindings } = await collectGovernanceSignals([
    { id: "pm-plain", title: "A plain title", description: value },
    { id: "pm-named", title: "Named", password: value } as PmItem,
    { id: "pm-list", title: "List", tags: ["garden", token] },
    { id: "pm-deep", title: "Deep", comments: [{ text: "fine" }, { text: `Use ${token}` }] } as PmItem,
  ], { pmRoot });
  assert.deepEqual(secretFindings.map(({ itemId, field, rule }) => [itemId, field, rule]), [
    ["pm-named", "password", "password_assignment"],
    ["pm-list", "tags", "github_token"],
    ["pm-deep", "comments.text", "github_token"],
  ]);
  assert.doesNotMatch(JSON.stringify(secretFindings), new RegExp(`${token}|${value}`));
});

test("the quick secret check finds an item exactly when the full scan of the SDK does", () => {
  const value = "a1B2c3D4e5F6g7H8i9J0";
  const token = `ghp_${"a1B2".repeat(9)}`;
  const names = ["title", "password", "api_key", "dbPassword", "private_key", "sessionToken", "_password-token", "API-KEY", "pwd", "dbPassPhrase", "_authToken", "note", token, "tags", "0", "body", "text"];
  const values = [value, "sk_live_abcdefghijklmnop", token, `first\n${token}`, `say "token": "${value}"`, "plain words", "", 1234567890123, 7, true, null, [], {}];
  let seed = 11;
  const pick = <T,>(list: readonly T[]): T => list[(seed = (seed * 48_271) % 2_147_483_647) % list.length]!;
  const build = (depth: number): unknown => {
    const kind = depth === 0 ? "value" : pick(["value", "list", "object"]);
    if (kind === "value") return pick(values);
    const size = pick([1, 2]);
    if (kind === "list") return Array.from({ length: size }, () => build(depth - 1));
    return Object.fromEntries(Array.from({ length: size }, () => [pick(names), build(depth - 1)]));
  };
  let found = 0;
  for (let round = 0; round < 3_000; round++) {
    const item = { id: "pm-a", [pick(names)]: build(3) };
    const expected = scanMutationSecrets(item);
    assert.deepEqual(findItemSecrets(item), expected, JSON.stringify(item));
    if (expected.length > 0) found++;
  }
  assert.ok(found > 500 && found < 2_800, `both outcomes must occur (${found} with a finding)`);
});

test("the brief keeps items whose type comes from another package", async (t) => {
  const { workspace, pmRoot } = await nativeWorkspace(t, "brief-types-", "types");
  await installBriefFixture(pmRoot);
  const extension = join(pmRoot, "extensions/garden");
  await mkdir(extension, { recursive: true });
  await writeFile(join(extension, "manifest.json"), JSON.stringify({ name: "garden", version: "1.0.0", entry: "index.js", capabilities: ["schema"] }));
  await writeFile(join(extension, "package.json"), JSON.stringify({ name: "garden", version: "1.0.0", type: "module" }));
  await writeFile(join(extension, "index.js"), 'export default { activate(api) { api.registerItemTypes([{ name: "Plant", folder: "plants", command_option_policies: [{ command: "update", option: "author", required: true }] }]); } };\n');
  await prepareNoGitCli(workspace);
  const pm = noGitCli(workspace, pmRoot, 60_000);
  const run = (...args: string[]): string => {
    const { status, stdout, stderr } = pm(args);
    assert.equal(status, 0, stderr);
    return stdout;
  };
  const created = JSON.parse(run("create", "--type", "Plant", "--title", "Tomato by the window", "--description", "Needs water", "--priority", "0", "--json")) as { id?: string; item?: { id: string } };
  const id = created.item?.id ?? created.id!;
  const brief = JSON.parse(run("brief", "--json")) as { nextItems?: Array<{ id: string; type: string }> };
  assert.match(JSON.stringify(brief), new RegExp(id));
  const action = JSON.parse(run("--json", "brief", "action", "start-task", id)) as {
    checklist: Array<{ key: string; state: string }>; refusals: Array<{ capability: string }>;
  };
  assert.equal(action.checklist.find(row => row.key === "option:author")?.state, "missing");
  assert.equal(action.refusals.some(row => row.capability === "type-options"), false);
  const governance = JSON.parse(run("brief", "governance", "--format", "json")) as { storageFindings: Array<{ kind: string; id: string }>; notChecked?: string[] };
  assert.deepEqual([governance.storageFindings, governance.notChecked], [[], undefined], "a sound item of a package type is no storage finding");
  // A damaged one is.
  const { items } = await runWithActiveExtensions({ path: pmRoot }, () => listAllComplete({ includeBody: true }, { pmRoot }));
  const file = join(pmRoot, "plants", `${id}.toon`), sound = await readFile(file, "utf8");
  await writeFile(file, "id: [broken");
  const damaged = await runWithActiveExtensions({ path: pmRoot }, () => collectGovernanceSignals(items, { pmRoot }));
  assert.deepEqual(damaged.storageFindings.map(({ kind, id: item }) => [kind, item]), [["unreadable_item_file", id]]);
  await writeFile(file, sound);
  // Without a client from the host, the package finds the type on its own.
  assert.match(await runBrief(pmRoot, "brief next", { format: "json" }), new RegExp(id));
});

test("work in progress that somebody holds is not stale, abandoned work is", async (t) => {
  const { pmRoot, client } = await nativeWorkspace(t, "brief-stale-", "stale");
  const [held, abandoned] = [await client.create({ title: "Held", type: "Task" }), await client.create({ title: "Abandoned", type: "Task" })].map(({ item }) => item.id);
  for (const id of [held, abandoned]) await client.update(id, { status: "in_progress" });
  await client.claim(held);
  const items = readPmItems(pmRoot);
  assert.ok(items.find(({ id }) => id === held)?.assignee);
  const generatedAt = new Date(Date.now() + 48 * 3_600_000).toISOString();
  const { staleInProgress, staleInProgressTotal } = await collectGovernanceSignals(items, { pmRoot, staleHours: 24, generatedAt });
  assert.deepEqual([staleInProgress.map(({ id }) => id), staleInProgressTotal], [[abandoned], 1]);
});

test("the order of the next work comes from pm, and from the brief itself when pm cannot answer", async (t) => {
  const { pmRoot, client } = await nativeWorkspace(t, "brief-order-", "order");
  const ids: string[] = [];
  for (const priority of ["3", "0", "1"]) ids.push((await client.create({ title: `Priority ${priority}`, type: "Task", description: "Ordered", priority })).item.id);
  const [third, first, second] = ids;
  assert.deepEqual(readNextOrderedIds(pmRoot, { limit: 10 }), [first, second, third]);
  const { commands } = await activateBrief();
  const next = async (refuses: boolean) => {
    const host = new PmClient({ pmRoot, noExtensions: true });
    if (refuses) host.next = () => Promise.reject(new Error("no order today"));
    const { result } = await runRegisteredCommandForTest(commands, {
      command: "brief next", options: { format: "json" }, pmRoot, sdk: createExtensionCommandSdk(pmRoot, host),
    });
    return (JSON.parse((result as { output: string }).output) as { next: Array<{ id: string }> }).next.map(({ id }) => id);
  };
  assert.deepEqual(await next(false), [first, second, third]);
  assert.deepEqual(await next(true), [first, second, third]);
});

test("the duplicate search compares a filtered item with every other one, in a small and in a too large project", async (t) => {
  for (const count of [40, 1_500]) {
    const { pmRoot, client } = await fillWorkspace(t, count, (index) => index < 25 ? "Repair the watering can" : `Plant row number ${index}`, (index) => index > 0);
    const { items } = await client.listAllComplete();
    const [open] = items.filter(({ title, status }) => status === "open" && title === "Repair the watering can");
    const report = JSON.parse(await runBrief(pmRoot, "brief duplicates", { format: "json", status: "open", limit: "100" })) as DuplicateSweepSummary;
    assert.equal(report.scanned, 2, "the open copy and the original item");
    // One pass finds all 24 closed copies; a search per item stops at 20.
    assert.equal(report.total, count === 40 ? 24 : 20);
    assert.ok(report.pairs.every((pair) => pair.items.some(({ id }) => id === open!.id) && pair.reason === "exact_title" && pair.score === 1));
  }
});

test("more clusters than the SDK returns hide no pair of a filtered item, and the brief says that it stopped", async (t) => {
  const { pmRoot } = await fillWorkspace(t, 2_034, (index) => index < 25 ? "Repair the watering can" : `Word${index >> 1} text${index >> 1}`, (index) => index > 0 && index < 2_030);
  const report = JSON.parse(await runBrief(pmRoot, "brief duplicates", { format: "json", status: "open" })) as DuplicateSweepSummary;
  // The first cluster has 24 pairs with the open item; a search for one item stops at 20.
  assert.deepEqual([report.scanned, report.total], [6, 26]);
  const { duplicateClustersTotal, notChecked } = await collectGovernanceSignals([], { pmRoot });
  assert.equal(duplicateClustersTotal, 1_000);
  assert.deepEqual(notChecked, ["duplicates after the first 1000 clusters, if there are more"]);
});

test("a filter that leaves no item starts no search", async (t) => {
  const { commands } = await activateBrief();
  const { client } = await nativeWorkspace(t, "brief-none-", "none");
  const pmRoot = "/no/such/place";
  // The search itself would fail here, because the place does not exist.
  const { result } = await runRegisteredCommandForTest(commands, {
    command: "brief duplicates", options: { since: "2999-01-01", format: "json" }, pmRoot, sdk: createExtensionCommandSdk(pmRoot, client),
  });
  const report = JSON.parse((result as { output: string }).output) as DuplicateSweepSummary;
  assert.deepEqual([report.scanned, report.total], [0, 0]);
});

test("a duplicate search passes on every other error", async (t) => {
  const { commands } = await activateBrief();
  const { client } = await nativeWorkspace(t, "brief-gone-", "gone");
  await client.create({ title: "One item", type: "Task", description: "To compare" });
  const pmRoot = "/no/such/place";
  await assert.rejects(
    runRegisteredCommandForTest(commands, { command: "brief duplicates", options: {}, pmRoot, sdk: createExtensionCommandSdk(pmRoot, client) }),
    { code: "tracker_root_missing" },
  );
});
