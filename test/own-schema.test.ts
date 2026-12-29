/** The storage check reads the files of a project by its own schema. */
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { getItemPath, PmClient } from "@unbrained/pm-cli/sdk";
import { collectGovernanceSignals } from "../index.ts";

test("statuses and fields of the project's own do not make an item unreadable", async (t) => {
  const root = mkdtempSync(join(tmpdir(), "brief-schema-")), pmRoot = join(root, ".agents", "pm");
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const client = new PmClient({ cwd: root, pmRoot, author: "fixture", noExtensions: true });
  await client.init("own", { defaults: true, mergeFence: false, agentGuidance: "skip" });
  await client.schemaAddStatus("shipped", { role: ["terminal"] });
  await client.schemaAddField("customer", { type: "string", commands: ["create", "update"] });
  const { id } = (await client.create({ title: "Sent out", type: "Task", customer: "Ada" } as Parameters<PmClient["create"]>[0])).item;
  await client.update(id, { status: "shipped" });
  const broken = (await client.create({ title: "Broken", type: "Task" })).item.id;
  const items = (await client.listAllComplete({ includeBody: true })).items;
  assert.deepEqual((await collectGovernanceSignals(items, { pmRoot })).storageFindings, []);

  writeFileSync(getItemPath(pmRoot, "Task", broken), "not valid toon: [");
  assert.deepEqual((await collectGovernanceSignals(items, { pmRoot })).storageFindings.map(({ kind, id: item }) => [kind, item]), [["unreadable_item_file", broken]], "a damaged file is still found");
});
