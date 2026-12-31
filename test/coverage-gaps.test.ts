import { nativeWorkspace } from "./support/native-workspace.ts";
import { assertFixtureCommand, initGitFixture, installSilentGit, seedGitFixture } from "./support/git-fixture.ts";
import { activateBrief, INSTALLED_PM_BIN } from "./support/brief-activation.ts";
import assert from "node:assert/strict";
import { execFileSync, spawnSync, type SpawnSyncReturns } from "node:child_process";
import { chmod, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import test, { describe } from "node:test";
import { runRegisteredCommandForTest } from "@unbrained/pm-cli/sdk/testing";
import {
  CommandError,
  buildBrief,
  buildDelta,
  buildDivergence,
  changedFieldPaths,
  checkAttrMerge,
  classifyItemDivergence,
  collapseDuplicatePairs,
  collectGovernanceSignals,
  collectPendingMergeDecisions,
  detectDefaultBase,
  detectStaleContext,
  eventKey,
  listChangedPaths,
  mergeBase,
  parseActivitySinceOutput,
  parsePmItemsOutput,
  readActivitySince,
  readBlob,
  readPmItems,
  renderBrief,
  renderMarkdownBrief,
  renderMarkdownDelta,
  renderMarkdownDivergence,
  renderSlackDelta,
  renderSlackDivergence,
  renderTextDelta,
  renderTextDivergence,
  renderTextGovernance,
  resolveRef,
  resolveRepoRoot,
  scanHistoryJsonl,
  summarizeMomentum,
  type AgentBrief,
  type DeltaActivityEntry,
  type DeltaItemChange,
  type DeltaSummary,
  type DivergeEvent,
  type MergeDecisionEntry,
  type MergeDecisionsSummary,
  type PmItem,
  type SimilarItemMatch,
} from "../index.ts";

/** Tracker root for this repository, used by command tests that need a real corpus. */
function repoPmRoot(): string {
  return join(dirname(fileURLToPath(import.meta.url)), "..", ".agents", "pm");
}

/** Failed `spawnSync` result used to drive `readPmItems`' injectable process boundary. */
function failedSpawn(overrides: Partial<SpawnSyncReturns<string>> = {}): SpawnSyncReturns<string> {
  return {
    pid: 1,
    output: [null, "", ""],
    stdout: "",
    stderr: "",
    status: 1,
    signal: null,
    ...overrides,
  };
}

/** One activity row for `buildDelta` / parser tests. */
function actEntry(
  id: string,
  op: string,
  ts: string,
  patch: Array<{ op: "add" | "replace" | "remove"; path: string; value?: unknown }> = [],
): DeltaActivityEntry {
  return { ts, author: "pi-agent", op, id, patch };
}

/** Empty delta totals block used by renderer-only fixtures. */
function emptyTotals(): DeltaSummary["totals"] {
  return {
    itemsChanged: 0,
    events: 0,
    created: 0,
    closed: 0,
    canceled: 0,
    reopened: 0,
    statusChanged: 0,
    reprioritized: 0,
    retitled: 0,
    reassigned: 0,
    depsAdded: 0,
    depsRemoved: 0,
    notes: 0,
    comments: 0,
  };
}

/** Minimal per-item delta used by renderer-only fixtures. */
function deltaChange(id: string, overrides: Partial<DeltaItemChange> = {}): DeltaItemChange {
  return {
    id,
    title: id,
    type: "Task",
    created: false,
    closed: false,
    canceled: false,
    reopened: false,
    retitled: false,
    depsAdded: 0,
    depsRemoved: 0,
    notesAdded: 0,
    commentsAdded: 0,
    eventCount: 1,
    firstTs: "2026-07-20T00:00:00Z",
    lastTs: "2026-07-20T00:00:00Z",
    changeRank: 4,
    ...overrides,
  };
}

/** Fence that reports the merge driver as fully installed. */
const OK_FENCE = { attributesInstalled: true, driversConfigured: true, ok: true, missing: [] };

/** One history event for divergence classification tests. */
function divEvent(op: string, ts: string, path = "/metadata/status"): DivergeEvent {
  return { ts, author: "pi-agent", op, patch: [{ op: "replace", path, value: "open" }] };
}

describe("readPmItems spawn failures name the CLI, the spawn error, or a closed fallback", () => {
  test("stderr from a failed complete-corpus read is the error message", () => {
    assert.throws(
      () => readPmItems("/tracker", () => failedSpawn({ stderr: "tracker exploded\n" })),
      (error: unknown) => error instanceof CommandError && error.message === "tracker exploded",
    );
  });

  test("a spawn error is used when stderr is empty", () => {
    assert.throws(
      () => readPmItems("/tracker", () => failedSpawn({
        stderr: "",
        status: null,
        error: new Error("spawn ENOENT"),
      })),
      (error: unknown) => error instanceof CommandError && error.message === "spawn ENOENT",
    );
  });

  test("a silent non-zero complete-corpus read still fails closed", () => {
    assert.throws(
      () => readPmItems("/tracker", () => failedSpawn()),
      (error: unknown) =>
        error instanceof CommandError && error.message === "`pm list --all` complete-corpus read failed",
    );
  });
});

describe("activity since readers accept window bounds and keep equal timestamps stable", () => {
  test("readActivitySince forwards --to and clamps a non-finite limit instead of throwing", () => {
    const entries = readActivitySince(repoPmRoot(), {
      from: "3650d",
      to: "0d",
      limit: Number.NaN,
    });
    assert.ok(Array.isArray(entries));
  });

  test("parseActivitySinceOutput keeps equal timestamps in input order after a stable sort", () => {
    const parsed = parseActivitySinceOutput(JSON.stringify({
      activity: [
        { ts: "2026-07-20T11:00:00Z", id: "pm-late", op: "update" },
        { ts: "2026-07-20T10:00:00Z", id: "pm-early", op: "update" },
        { ts: "2026-07-20T10:00:00Z", id: "pm-tie", op: "update" },
        ...Array.from({ length: 10 }, (_, index) => ({ ts: "2026-07-20T09:00:00Z", id: `pm-equal-${String(10 - index)}`, op: "update" })),
      ],
    }));
    assert.deepEqual(parsed.map((entry) => entry.id), [
      "pm-equal-10", "pm-equal-9", "pm-equal-8", "pm-equal-7", "pm-equal-6", "pm-equal-5", "pm-equal-4", "pm-equal-3", "pm-equal-2", "pm-equal-1",
      "pm-early", "pm-tie", "pm-late",
    ]);
  });
});

describe("buildDelta covers retitle, dep removal, unpatched comments, and format-specific budgets", () => {
  const items = new Map<string, PmItem>([
    ["pm-retitle", { id: "pm-retitle", title: "Renamed", type: "Task", status: "open", priority: 2 }],
    ["pm-deps", { id: "pm-deps", title: "Deps", type: "Task", status: "open", priority: 2 }],
    ["pm-comment", { id: "pm-comment", title: "Talk", type: "Task", status: "open", priority: 2 }],
    ["pm-quiet", { id: "pm-quiet", title: "Quiet", type: "Task", status: "open", priority: 2 }],
  ]);

  test("describeDeltaItem names retitles, removed deps, comments, and unclassified events", () => {
    const summary = buildDelta([
      actEntry("pm-retitle", "update", "2026-07-20T01:00:00Z", [
        { op: "replace", path: "/metadata/title", value: "Renamed" },
      ]),
      actEntry("pm-deps", "update", "2026-07-20T01:00:00Z", [
        { op: "remove", path: "/metadata/dependencies/0" },
        { op: "remove", path: "/metadata/dependencies/1" },
      ]),
      actEntry("pm-comment", "comment_add", "2026-07-20T01:00:00Z"),
      { ts: "2026-07-20T01:00:00Z", author: "pi-agent", op: "activity", id: "pm-quiet" },
      { ts: "2026-07-20T01:00:00Z", author: "pi-agent", op: "activity", id: "pm-quiet" },
    ], items, { since: "2026-07-20", workspace: ".agents/pm", pmVersion: "test" });
    const byId = new Map(summary.items.map((change) => [change.id, change]));
    assert.equal(byId.get("pm-retitle")?.retitled, true);
    assert.equal(byId.get("pm-deps")?.depsRemoved, 2);
    assert.equal(byId.get("pm-comment")?.commentsAdded, 1);
    assert.equal(byId.get("pm-quiet")?.eventCount, 2);
    const markdown = renderMarkdownDelta(summary);
    assert.match(markdown, /retitled/);
    assert.match(markdown, /-2 deps/);
    assert.match(markdown, /1 comment/);
    assert.match(markdown, /2 events/);
  });

  test("equal timestamps fall through to id ordering and text/slack budgets still truncate", () => {
    const many: DeltaActivityEntry[] = [];
    const byId = new Map<string, PmItem>();
    for (let index = 7; index >= 0; index -= 1) {
      const id = `pm-same-${String(index)}`;
      many.push(actEntry(id, "note_add", "2026-07-20T01:00:00Z", [
        { op: "add", path: "/metadata/notes/0", value: {} },
      ]));
      byId.set(id, { id, title: id, type: "Task", status: "open", priority: 2 });
    }
    const ordered = buildDelta(many, byId, {
      since: "2026-07-20",
      maxItems: 8,
      tokenBudget: 4000,
    });
    assert.deepEqual(ordered.items.map((change) => change.id), [
      "pm-same-0", "pm-same-1", "pm-same-2", "pm-same-3",
      "pm-same-4", "pm-same-5", "pm-same-6", "pm-same-7",
    ]);
    const text = buildDelta(many, byId, {
      since: "2026-07-20",
      format: "text",
      tokenBudget: 1,
      maxItems: 8,
    });
    assert.equal(text.truncated, true);
    assert.ok((text.omittedItems ?? 0) > 0);
    const slack = buildDelta(many, byId, {
      since: "2026-07-20",
      format: "slack",
      tokenBudget: 1,
      maxItems: 8,
    });
    assert.equal(slack.truncated, true);
  });

  test("an empty window still names until/author in the markdown header", () => {
    const summary = buildDelta([], new Map(), {
      since: "2026-07-01",
      until: "2026-07-02",
      author: "alice",
    });
    assert.match(renderMarkdownDelta(summary), /until 2026-07-02 by alice/);
    assert.match(renderMarkdownDelta(summary), /No changes since 2026-07-01/);
  });

  test("renderers disclose truncation even when omittedItems is absent", () => {
    const summary: DeltaSummary = {
      since: "2026-07-20",
      generatedAt: "2026-07-22T00:00:00Z",
      workspace: ".agents/pm",
      pmVersion: "test",
      totals: { ...emptyTotals(), itemsChanged: 1, events: 1 },
      items: [deltaChange("pm-only", { notesAdded: 1 })],
      truncated: true,
    };
    assert.match(renderMarkdownDelta(summary), /truncated: 0 lower-ranked item/);
    assert.match(renderTextDelta(summary), /\(truncated, 0 omitted\)/);
    assert.match(renderSlackDelta(summary), /_\(0 omitted\)_/);
  });
});

describe("brief, next-work, and governance commands reject bad flags and honour nested selectors", () => {
  test("every command family rejects an unsupported --format before touching the tracker", async () => {
    const { commands } = await activateBrief();
    const reject = async (command: string, options: Record<string, unknown>, args: string[] = [], pattern: RegExp) => {
      await assert.rejects(
        runRegisteredCommandForTest(commands, { command, options, args, pmRoot: "/nonexistent-tracker" }),
        pattern,
      );
    };
    await reject("brief", { format: "html" }, [], /--format must be markdown, json, or slack/);
    await reject("brief next", { format: "yaml" }, [], /--format must be text or json/);
    await reject("brief stale", { format: "html" }, [], /--format must be text or json/);
    await reject("brief momentum", { format: "html" }, [], /--format must be text or json/);
    await reject("brief since", { format: "html" }, ["7d"], /--format must be markdown, text, json, or slack/);
    await reject("brief diverge", { format: "html", base: "HEAD", head: "HEAD" }, [], /--format must be markdown, text, json, or slack/);
    await reject("brief governance", { format: "html" }, [], /--format must be text, json, or markdown/);
  });

  test("brief since requires a checkpoint and accepts until/text/slack output", async () => {
    const { commands } = await activateBrief();
    await assert.rejects(
      runRegisteredCommandForTest(commands, {
        command: "brief since",
        args: [],
        options: {},
        pmRoot: repoPmRoot(),
      }),
      /pm brief since requires a <checkpoint>/,
    );
    const outputDir = await mkdtemp(join(tmpdir(), "pm-brief-since-formats-"));
    try {
      const run = async (options: Record<string, unknown>, args: string[]) =>
        (await runRegisteredCommandForTest(commands, {
          command: "brief since",
          args,
          options,
          global: { json: false },
          pmRoot: repoPmRoot(),
        })).result as { pmBriefRendered?: boolean; output?: string; ok?: boolean; format?: string; truncated?: boolean };
      const text = await run({ format: "text", until: "0d" }, ["3650d"]);
      assert.equal(text.pmBriefRendered, true);
      assert.match(String(text.output), /Delta since /);
      const slackPath = join(outputDir, "delta.slack");
      const slack = await run({ format: "slack", output: slackPath, until: "0d" }, ["3650d"]);
      assert.equal(slack.ok, true);
      assert.equal(slack.format, "slack");
      assert.match(readFileSync(slackPath, "utf8"), /\*Delta since /);
      const truncatedPath = join(outputDir, "delta-truncated.txt");
      const truncated = await run({ format: "text", output: truncatedPath, until: "0d", "token-budget": 1 }, ["3650d"]);
      assert.equal(truncated.ok, true);
      assert.equal(truncated.truncated, true);
      const quietPath = join(outputDir, "delta-quiet.txt");
      // pm-cli 2026.10.25 GH-1554 validates from < to. Use a bounded
      // pre-tracker window to retain the empty-output control.
      const quiet = await run({ format: "text", output: quietPath, until: "1900-01-02" }, ["1900-01-01"]);
      assert.equal(quiet.ok, true);
      assert.equal(quiet.truncated, false);
    } finally {
      await rm(outputDir, { recursive: true, force: true });
    }
  });

  test("nested --focus arrays flatten and brief next json without --explain is a bare next list", async () => {
    const { commands } = await activateBrief();
    const tmpDir = await mkdtemp(join(tmpdir(), "pm-brief-nested-focus-"));
    const pmRoot = join(tmpDir, ".agents", "pm");
    const initialized = spawnSync(INSTALLED_PM_BIN, ["init", "--pm-path", pmRoot], { encoding: "utf-8" });
    assert.equal(initialized.status, 0, initialized.stderr);
    const created = spawnSync(INSTALLED_PM_BIN, ["create", "--pm-path", pmRoot, "--id", "pm-fixture-issue", "--type", "Issue", "--title", "Fixture issue", "--author", "test", "--json"], { encoding: "utf-8" });
    assert.equal(created.status, 0, created.stderr);
    const task = spawnSync(INSTALLED_PM_BIN, ["create", "--pm-path", pmRoot, "--id", "pm-fixture-task", "--type", "Task", "--title", "Fixture task", "--author", "test", "--json"], { encoding: "utf-8" });
    assert.equal(task.status, 0, task.stderr);
    const previousCwd = process.cwd();
    process.chdir(tmpDir);
    try {
      const focused = (await runRegisteredCommandForTest(commands, {
        command: "brief",
        options: { focus: [["pm-fixture-task"], "type:Issue"], format: "json", "no-governance": true },
        global: { json: false },
        pmRoot: ".agents/pm",
      })).result as { output?: string };
      const brief = JSON.parse(String(focused.output)) as { focus: Array<{ id: string; type: string }> };
      assert.ok(brief.focus.some((item) => item.id === "pm-fixture-task"));
      assert.ok(brief.focus.some((item) => item.id === "pm-fixture-issue" && item.type === "Issue"));

      const next = (await runRegisteredCommandForTest(commands, {
        command: "brief next",
        options: { format: "json", count: 2 },
        global: { json: false },
        pmRoot: ".agents/pm",
      })).result as { output?: string };
      const payload = JSON.parse(String(next.output)) as { next?: unknown; explanations?: unknown };
      assert.ok(Array.isArray(payload.next));
      assert.equal(payload.explanations, undefined);
    } finally {
      process.chdir(previousCwd);
      await rm(tmpDir, { recursive: true, force: true });
    }
  });

  test("brief duplicates and brief governance honour --json and reject a zero --limit", async () => {
    const { commands } = await activateBrief();
    await assert.rejects(
      runRegisteredCommandForTest(commands, {
        command: "brief duplicates",
        options: { limit: 0 },
        pmRoot: "/nonexistent-tracker",
      }),
      /--limit must be a positive integer/,
    );
    const duplicates = (await runRegisteredCommandForTest(commands, {
      command: "brief duplicates",
      options: { json: true, limit: 2, since: "2999-01-01" },
      pmRoot: repoPmRoot(),
    })).result as { output?: string };
    assert.equal((JSON.parse(String(duplicates.output)) as { count?: number }).count, 0);
    const defaults = (await runRegisteredCommandForTest(commands, {
      command: "brief duplicates",
      options: { json: true, limit: 2 },
      pmRoot: repoPmRoot(),
    })).result as { output?: string };
    assert.equal(typeof JSON.parse(String(defaults.output)), "object");

    const governance = (await runRegisteredCommandForTest(commands, {
      command: "brief governance",
      options: { json: true, threshold: 1, "stale-hours": 0 },
      pmRoot: repoPmRoot(),
    })).result as { output?: string };
    assert.equal(typeof (JSON.parse(String(governance.output)) as { generatedAt?: unknown }).generatedAt, "string");
  });

  test("brief momentum lists closes that have no cycle time and statuses-only filters still explain emptiness", () => {
    const closedWithoutCycle: PmItem[] = [{
      id: "pm-closed-no-created",
      title: "Closed without created_at",
      type: "Task",
      status: "closed",
      closed_at: "2026-07-20T00:00:00Z",
      updated_at: "2026-07-20T00:00:00Z",
    }];
    const momentum = summarizeMomentum(closedWithoutCycle, {
      generatedAt: "2026-07-21T00:00:00Z",
      completedDays: 7,
    });
    assert.equal(momentum.closedCount, 1);
    assert.equal(momentum.cycleTime, undefined);
    assert.equal(momentum.recent[0]?.cycleDays, undefined);

    const brief = buildBrief([
      { id: "pm-open", title: "Open", type: "Task", status: "open", priority: 1 },
    ], { generatedAt: "2026-07-21T00:00:00Z", statuses: ["blocked"] });
    assert.ok(brief.insights?.some((insight) => insight.message.includes("no open work matched filters (status=blocked)")));
  });

  test("registered momentum renders a closed item whose cycle time is unavailable", async () => {
    const tmpDir = await mkdtemp(join(tmpdir(), "pm-brief-momentum-command-"));
    const previousCwd = process.cwd();
    try {
      const pmRoot = join(tmpDir, ".agents", "pm");
      const init = spawnSync(INSTALLED_PM_BIN, ["init", "--pm-path", pmRoot], { cwd: tmpDir, encoding: "utf8" });
      assert.equal(init.status, 0, init.stderr);
      const created = spawnSync(INSTALLED_PM_BIN, ["--pm-path", pmRoot, "create", "Closed invalid date", "--type", "Task", "--priority", "2", "--author", "pi-agent", "--json"], { cwd: tmpDir, encoding: "utf8" });
      assert.equal(created.status, 0, created.stderr);
      const itemId = (JSON.parse(created.stdout) as { id: string }).id;
      const closed = spawnSync(INSTALLED_PM_BIN, ["--pm-path", pmRoot, "close", itemId, "done", "--author", "pi-agent", "--json"], { cwd: tmpDir, encoding: "utf8" });
      assert.equal(closed.status, 0, closed.stderr);
      const itemPath = join(pmRoot, "tasks", `${itemId}.toon`);
      writeFileSync(itemPath, readFileSync(itemPath, "utf8").replace(/created_at: "[^"]+"/, 'created_at: "2099-01-01T00:00:00.000Z"'));
      const { commands } = await activateBrief();
      process.chdir(tmpDir);
      const result = (await runRegisteredCommandForTest(commands, {
        command: "brief momentum",
        options: { format: "text", days: 30 },
        global: { json: false },
        pmRoot: ".agents/pm",
      })).result as { output?: string };
      assert.match(String(result.output), /Closed 1 item/);
      assert.doesNotMatch(String(result.output), /cycle/);
    } finally {
      process.chdir(previousCwd);
      await rm(tmpDir, { recursive: true, force: true });
    }
  });
});

describe("briefs, governance, and merge-decision renderers cover remaining fallbacks", () => {
  test("includeHistory without pmRoot reads the default tracker and missing blockers stay untitled", () => {
    const brief = buildBrief([
      {
        id: "pm-blocked",
        title: "Waiting",
        type: "Task",
        status: "open",
        priority: 1,
        blocked_by: ["pm-absent"],
      },
    ], {
      generatedAt: "2026-07-21T00:00:00Z",
      includeHistory: true,
      tokenBudget: 4000,
    });
    assert.ok(brief.blockers.some((blocker) => blocker.blockedBy === "pm-absent" && blocker.title === undefined));
    assert.equal(brief.budget.truncated, false);
  });

  test("detectStaleContext keeps items that have no updated_at and governance defaults still scan", async () => {
    const defaults = await collectGovernanceSignals([{ id: "pm-defaults" }]);
    assert.equal(defaults.threshold, 0.6);
    assert.equal(defaults.staleThresholdHours, 72);
    const stale = detectStaleContext([
      { id: "pm-no-ts", title: "Ancient", type: "Task", status: "open" },
    ], { generatedAt: "2026-07-21T00:00:00Z", staleDays: 0 });
    assert.equal(stale[0]?.itemId, "pm-no-ts");
    assert.equal(stale[0]?.updatedAt, undefined);

    const summary = await collectGovernanceSignals([
      { id: "pm-sparse" },
    ], { pmRoot: "\0invalid-pm-root-for-defaults" });
    assert.equal(typeof summary.generatedAt, "string");
    assert.equal(summary.threshold, 0.6);
    assert.equal(summary.staleThresholdHours, 72);

    const malformedRoot = await mkdtemp(join(tmpdir(), "pm-brief-governance-settings-"));
    try {
      await writeFile(join(malformedRoot, "settings.json"), "{not-json}\n", "utf8");
      const malformed = await collectGovernanceSignals([{ id: "pm-malformed" }], { pmRoot: malformedRoot });
      assert.equal(malformed.storageFindingsTotal, 1);
    } finally {
      await rm(malformedRoot, { recursive: true, force: true });
    }

    const objectRoot = new String("/nonexistent-object-pm-root") as unknown as string;
    const objectRootSummary = await collectGovernanceSignals([{ id: "pm-object-root" }], { pmRoot: objectRoot });
    assert.equal(objectRootSummary.staleInProgressTotal, 0);
    assert.equal(objectRootSummary.storageFindingsTotal, 0);

    const throwingStatus = { toString(): string { throw new Error("status serialization failed"); } } as unknown as string;
    const staleFailure = await collectGovernanceSignals([{ id: "pm-stale-failure", status: throwingStatus }], { pmRoot: repoPmRoot() });
    assert.equal(staleFailure.staleInProgressTotal, 0);
  });

  test("a very small brief budget fails explicitly after governance compaction", () => {
    assert.throws(() => buildBrief([
      { id: "pm-budget", title: "A very long title that forces repeated compaction", type: "Task", status: "open", priority: 1 },
    ], { tokenBudget: 1, generatedAt: "2026-07-27T12:00:00Z" }), /Brief cannot fit: minimum budget/);
    assert.throws(() => buildBrief([
      { id: "pm-budget-governance", title: "Budget governance", type: "Task", status: "open", priority: 1 },
    ], {
      tokenBudget: 1,
      generatedAt: "2026-07-27T12:00:00Z",
      governance: {
        duplicateClusters: [], duplicateClustersTotal: 0,
        staleInProgress: [], staleInProgressTotal: 0,
        storageFindings: [], storageFindingsTotal: 0,
        secretFindings: [{ itemId: "pm-budget-governance", field: "description", rule: "github_token", remediation: "pm get pm-budget-governance" }],
        secretFindingsTotal: 1,
        threshold: 0.6,
        staleThresholdHours: 72,
        generatedAt: "2026-07-27T12:00:00Z",
      },
    }), /Brief cannot fit: minimum budget/);
  });

  test("a preferred_side receipt with no recorded side renders as unrecorded, not as a branch name", () => {
    const entry: MergeDecisionEntry = {
      receiptId: "rec-none",
      itemId: "pm-a",
      itemPath: ".agents/pm/tasks/pm-a.toon",
      conflictResolution: "preferred_side",
      conflicts: [{ field: "title", discarded: "peer title" }],
    };
    const mergeDecisions: MergeDecisionsSummary = {
      pendingCount: 1,
      compromisedItemIds: ["pm-a"],
      receipts: [entry],
    };
    const brief = buildBrief([
      { id: "pm-a", title: "Task A", type: "Task", status: "open" },
    ], {
      generatedAt: "2026-07-27T12:00:00Z",
      mergeDecisions,
      pmRoot: ".agents/pm",
      pmVersion: "test",
    });
    assert.equal(brief.mergeDecisions?.receipts[0]?.preferred, undefined);
    assert.match(renderMarkdownBrief(brief), /kept side unrecorded/);
  });

  test("renderTextGovernance names omitted stale/secret rows and storage findings without an id", () => {
    const text = renderTextGovernance({
      duplicateClusters: [],
      duplicateClustersTotal: 0,
      staleInProgress: [{
        id: "pm-stale",
        lastActivityAt: "2026-07-20T00:00:00Z",
        ageHours: 200,
        remediation: "pm claim pm-stale",
      }],
      staleInProgressTotal: 4,
      storageFindings: [{
        kind: "unparseable_config",
        path: ".agents/pm/settings.json",
        detail: "invalid settings",
        remediation: "pm validate",
      }],
      storageFindingsTotal: 1,
      secretFindings: [{
        itemId: "pm-secret",
        field: "description",
        rule: "github_token",
        remediation: "pm get pm-secret",
      }],
      secretFindingsTotal: 6,
      threshold: 0.6,
      staleThresholdHours: 72,
      generatedAt: "2026-07-26T12:00:00.000Z",
    });
    assert.match(text, /Stale in-progress \(72h threshold\) \(\+3 more\)/);
    assert.match(text, /Secrets in item text \(\+5 more\)/);
    assert.match(text, /unparseable_config: invalid settings/);
    assert.doesNotMatch(text, /unparseable_config  /);
  });

  test("collapseDuplicatePairs with equal scores orders by pair id", () => {
    const items: PmItem[] = [
      { id: "pm-c", title: "C", type: "Task", status: "open" },
      { id: "pm-d", title: "D", type: "Task", status: "open" },
      { id: "pm-a", title: "A", type: "Task", status: "open" },
      { id: "pm-b", title: "B", type: "Task", status: "open" },
    ];
    const match = (id: string): SimilarItemMatch => ({
      id,
      title: id,
      status: "open",
      type: "Task",
      score: 0.8,
      reason: "exact_title",
    });
    const pairs = collapseDuplicatePairs(
      items,
      new Map([
        ["pm-c", [match("pm-d")]],
        ["pm-a", [match("pm-b")]],
      ]),
      new Map(items.map((item) => [item.id, item])),
    );
    assert.equal(pairs.length, 2);
    assert.deepEqual(pairs.map((pair) => pair.score), [0.8, 0.8]);
    assert.deepEqual(pairs.map((pair) => pair.id).sort(), pairs.map((pair) => pair.id));
  });
});

describe("divergence helpers cover sparse events, empty probes, and renderer fallbacks", () => {
  test("eventKey and changedFieldPaths tolerate missing hashes, authors, patches, and empty paths", () => {
    assert.equal(eventKey({ ts: "t0", op: "update" }), "t0||update");
    assert.equal(eventKey({ ts: "t0", author: "ada", op: "update", after_hash: "" }), "t0|ada|update");
    const fields = changedFieldPaths([
      { ts: "t0", op: "update" },
      { ts: "t1", op: "update", patch: [{ op: "add", path: "" }, { op: "add", path: "/title" }] },
    ]);
    assert.deepEqual([...fields], ["/title"]);
  });

  test("scanHistoryJsonl defaults op to activity and keeps events without after_hash", () => {
    const scan = scanHistoryJsonl(JSON.stringify({ ts: "2026-07-20T00:00:00Z" }));
    assert.equal(scan.events.length, 1);
    assert.equal(scan.events[0]?.op, "activity");
    assert.equal(scan.events[0]?.after_hash, undefined);
  });

  test("checkAttrMerge on an empty path list does not spawn git", () => {
    assert.equal(checkAttrMerge("/nonexistent-repo-root-for-empty-paths", []).size, 0);
  });

  test("buildDivergence drops unchanged items, keeps equal-id order, and budgets text/slack", () => {
    const unchanged = classifyItemDivergence({
      id: "pm-same",
      ancestor: { events: [divEvent("create", "2026-07-19T00:00:00Z")], itemPresent: true },
      base: { events: [divEvent("create", "2026-07-19T00:00:00Z")], itemPresent: true },
      head: { events: [divEvent("create", "2026-07-19T00:00:00Z")], itemPresent: true },
    });
    const collision = classifyItemDivergence({
      id: "pm-coll",
      ancestor: { events: [divEvent("create", "2026-07-19T00:00:00Z")], itemPresent: true },
      base: {
        events: [
          divEvent("create", "2026-07-20T01:00:00Z"),
          divEvent("update", "2026-07-20T01:00:00Z"),
          divEvent("note", "2026-07-20T01:00:00Z"),
        ],
        itemPresent: true,
      },
      head: {
        events: [
          divEvent("create", "2026-07-19T00:00:00Z"),
          divEvent("update", "2026-07-20T02:00:00Z"),
        ],
        itemPresent: true,
      },
    });
    const summary = buildDivergence([unchanged, collision, { ...collision }], {
      base: "main",
      head: "feat",
      baseSha: "s1",
      headSha: "s2",
      ancestorSha: "s0",
      workspace: ".agents/pm",
      pmVersion: "test",
      generatedAt: "2026-07-24T00:00:00Z",
      fence: OK_FENCE,
      format: "text",
      tokenBudget: 1,
      maxItems: 5,
    });
    assert.equal(summary.items.every((item) => item.kind !== "unchanged"), true);
    assert.ok(summary.items.length >= 1);
    const slack = buildDivergence([collision], {
      base: "main",
      head: "feat",
      baseSha: "s1",
      headSha: "s2",
      ancestorSha: "s0",
      workspace: ".agents/pm",
      pmVersion: "test",
      generatedAt: "2026-07-24T00:00:00Z",
      fence: OK_FENCE,
      format: "slack",
    });
    assert.equal(typeof slack.verdict, "string");
    const truncated = { ...slack, truncated: true, omittedItems: undefined };
    assert.match(renderMarkdownDivergence(truncated), /truncated: 0 lower-ranked item/);
    assert.match(renderTextDivergence(truncated), /\(truncated, 0 omitted\)/);
    assert.match(renderSlackDivergence(truncated), /_\(0 omitted\)_/);
  });

  test("equal-timestamp new events still classify and authors without names are dropped", () => {
    const item = classifyItemDivergence({
      id: "pm-tie",
      ancestor: { events: [], itemPresent: true },
      base: {
        events: [
          { ts: "2026-07-20T01:00:00Z", op: "update", patch: [{ op: "replace", path: "/metadata/priority", value: 1 }] },
          { ts: "2026-07-20T02:00:00Z", author: "ada", op: "update", patch: [{ op: "replace", path: "/metadata/assignee", value: "ada" }] },
        ],
        itemPresent: true,
      },
      head: {
        events: [
          { ts: "2026-07-20T01:00:00Z", op: "update", patch: [{ op: "replace", path: "/title", value: "n" }] },
        ],
        itemPresent: true,
      },
    });
    assert.equal(item.kind, "union-safe");
    assert.deepEqual(item.base.authors, ["ada"]);
  });
});

describe("collectPendingMergeDecisions degrades outside git and when cwd disappears", () => {
  test("a tracker that is not inside a git worktree still returns rather than throwing", async () => {
    const dir = mkdtempSync(join(tmpdir(), "pm-brief-nongit-"));
    const previousCwd = process.cwd();
    process.chdir(dir);
    try {
      assert.equal(await collectPendingMergeDecisions(dir), undefined);
    } finally {
      process.chdir(previousCwd);
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("a deleted process cwd degrades to no pending decisions instead of failing the brief", async (t) => {
    if (process.platform === "win32") {
      // Windows refuses to delete a process's current working directory, so the
      // deleted-cwd condition this test exercises cannot be constructed there.
      t.skip("Windows cannot delete the current working directory");
      return;
    }
    const tmpDir = await mkdtemp(join(tmpdir(), "pm-brief-gone-cwd-"));
    const previousCwd = process.cwd();
    process.chdir(tmpDir);
    try {
      await rm(tmpDir, { recursive: true, force: true });
      assert.equal(await collectPendingMergeDecisions(".agents/pm"), undefined);
    } finally {
      process.chdir(previousCwd);
    }
  });
});

describe("git readers fail closed when stderr is empty and honour a non-origin symbolic default", () => {
  test("detectDefaultBase accepts origin/HEAD that does not use an origin/ prefix", async () => {
    const tmpDir = await mkdtemp(join(tmpdir(), "pm-brief-sym-"));
    try {
      const git = assertFixtureCommand(tmpDir, "git");
      await seedGitFixture(tmpDir, git);
      git(["symbolic-ref", "refs/remotes/origin/HEAD", "refs/heads/main"]);
      assert.equal(detectDefaultBase(tmpDir), "main");
    } finally {
      await rm(tmpDir, { recursive: true, force: true });
    }
  });

  test("empty-stdout and silent non-zero git processes still fail closed", async (t) => {
    if (process.platform === "win32") {
      t.skip("POSIX PATH override is not the Windows git lookup path");
      return;
    }
    const fakeBin = await mkdtemp(join(tmpdir(), "pm-brief-silent-git-"));
    const previousPath = process.env.PATH;
    try {
      await installSilentGit(fakeBin, 0, previousPath);
      assert.throws(() => resolveRepoRoot(process.cwd()), /Unable to determine git repo root: git gave no answer \(exit 0\)/);
      assert.throws(() => resolveRef(process.cwd(), "HEAD"), /unknown ref/);
      assert.equal(mergeBase(process.cwd(), "a", "b"), undefined);
    } finally {
      if (previousPath === undefined) delete process.env.PATH;
      else process.env.PATH = previousPath;
      await rm(fakeBin, { recursive: true, force: true });
    }
  });

  test("a git that exits non-zero with empty stderr uses the numeric fallback", async (t) => {
    if (process.platform === "win32") {
      t.skip("POSIX PATH override is not the Windows git lookup path");
      return;
    }
    const fakeBin = await mkdtemp(join(tmpdir(), "pm-brief-fail-git-"));
    const previousPath = process.env.PATH;
    try {
      await installSilentGit(fakeBin, 2, previousPath);
      assert.throws(() => resolveRepoRoot(process.cwd()), /Unable to determine git repo root: git gave no answer \(exit 2\)/);
      assert.throws(() => mergeBase(process.cwd(), "a", "b"), /exit 2/);
      assert.throws(() => listChangedPaths(process.cwd(), "a", "b", ".agents/pm"), /exit 2/);
      assert.throws(() => listChangedPaths(process.cwd(), undefined, "b", ".agents/pm"), /exit 2/);
      assert.throws(() => readBlob(process.cwd(), "dead", "x"), /exit 2/);
      assert.throws(() => checkAttrMerge(process.cwd(), ["x"]), /exit 2/);
    } finally {
      if (previousPath === undefined) delete process.env.PATH;
      else process.env.PATH = previousPath;
      await rm(fakeBin, { recursive: true, force: true });
    }
  });

  test("a missing git binary surfaces the spawn error rather than an empty change set", async (t) => {
    if (process.platform === "win32") {
      t.skip("POSIX PATH override is not the Windows git lookup path");
      return;
    }
    const fakeBin = await mkdtemp(join(tmpdir(), "pm-brief-nogit-"));
    const previousPath = process.env.PATH;
    try {
      process.env.PATH = fakeBin;
      assert.throws(() => resolveRepoRoot(process.cwd()), /compares the trackers of two Git branches, but no git program could be started from the PATH/);
      assert.throws(() => resolveRef(process.cwd(), "HEAD"), /spawn.*ENOENT|unknown ref/i);
    } finally {
      if (previousPath === undefined) delete process.env.PATH;
      else process.env.PATH = previousPath;
      await rm(fakeBin, { recursive: true, force: true });
    }
  });

  test("check-attr lines without the merge marker are ignored", async (t) => {
    if (process.platform === "win32") {
      t.skip("POSIX PATH override is not the Windows git lookup path");
      return;
    }
    const fakeBin = await mkdtemp(join(tmpdir(), "pm-brief-attr-git-"));
    const previousPath = process.env.PATH;
    try {
      const fakeGit = join(fakeBin, "git");
      await writeFile(
        fakeGit,
        [
          "#!/bin/sh",
          "echo 'not a merge line'",
          "echo '.agents/pm/history/x.jsonl: merge: pm-history'",
          "exit 0",
          "",
        ].join("\n"),
        "utf8",
      );
      await chmod(fakeGit, 0o755);
      process.env.PATH = `${fakeBin}:${previousPath ?? ""}`;
      const resolved = checkAttrMerge(process.cwd(), [
        ".agents/pm/history/x.jsonl",
        ".agents/pm/tasks/x.toon",
      ]);
      assert.equal(resolved.get(".agents/pm/history/x.jsonl"), "pm-history");
      assert.equal(resolved.has(".agents/pm/tasks/x.toon"), false);
    } finally {
      if (previousPath === undefined) delete process.env.PATH;
      else process.env.PATH = previousPath;
      await rm(fakeBin, { recursive: true, force: true });
    }
  });
});

describe("brief diverge command covers default refs, text/slack, unrelated histories, and root toons", () => {
  test("an explicit base with omitted --head defaults to HEAD and text/slack renderers persist", async () => {
    const { commands } = await activateBrief();
    const json = (await runRegisteredCommandForTest(commands, {
      command: "brief diverge",
      options: { base: "HEAD", format: "json" },
      global: { json: false },
      pmRoot: repoPmRoot(),
    })).result as { output?: string };
    const summary = JSON.parse(String(json.output)) as { head?: string; verdict?: string };
    assert.equal(summary.head, "HEAD");
    assert.equal(typeof summary.verdict, "string");

    const outputDir = await mkdtemp(join(tmpdir(), "pm-brief-diverge-formats-"));
    try {
      const textPath = join(outputDir, "diverge.txt");
      const text = (await runRegisteredCommandForTest(commands, {
        command: "brief diverge",
        options: { base: "HEAD", head: "HEAD", format: "text", output: textPath },
        global: { json: false },
        pmRoot: repoPmRoot(),
      })).result as { ok?: boolean; format?: string; output?: string };
      assert.equal(text.ok, true);
      assert.equal(text.format, "text");
      assert.match(readFileSync(textPath, "utf8"), /No pm item divergence between HEAD and HEAD|Divergence: HEAD/);


      const slack = (await runRegisteredCommandForTest(commands, {
        command: "brief diverge",
        options: { base: "HEAD", head: "HEAD", format: "slack" },
        global: { json: false },
        pmRoot: repoPmRoot(),
      })).result as { output?: string };
      assert.match(String(slack.output), /No pm item divergence between HEAD and HEAD|\*Divergence:/);
    } finally {
      await rm(outputDir, { recursive: true, force: true });
    }
  });

  test("unrelated histories, a root-level toon, and a blank driver config still produce a verdict", async () => {
    const tmpDir = await mkdtemp(join(tmpdir(), "pm-brief-unrelated-"));
    const previousCwd = process.cwd();
    try {
      const git = assertFixtureCommand(tmpDir, "git");
      const pm = assertFixtureCommand(tmpDir, INSTALLED_PM_BIN);
      initGitFixture(git, "test@example.invalid", "pm-brief test", "main");
      const pmPath = join(tmpDir, ".agents", "pm");
      pm(["init", "--pm-path", pmPath]);
      await writeFile(join(tmpDir, "orphan.toon"), "id: orphan\n");
      git(["add", "-A"]);
      git(["commit", "-m", "root a"]);
      git(["checkout", "--orphan", "other"]);
      git(["rm", "-rq", "--cached", "."]);
      pm(["init", "--pm-path", pmPath]);
      pm(["--pm-path", pmPath, "create", "--title", "Other", "--type", "Task", "--author", "agent-b", "--json"]);
      git(["add", "-A"]);
      git(["commit", "-m", "root b"]);
      const { commands } = await activateBrief();
      process.chdir(tmpDir);
      const result = (await runRegisteredCommandForTest(commands, {
        command: "brief diverge",
        args: ["main"],
        options: { head: "other", format: "json", "include-clean": true },
        global: { json: false },
        pmRoot: ".agents/pm",
      })).result as { output?: string };
      const summary = JSON.parse(String(result.output)) as {
        unrelatedHistories?: boolean;
        verdict?: string;
        items?: Array<{ id: string }>;
      };
      assert.equal(summary.unrelatedHistories, true);
      assert.equal(typeof summary.verdict, "string");
      git(["config", "merge.pm-history.driver", "history-driver"]);
      git(["config", "merge.pm-item-toon.driver", "   "]);
      const runDiverge = async () => (await runRegisteredCommandForTest(commands, {
        command: "brief diverge", options: { format: "json", head: "other" },
        global: { json: false }, pmRoot: pmPath,
      })).result as { base: string; fence: { driversConfigured: boolean } };
      const blank = await runDiverge();
      assert.equal(blank.base, "main");
      assert.equal(blank.fence.driversConfigured, false);
      git(["config", "--unset", "merge.pm-item-toon.driver"]);
      assert.equal((await runDiverge()).fence.driversConfigured, false);
      if (process.platform !== "win32") {
        const previousPath = process.env.PATH;
        const bin = join(tmpDir, "bin");
        await mkdir(bin);
        // A failed Git process can leave partial stdout. Keep the other Git reads real.
        await writeFile(join(bin, "git"), [
          "#!/bin/sh",
          'if [ "$1 $2 $3" = "config --get merge.pm-item-toon.driver" ]; then',
          '  echo "partial driver command"',
          "  exit 2",
          "fi",
          'PATH="$BRIEF_ORIGINAL_GIT_PATH" exec git "$@"',
        ].join("\n"), { mode: 0o755 });
        process.env.BRIEF_ORIGINAL_GIT_PATH = previousPath ?? "";
        process.env.PATH = `${bin}:${previousPath ?? ""}`;
        try {
          assert.equal((await runDiverge()).fence.driversConfigured, false);
        } finally {
          delete process.env.BRIEF_ORIGINAL_GIT_PATH;
          if (previousPath === undefined) delete process.env.PATH;
          else process.env.PATH = previousPath;
        }
      }
    } finally {
      process.chdir(previousCwd);
      await rm(tmpDir, { recursive: true, force: true });
    }
  });
});

test("failed pm JSON parsing gives the reason and quotes no part of an address", () => {
  for (const [output, message] of [
    ["https://u:p@x", "Unexpected token 'h', the output is not valid JSON"],
    ["https://user:a-long-password@host.example/path", "Unexpected token 'h', the output is not valid JSON"],
    ['[1, https://user:a-long-password@host.example/path]', "Unexpected token 'h', the output is not valid JSON"],
    ['["ssh://me:pw@h", x]', "Unexpected token 'x', the output is not valid JSON"],
    ["Error: no tracker here", "Unexpected token 'E', \"Error: no \"... is not valid JSON"],
  ] as const) {
    assert.throws(() => parsePmItemsOutput(output), { message: `Unable to parse pm item JSON: ${message}` });
    assert.throws(() => parseActivitySinceOutput(output), { message: `Unable to parse pm activity JSON: ${message}` });
  }
});

test("activity retains the real pm refusal and its refresh command reapplies the author filter", async (t) => {
  const { pmRoot, client } = await nativeWorkspace(t, "brief-activity-diagnostic-", "activity");
  assert.throws(() => readActivitySince(pmRoot, { from: "invalid" }), /Invalid --from value/);
  for (const [address, shown] of [["ssh://me:pass@host.example", "ssh://[redacted]@host.example"], ["postgres://me:it's@host.example", "postgres://[redacted]@host.example"]] as const) {
    assert.throws(() => readActivitySince(pmRoot, { from: address }), (error: unknown) =>
      error instanceof CommandError && error.message.includes(shown) && !error.message.includes(address));
  }

  const kept = await client.create({ type: "Task", title: "Kept event" });
  const excluded = await client.create({ type: "Task", title: "Excluded event", author: "other" });
  const { commands } = await activateBrief();
  const result = await runRegisteredCommandForTest(commands, {
    command: "brief since", args: ["1d"], pmRoot,
    options: { by: "fixture", format: "text" }, global: { json: false },
  });
  const { output, items } = result.result as { output: string; items: Array<{ id: string; title: string }> };
  assert.match(output, /^Refresh: pm brief since 1d --by fixture$/m);
  for (const [author, quoted] of [["100%", "100%"], ["Mary O'Neil", `"Mary O'Neil"`], ["$HOME 'x'", String.raw`'$HOME '\''x'\'''`]] as const) {
    await client.create({ type: "Task", title: "Quoted author", author });
    const named = await runRegisteredCommandForTest(commands, {
      command: "brief since", args: ["1d"], pmRoot, options: { by: author, format: "text" }, global: { json: false },
    });
    const refresh = /^Refresh: (.+)$/m.exec((named.result as { output: string }).output)?.[1] ?? "";
    assert.equal(refresh, `pm brief since 1d --by ${quoted}`);
    // A standard Windows installation has no sh.
    if (process.platform !== "win32") {
      const words = execFileSync("sh", ["-c", `for word in ${refresh}; do printf '%s\\n' "$word"; done`], { encoding: "utf8" });
      assert.deepEqual(words.trimEnd().split("\n"), ["pm", "brief", "since", "1d", "--by", author]);
    }
  }
  assert.equal(items.find(item => item.id === kept.item.id)?.title, "Kept event");
  assert.equal(items.some(item => item.id === excluded.item.id), false);
});

test("brief command can use its local SDK client when a caller omits the host binding", async (t) => {
  const { pmRoot, client } = await nativeWorkspace(t, "brief-no-host-sdk-", "fallback");
  await client.create({ type: "Task", title: "From the fallback tracker" });
  const { commands } = await activateBrief();
  const command = commands.handlers.find(handler => handler.command === "brief next");
  assert.ok(command);
  const result = await command.run({
    command: "brief next", args: [], options: {}, global: {}, pm_root: pmRoot,
  }) as { next: Array<{ title: string }> };
  assert.deepEqual(result.next.map(item => item.title), ["From the fallback tracker"]);
});

test("legacy merge paths lose their wrapping quotes and retain their requested side", async (t) => {
  const { workspace, pmRoot, client } = await nativeWorkspace(t, "brief-legacy-receipt-", "receipt");
  const git = assertFixtureCommand(workspace, "git");
  initGitFixture(git, "test@example.invalid", "pm-brief test", "main");
  const { item } = await client.create({ type: "Task", title: "Merge receipt fixture" });
  const itemPath = `.agents/pm/tasks/${item.id}.toon`;
  const directory = join(workspace, ".git", "pm-merge-receipts");
  await mkdir(directory);
  const paths = [
    { id: "legacy-single", stored: `'${itemPath}'`, expected: itemPath },
    { id: "legacy-double", stored: `"${itemPath}"`, expected: itemPath },
    { id: "legacy-mismatched", stored: `'${itemPath}"`, expected: `'${itemPath}"` },
  ];
  for (const { id, stored } of paths) {
    await writeFile(join(directory, `${id}.json`), JSON.stringify({
      version: 1, id, item_id: item.id, item_path: stored,
      preferred: "theirs", fields_from_theirs: [], union_fields: [],
      decisions: [{ field: "title", base: "Old", ours: "Keep both", theirs: "New", retained: "New", discarded: "Keep both" }],
      state: "pending", created_at: "2026-07-20T01:00:00Z",
    }));
  }
  const summary = await collectPendingMergeDecisions(pmRoot);
  const receipts = new Map(summary?.receipts.map(receipt => [receipt.receiptId, receipt]));
  for (const { id, expected } of paths) {
    assert.equal(receipts.get(id)?.itemPath, expected);
    assert.equal(receipts.get(id)?.preferred, "theirs");
  }
});

test("governance keeps scanning when the stale-work SDK rejects and an unnamed field contains a secret", async (t) => {
  const { pmRoot, client } = await nativeWorkspace(t, "brief-governance-fault-", "governance");
  const { item } = await client.create({ type: "Task", title: "Existing item" });
  const secret = "ghp_" + "a".repeat(36);
  // A library caller can pass legacy data whose timestamp cannot be coerced.
  const stored = { ...item, status: "in_progress", updated_at: Symbol("invalid timestamp") as unknown as string, "": secret };
  const summary = await collectGovernanceSignals([stored], { pmRoot });
  assert.deepEqual(summary.notChecked, ["stale work (TypeError)"]);
  assert.deepEqual(summary.secretFindings.map(({ field, rule }) => ({ field, rule })), [
    { field: "(unknown field)", rule: "github_token" },
  ]);
  assert.doesNotMatch(JSON.stringify(summary), /ghp_/);

  const custom = { ...item, extra: { get value() { throw null; } } };
  const withoutSecretScan = await collectGovernanceSignals([custom], { pmRoot });
  assert.deepEqual(withoutSecretScan.notChecked, ["secrets (unknown error)"]);
});

test("brief budget caps recent activity and reports the number omitted", async (t) => {
  const { pmRoot, client } = await nativeWorkspace(t, "brief-budget-activity-", "history");
  for (let index = 0; index < 12; index++) {
    await client.create({ type: "Task", title: `Activity item ${index}` });
  }
  const brief = buildBrief([], { pmRoot, workspace: "history", includeHistory: true, historyLimit: 12, tokenBudget: 4000 });
  assert.equal(brief.recentActivity?.length, 12);
  const compact = JSON.parse(renderBrief({ ...brief, budget: { ...brief.budget, requestedTokens: 480 } }, "json")) as AgentBrief;
  const retained = compact.recentActivity?.length ?? 0;
  assert.equal(retained, 4);
  assert.deepEqual(compact.recentActivity?.map(row => row.itemId), brief.recentActivity?.slice(0, retained).map(row => row.itemId));
  assert.equal(compact.omissions?.sections.recentActivity, 12 - retained);
});

test("delta and divergence preserve earliest and latest timestamps for reversed event input", () => {
  const early = "2026-07-20T01:00:00Z";
  const late = "2026-07-20T02:00:00Z";
  const delta = buildDelta([
    actEntry("pm-z", "update", late), actEntry("pm-z", "update", early), actEntry("pm-a", "update", early),
  ], new Map());
  assert.deepEqual(delta.items.map(item => item.id), ["pm-z", "pm-a"]);
  assert.equal(delta.items[0]?.firstTs, early);
  assert.equal(delta.items[0]?.lastTs, late);

  const divergence = classifyItemDivergence({
    id: "pm-item",
    ancestor: { events: [], itemPresent: true },
    base: { events: [divEvent("update", late), divEvent("update", early)], itemPresent: true },
    head: { events: [], itemPresent: true },
  });
  assert.equal(divergence.base.firstTs, early);
  assert.equal(divergence.base.lastTs, late);
});

test("resolveRepoRoot reports a Git process terminated by signal", { skip: process.platform === "win32" }, async () => {
  const directory = await mkdtemp(join(tmpdir(), "brief-interrupted-git-"));
  const git = join(directory, "git");
  await writeFile(git, '#!/bin/sh\nkill -TERM "$$"\n', { mode: 0o755 });
  const oldPath = process.env.PATH;
  try {
    process.env.PATH = directory;
    assert.throws(() => resolveRepoRoot(directory), /git gave no answer \(exit SIGTERM\)/);
  } finally {
    if (oldPath === undefined) delete process.env.PATH;
    else process.env.PATH = oldPath;
    await rm(directory, { recursive: true, force: true });
  }
});

test("direct command diagnostics keep unexpected dispatch failures typed and value-free", async (t) => {
  const { pmRoot } = await nativeWorkspace(t, "brief-dispatch-failure-", "dispatch");
  const { commands } = await activateBrief();
  for (const [command, args, message] of [
    ["brief alternatives", ["first", "second"], "alternatives tracker: Alternative comparison could not complete. Remedy: Run pm health and check tracker permissions before retrying"],
    ["brief follow-through", ["decision"], "follow-through tracker: Follow-through read failed. Remedy: Run pm health and retry against readable native state"],
  ] as const) {
    const handler = commands.handlers.find(row => row.command === command);
    assert.ok(handler);
    await assert.rejects(async () => handler.run({
      command, args: [...args], global: {}, pm_root: pmRoot, options: { tokenBudget: Symbol("invalid budget") },
    }), { message, exitCode: 2 });
  }
});
