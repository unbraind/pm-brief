import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { PmClient } from "@unbrained/pm-cli/sdk";
import { createExtensionTestHarness } from "@unbrained/pm-cli/sdk/testing";
import extension, { selectNextItems, summarizeRisks } from "../index.ts";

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
});

test("blocked work is selected when its status is asked for", () => {
  const items = [{ id: "a", title: "Wait", type: "Task", status: "blocked" }, { id: "b", title: "Go", type: "Task", status: "open" }];
  assert.deepEqual(selectNextItems(items, { statuses: ["blocked"] }).map((item) => item.id), ["a"]);
  assert.deepEqual(summarizeRisks(items).filter((risk) => risk.reason.startsWith("blocked")), [{ itemId: "a", severity: "high", reason: "blocked: no reason given" }]);
});

test("an empty answer says so", async () => {
  assert.equal(await text("brief stale"), "No open item is older than 7 day(s) without an update.\n");
  assert.equal(await text("brief next", { assignee: "nobody" }), "No open work matched the filters.\n");
});
