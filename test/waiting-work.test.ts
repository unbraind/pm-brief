import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { PmClient } from "@unbrained/pm-cli/sdk";
import { createExtensionTestHarness } from "@unbrained/pm-cli/sdk/testing";
import extension, { buildBrief, buildDisclosureBrief, renderBrief, selectNextItems, summarizeRisks } from "../index.ts";

const workspace = await mkdtemp(join(tmpdir(), "brief-waiting-"));
const pmRoot = join(workspace, ".agents/pm");
const client = new PmClient({ pmRoot, author: "ada", noExtensions: true });
const author = process.env.PM_AUTHOR;

/** Run a registered command as a reader who wants text. */
async function text(command: string, options: Record<string, unknown> = {}): Promise<string> {
  const harness = await createExtensionTestHarness(extension, { name: "pm-brief", capabilities: ["commands", "services", "schema"] });
  try {
    return String(((await harness.runCommand({ command, pmRoot, options, global: { json: false } })).result as { output?: string }).output);
  } finally { await harness.deactivate(); }
}

before(async () => {
  process.env.PM_AUTHOR = "ada";
  await client.init("garden", { defaults: true, agentGuidance: "skip", mergeFence: false });
  await client.create({ id: "garden-frost", type: "Task", title: "Show the next frost warning", priority: 2 });
  await client.create({ id: "garden-photos", type: "Issue", title: "Photos rotate after the upload", priority: 0, assignee: "bob" });
  await client.create({ id: "garden-sync", type: "Task", title: "Sync with the calendar", priority: 1, status: "blocked", blockedReason: "Waits for the\nAPI key" });
});

after(async () => {
  if (author === undefined) delete process.env.PM_AUTHOR; else process.env.PM_AUTHOR = author;
  await rm(workspace, { recursive: true, force: true });
});

test("work that waits is a risk with its reason, not the next work", async () => {
  const brief = await text("brief");
  const [, next] = brief.split("## Next Work\n");
  assert.match(next, /^\n- garden-frost: .*\(Task, open\).*\n- garden-photos: .*\(Issue, open, assigned to bob\).*\n\n## Focus/, "free work first, then what somebody else holds");
  assert.match(brief, /- high: garden-sync - blocked: Waits for the API key\n/);
  assert.match(brief, /## Blockers\n\n_No blocking dependencies\._/);
  assert.match(await text("brief next"), /^garden-frost: [^\n]*\ngarden-photos: [^\n]* \| assigned to bob\n$/);
  assert.match(await text("brief next", { explain: true }), /\n2\. garden-photos: [^\n]*\(Issue, open, assigned to bob\)/);
  assert.match(await text("brief next", { status: "blocked" }), /^garden-sync: [^\n]*\n$/, "who asks for blocked work gets it");
});

test("the reason of blocked work stays with internal readers", async () => {
  for (const profile of ["public", "external", "internal"] as const) {
    const { brief, exclusions } = await buildDisclosureBrief({ profile }, { pmRoot, client, generatedAt: "2026-12-27T00:00:00Z" });
    assert.equal(JSON.stringify(brief).includes("Waits for"), profile === "internal", profile);
    assert.equal(exclusions.profile["/risks/*/note"], profile === "internal" ? undefined : 1, "the receipt counts what was left out");
  }
  await client.create({ id: "garden-secret", type: "Task", title: "Rotate the key", priority: 3, status: "blocked", blockedReason: "x" });
  const items = await client.listAllComplete({ includeBody: true });
  const secret = { ...items, items: items.items.map((item) => item.id === "garden-secret" ? { ...item, blocked_reason: `ghp_${"a1B2".repeat(9)}` } : item) };
  const reader = { listAllComplete: async () => secret } as unknown as PmClient;
  const guarded = await buildDisclosureBrief({ profile: "external" }, { pmRoot, client: reader, generatedAt: "2026-12-27T00:00:00Z" });
  assert.deepEqual([guarded.exclusions.profile["/risks/*/note"], Object.keys(guarded.exclusions.secret).length], [1, 1], "a secret counts once, as a secret");
  await client.delete("garden-secret");
  const { brief, exclusions } = await buildDisclosureBrief({ profile: "internal", exclude: ["risks.*.note"] }, { pmRoot, client, generatedAt: "2026-12-27T00:00:00Z" });
  assert.doesNotMatch(JSON.stringify(brief), /Waits for|…/);
  assert.equal(exclusions.policy["/risks/*/note"], 1);
});

test("overdue work comes before blocked work, and both before what is only old", () => {
  /** Twelve items, as many as the brief shows. */
  const twelve = (id: string, fields: object) => Array.from({ length: 12 }, (_, index) => ({ id: `${id}${index}`, title: "T", type: "Task", status: "open", ...fields }));
  const waiting = { id: "wait", title: "Wait", type: "Task", status: "blocked", blocked_reason: "x".repeat(4000) };
  const late = { id: "late", title: "Late", type: "Task", status: "open", deadline: "2020-01-01" };
  const old = twelve("old", { updated_at: "2020-01-01T00:00:00Z" });
  assert.equal(buildBrief([...twelve("w", { status: "blocked" }), late]).risks[0].itemId, "late");
  assert.deepEqual(buildBrief([...old, waiting, late]).risks.slice(0, 3).map((risk) => risk.itemId), ["late", "wait", "old0"]);
  const small = buildBrief([waiting], { tokenBudget: 400 });
  assert.match(small.risks[0]?.note ?? "", /^x+…$/, "a long reason is shortened before its row is dropped");
});

test("a list of blockers that the budget emptied is not called empty", () => {
  const brief = buildBrief([]);
  for (const format of ["markdown", "slack"] as const) {
    assert.match(renderBrief(brief, format), /_No blocking dependencies\._/);
    assert.match(renderBrief({ ...brief, omissions: { sections: { blockers: 2 }, shortenedFields: false, retrieve: "pm list" } }, format), /_Left out to fit the budget\._/);
  }
});

test("blocked work is selected when its status is asked for", () => {
  const items = [{ id: "a", title: "Wait", type: "Task", status: "blocked" }, { id: "b", title: "Go", type: "Task", status: "open" }];
  assert.deepEqual(selectNextItems(items, { statuses: ["blocked"] }).map((item) => item.id), ["a"]);
  assert.deepEqual(selectNextItems(items, { statuses: ["TODO", "Blocked"] }).map((item) => item.id).includes("a"), true, "the spelling does not matter");
  assert.deepEqual(summarizeRisks(items).filter((risk) => risk.reason.startsWith("blocked")), [{ itemId: "a", severity: "high", reason: "blocked" }]);
});

test("an empty answer says so", async () => {
  assert.equal(await text("brief stale"), "No open item is older than 7 day(s) without an update.\n");
  assert.equal(await text("brief next", { assignee: "nobody" }), "No open work matched the filters.\n");
});
