import assert from "node:assert/strict";
import test, { describe } from "node:test";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { chmod, mkdir, mkdtemp, readdir, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { readSettings, resolveItemTypeRegistry } from "@unbrained/pm-cli/sdk";
import { activateExtensionForTest, runRegisteredCommandForTest } from "@unbrained/pm-cli/sdk/testing";
import { listMergeReceipts } from "@unbrained/pm-cli/sdk/merge";
import type { ExtensionActivationResult, ExtensionCapability, FlagDefinition } from "@unbrained/pm-cli/sdk/authoring";
import extension, {
  buildBrief,
  buildDelta,
  buildDivergence,
  changedFieldPaths,
  classifyItemDivergence,
  detectStaleContext,
  evaluateFence,
  checkAttrMerge,
  fenceProbePaths,
  eventKey,
  explainNextItems,
  extractRelationships,
  normalizeCheckpoint,
  parseHistoryJsonl,
  countMalformedLines,
  scanHistoryJsonl,
  pmRootRelFromCtx,
  detectDefaultBase,
  resolveRef,
  resolveRepoRoot,
  mergeBase,
  readBlob,
  listChangedPaths,
  parsePmItemsOutput,
  parseActivitySinceOutput,
  parseNextOrderedIdsOutput,
  parseRecentActivityOutput,
  readActivitySince,
  readNextOrderedIds,
  readPmItems,
  readRecentActivity,
  renderAgentPrompt,
  renderMarkdownBrief,
  renderMarkdownDelta,
  renderMarkdownDivergence,
  renderSlackBrief,
  renderSlackDelta,
  renderSlackDivergence,
  renderTextDelta,
  renderTextDivergence,
  selectNextItems,
  summarizeMomentum,
  summarizeRisks,
  buildDuplicateSweep,
  collapseDuplicatePairs,
  duplicateRemediationCommand,
  parseDuplicateThreshold,
  parseSinceTimestamp,
  renderMarkdownDuplicates,
  renderTextDuplicates,
  selectDuplicateCandidates,
  collectGovernanceSignals,
  governanceIsEmpty,
  renderTextGovernance,
  renderMarkdownGovernance,
  collectPendingMergeDecisions,
  mergeDecisionsIsEmpty,
  type DeltaActivityEntry,
  type DivergeEvent,
  type PmItem,
  type DuplicatePair,
  type DuplicatePairItem,
  type DuplicateSweepSummary,
  type SimilarItemMatch,
  type GovernanceSummary,
  type GovernanceDuplicateCluster,
  type MergeDecisionsSummary,
  type MergeDecisionEntry,
  type AgentBrief,
  type DeltaSummary,
} from "../index.ts";

/**
 * Capabilities the on-disk `manifest.json` declares.
 *
 * Read from the manifest rather than hard-coded so the tests activate under the
 * exact capability grant the published package ships with: a surface registered
 * without a matching manifest capability fails activation here the same way it
 * would in the CLI, instead of passing against a permissive stub.
 */
const MANIFEST_CAPABILITIES: readonly ExtensionCapability[] = (
  JSON.parse(
    readFileSync(join(dirname(fileURLToPath(import.meta.url)), "..", "manifest.json"), "utf8"),
  ) as { capabilities: ExtensionCapability[] }
).capabilities;

/** Latest project-local pm CLI used by real-workspace integration tests. */
const INSTALLED_PM_BIN = fileURLToPath(
  new URL(process.platform === "win32" ? "../node_modules/.bin/pm.cmd" : "../node_modules/.bin/pm", import.meta.url),
);

/** CLI entry point for fixtures, invoked via Node so it also works on Windows. */
const INSTALLED_PM_ENTRY = fileURLToPath(new URL("./dist/cli.js", import.meta.resolve("@unbrained/pm-cli/package.json")));

/** Shape of the `brief diverge` command result asserted by the wiring test. */
interface DivergeCommandResult {
  ok?: boolean;
  format?: string;
  output?: string;
  verdict?: string;
  pmBriefRendered?: boolean;
}

let cachedActivation: Promise<ExtensionActivationResult> | undefined;

/**
 * Activate pm-brief through pm's real extension loader, once per test process.
 *
 * Replaces the previous hand-built `api` doubles: those could not satisfy the
 * real `ExtensionApi` contract without casting, and silently skipped the
 * capability governance the host applies. Activation is deterministic and has no
 * side effects, so the result is memoized and shared across tests.
 */
function activateBrief(): Promise<ExtensionActivationResult> {
  cachedActivation ??= (async () => {
    const activation = await activateExtensionForTest(extension, {
      name: "pm-brief",
      capabilities: MANIFEST_CAPABILITIES,
    });
    assert.deepEqual(activation.failed, [], "extension activation must not fail");
    return activation;
  })();
  return cachedActivation;
}

/** Command paths registered by the extension, in registration order. */
async function registeredCommandPaths(): Promise<string[]> {
  return (await activateBrief()).registrations.commands.map((entry) => entry.command);
}

/** Flag definitions registered against one command path. */
async function registeredFlags(command: string): Promise<readonly FlagDefinition[]> {
  const entry = (await activateBrief()).registrations.flags.find(
    (candidate) => candidate.target_command === command,
  );
  assert.ok(entry, `flags should be registered for "${command}"`);
  return entry.flags;
}

/** Long-form flag names registered against one command path. */
async function registeredFlagLongs(command: string): Promise<(string | undefined)[]> {
  return (await registeredFlags(command)).map((flag) => flag.long);
}

const items: PmItem[] = [
  {
    id: "pm-a",
    title: "Ship release notes",
    type: "Task",
    status: "in_progress",
    priority: 1,
    assignee: "codex",
    tags: ["release"],
    updated_at: "2026-06-05T00:00:00Z",
    dependencies: [{ id: "pm-b", kind: "blocked_by" }],
    docs: ["docs/release.md"],
  },
  {
    id: "pm-b",
    title: "Approve changelog",
    type: "Decision",
    status: "open",
    priority: 0,
    updated_at: "2026-05-20T00:00:00Z",
  },
  {
    id: "pm-c",
    title: "Refactor old importer",
    type: "Feature",
    status: "open",
    priority: 3,
    updated_at: "2026-05-01T00:00:00Z",
    deadline: "2026-05-15T00:00:00Z",
  },
  {
    id: "pm-d",
    title: "Already done",
    type: "Task",
    status: "closed",
    priority: 0,
    updated_at: "2026-06-01T00:00:00Z",
  },
];

test("extension registers brief commands", async () => {
  assert.deepEqual(await registeredCommandPaths(), ["brief handoff create", "brief handoff show", "brief handoff ack", "brief handoff preview", "brief handoff repair", "brief handoff renew", "brief alternatives", "brief disclose", "brief action", "brief follow-through", "brief observation", "brief", "brief prompt", "brief next", "brief stale", "brief momentum", "brief since", "brief diverge", "brief duplicates", "brief governance"]);
  assert.ok((await registeredFlagLongs("brief handoff repair")).includes("--receiver"));
  assert.ok((await registeredFlagLongs("brief handoff renew")).includes("--input"));
  const nextFlags = await registeredFlagLongs("brief next");
  assert.ok(nextFlags.includes("--explain"));
  assert.ok(nextFlags.includes("--confidence"));
});

test("brief next command exposes explain flag", async () => {
  assert.ok((await registeredCommandPaths()).includes("brief next"), "brief next command should be registered");
  assert.ok((await registeredFlagLongs("brief next")).includes("--explain"));
});

test("no command redeclares a host-owned global flag", async () => {
  // Guards the whole surface, not just the one command that regressed:
  // registering any of these makes the host reject the command outright, and
  // the value must be read from ctx.global instead.
  const hostOwned = new Set([
    "--json",
    "--quiet",
    "--path",
    "--lean",
    "--id-only",
    "--author",
    "--no-changed-fields",
    "--full-changed-fields",
    "--pm-path",
  ]);
  const activation = await activateBrief();
  for (const registration of activation.registrations.flags) {
    for (const flag of registration.flags) {
      assert.ok(
        flag.long === undefined || !hostOwned.has(flag.long),
        `${registration.target_command} must not redeclare host-owned global flag ${flag.long}`,
      );
    }
  }
});

test("extractRelationships normalizes dependency fields", () => {
  assert.deepEqual(extractRelationships(items[0]!), [{ from: "pm-a", to: "pm-b", kind: "blocked_by" }]);
});

test("extractRelationships dedups blocked_by edges denormalized into dependencies + blocked_by", () => {
  // pm's `update --blocked-by <id>` writes the edge into BOTH item.dependencies
  // (a blocked_by-kind object) AND item.blocked_by (a string), so a naive parse
  // emits the same edge twice. The result must be a single deduped edge.
  const item = {
    id: "pm-x",
    title: "Doubled blocker",
    type: "Task",
    status: "open",
    dependencies: [{ id: "pm-y", kind: "blocked_by" }],
    blocked_by: "pm-y",
  } as (typeof items)[number];
  assert.deepEqual(extractRelationships(item), [{ from: "pm-x", to: "pm-y", kind: "blocked_by" }]);
});

test("item adapters ignore unsupported primitive relationship and link shapes", () => {
  const item: PmItem = {
    id: "pm-shapes",
    title: "Defensive item shapes",
    type: "Task",
    status: "open",
    dependencies: 42,
    docs: 42,
    deadline: "2027-12-31T00:00:00Z",
  };
  assert.deepEqual(extractRelationships(item), []);
  const next = selectNextItems([item], { generatedAt: "2026-06-06T00:00:00Z" });
  assert.equal(next[0]?.requiredContext.length, 0);
  assert.doesNotMatch(next[0]?.rankingReasons.join(",") ?? "", /deadline_/);
});

test("item adapters preserve legacy relationship and evidence-link object shapes", () => {
  const item: PmItem = {
    id: "pm-legacy-shapes",
    title: "  ",
    type: "  ",
    status: "  ",
    updated_at: "not-a-timestamp",
    deadline: "not-a-deadline",
    deps: [
      { to: "pm-to", kind: "requires" },
      { target: "pm-target", type: "relates_to" },
      { target_id: "pm-target-id" },
      { item_id: "pm-item-id" },
      { id: "pm-id" },
      { id: "" },
      { id: "pm-legacy-shapes" },
    ],
    docs: [{ url: "https://example.invalid/context" }, { href: "docs/legacy.md" }, { id: "pm-doc" }, {}],
    files: [{ path: "src/legacy.ts" }],
  };
  assert.deepEqual(extractRelationships(item), [
    { from: "pm-legacy-shapes", to: "pm-to", kind: "requires" },
    { from: "pm-legacy-shapes", to: "pm-target", kind: "relates_to" },
    { from: "pm-legacy-shapes", to: "pm-target-id", kind: "depends_on" },
    { from: "pm-legacy-shapes", to: "pm-item-id", kind: "depends_on" },
    { from: "pm-legacy-shapes", to: "pm-id", kind: "depends_on" },
    { from: "pm-legacy-shapes", to: "pm-legacy-shapes", kind: "depends_on" },
  ]);
  const [next] = buildBrief([item], { generatedAt: "2026-08-07T00:00:00Z", focusIds: [item.id] }).focus;
  assert.ok(next);
  assert.equal(next.title, "(untitled)");
  assert.equal(next.type, "Item");
  assert.equal(next.status, "unknown");
  assert.equal(next.whyNow, "blocked: resolve prerequisite before implementation");
  assert.deepEqual(next.requiredContext, [
    "dependency:pm-to",
    "dependency:pm-target",
    "dependency:pm-target-id",
    "dependency:pm-item-id",
    "dependency:pm-id",
    "dependency:pm-legacy-shapes",
    "dependent:pm-legacy-shapes",
    "https://example.invalid/context",
  ]);
  assert.ok(!next.requiredContext.includes("src/legacy.ts"), "the eight-entry context cap excludes later file evidence");
  assert.doesNotMatch(next.rankingReasons.join(","), /stale_days|deadline_/);
});

test("parsePmItemsOutput reports malformed CLI output as a command error", () => {
  assert.throws(
    () => parsePmItemsOutput("not-json"),
    (error: unknown) => error instanceof Error && error.name === "CommandError" && error.message.startsWith("Unable to parse pm item JSON:"),
  );
});

test("pm readers distinguish required tracker failures from optional ranking and history", () => {
  const missingTracker = join(tmpdir(), "pm-brief-intentionally-missing-tracker");
  assert.throws(() => readPmItems(missingTracker), /pm list --all|tracker_not_initialized|ENOENT|not found|does not exist/i);
  assert.throws(
    () => readActivitySince(missingTracker, { from: "2026-01-01T00:00:00Z" }),
    /pm activity|tracker_not_initialized|ENOENT|not found|does not exist/i,
  );
  assert.deepEqual(readNextOrderedIds(missingTracker, { limit: 0, assignee: "nobody" }), []);
  assert.deepEqual(readRecentActivity(missingTracker, 0), []);
});

test("pm output parsers reject malformed JSON and normalize canonical envelopes", () => {
  assert.deepEqual(parseNextOrderedIdsOutput("not-json"), []);
  assert.deepEqual(parseRecentActivityOutput("not-json"), []);
  assert.throws(() => parseActivitySinceOutput("not-json"), /Unable to parse pm activity JSON/);

  assert.deepEqual(parseNextOrderedIdsOutput(JSON.stringify({
    recommended: { id: "pm-a" },
    ready: [null, { id: "pm-b" }, { id: "" }],
    blocked: [{ id: "pm-a" }, { nope: true }],
  })), ["pm-a", "pm-b"]);
  assert.deepEqual(parseRecentActivityOutput(JSON.stringify({
    compact_activity: [
      null,
      { ts: "2026-08-07T10:00:00Z", author: "agent", op: "update", id: "pm-a", msg: "done" },
      { timestamp: "2026-08-07T09:00:00Z", operation: "create", item_id: "pm-b", message: "created" },
      { op: "ignored-without-timestamp" },
    ],
  }), 1), [{
    timestamp: "2026-08-07T10:00:00Z",
    author: "agent",
    operation: "update",
    itemId: "pm-a",
    message: "done",
  }]);
  assert.deepEqual(parseActivitySinceOutput(JSON.stringify({
    activity: [
      { ts: "2026-08-07T10:00:00Z", id: "pm-b", patch: "invalid" },
      null,
      { ts: "2026-08-07T09:00:00Z", id: "pm-a", op: "update", patch: [{ op: "replace", path: "/status", value: "closed" }] },
      { id: "missing-timestamp" },
    ],
  })).map((entry) => entry.id), ["pm-a", "pm-b"]);
});

test("pm item parser refuses answers that carry no completeness receipt", () => {
  // Legacy bare shapes (null, scalars, bare arrays) cannot prove completeness,
  // and consuming them silently is exactly the 2026.8.14 failure mode.
  for (const output of [
    "null",
    "42",
    JSON.stringify([{ id: "pm-array", title: "Array" }]),
  ]) {
    assert.throws(
      () => parsePmItemsOutput(output),
      (error: unknown) => error instanceof Error
        && error.name === "CommandError"
        && /invalid_envelope/.test(error.message)
        && /was refused/.test(error.message),
      `expected a refusal for ${output}`,
    );
  }
});

/** A real canonical complete-list envelope captured from the
 * installed CLI against this repository's own tracker, cached for the refusal
 * tests so the spawn happens once. Mutating one field of this envelope is how
 * the tests drive each refusal signal from the CLI's real answer shape rather
 * than a hand-written mock. */
let realListAllEnvelope: Record<string, unknown> | undefined;

function captureRealListAllEnvelope(): Record<string, unknown> {
  if (realListAllEnvelope === undefined) {
    const pmBin = process.env.PM_BIN ?? INSTALLED_PM_BIN;
    const result = spawnSync(
      pmBin,
      [
        "--pm-path",
        join(repoRoot(), ".agents", "pm"),
        "list",
        "--all",
        "--json",
        "--include-body",
        "--strict-read",
        "--no-truncate",
        "--output-budget",
        "unbounded",
        "--output-limit",
        "unbounded",
        "--output-include",
        "full",
      ],
      { encoding: "utf-8", maxBuffer: 64 * 1024 * 1024 },
    );
    assert.equal(result.status, 0, `capturing a real canonical list envelope failed: ${result.stderr}`);
    const parsed = JSON.parse(result.stdout) as Record<string, unknown>;
    assert.ok(Array.isArray(parsed.items) && parsed.items.length > 0, "the real envelope must carry items");
    // Assert the captured envelope is COMPLETE before the refusal table starts
    // mutating it. The refusal tests replace one field and assert the named
    // signal appears -- so if the live tracker ever returns a tripped signal of
    // its own (say `truncated: true` once it grows past the CLI output budget),
    // every one of them would still pass while refusing for the wrong reason,
    // and only the pass-through test would fail, with a message that does not
    // name the cause. Failing here instead names it exactly once.
    assert.equal(parsed.truncated, false, "captured envelope must not already be truncated");
    assert.equal(parsed.has_more, false, "captured envelope must not already report more rows");
    assert.equal(parsed.next_cursor, null, "captured envelope must not already carry a cursor");
    assert.equal(
      (parsed.completeness as Record<string, unknown> | undefined)?.status,
      "complete",
      "captured envelope must already report a complete read",
    );
    assert.equal(
      (parsed.omission_receipt as Record<string, unknown> | undefined)?.has_omissions,
      false,
      "captured envelope must not already report omitted field groups",
    );
    assert.equal(parsed.count, parsed.total, "captured envelope must return every matched row");
    assert.equal(
      (parsed.filters as Record<string, unknown> | undefined)?.status,
      "all",
      "captured envelope must explicitly select every lifecycle status",
    );
    assert.equal(
      (parsed.filters as Record<string, unknown> | undefined)?.strict_read,
      true,
      "captured envelope must prove strict source reads",
    );
    assert.equal(
      (parsed.filters as Record<string, unknown> | undefined)?.no_truncate,
      true,
      "captured envelope must prove its row ceiling was disabled",
    );
    realListAllEnvelope = parsed;
  }
  return realListAllEnvelope;
}

/** This repository's root, so the real tracker can be addressed without a cwd
 * dependency. */
function repoRoot(): string {
  return fileURLToPath(new URL("..", import.meta.url));
}

/** Stringify a mutated copy of the real envelope with exactly one receipt
 * field replaced, keeping every other byte the CLI produced. */
function realEnvelopeWith(override: Record<string, unknown>): string {
  return JSON.stringify({ ...captureRealListAllEnvelope(), ...override });
}

for (const [signal, override, expectedDetail] of [
  ["truncated", { truncated: true }, "page_incomplete"],
  ["has_more", { has_more: true }, "page_incomplete"],
  ["completeness.status", { completeness: { status: "partial", unreadable_item_count: 2, unreadable_directory_count: 0 } }, "source_incomplete"],
  ["omission_receipt.has_omissions", { omission_receipt: { has_omissions: true, omitted_field_group_count: 1, omitted_field_groups: ["body"] } }, "omission_receipt.has_omissions=true"],
  // The receipt must be PRESENT and say no omissions, not merely fail to say
  // otherwise. Every CLI at the declared `>=2026.8.20` peer floor emits it on
  // this read, so an absent or malformed one is an answer that cannot prove it
  // carried every field group -- not an older shape to tolerate.
  ["omission_receipt absent", { omission_receipt: undefined }, "omission_receipt=<missing>"],
  ["omission_receipt not a record", { omission_receipt: "nope" }, "omission_receipt=<missing>"],
  ["omission_receipt.has_omissions absent", { omission_receipt: { omitted_field_group_count: 0 } }, "omission_receipt.has_omissions=<missing>"],
  // A cursor means rows remain beyond this answer whether or not `has_more`
  // agrees; only `has_more` was being read, so a cursor alone was consumed.
  ["next_cursor present", { next_cursor: "eyJvZmZzZXQiOjEwfQ==" }, "page_incomplete"],
  // `total` is the pre-pagination match count; a canonical unbounded list that
  // returns fewer rows than it says matched is self-contradictory -- truncation
  // arriving without any of the flags that normally announce it.
  ["count/total mismatch", { count: 3 }, "count_mismatch"],
  ["count not numeric", { count: "3" }, "count_mismatch"],
] as const) {
  test(`parsePmItemsOutput refuses a real canonical list envelope whose ${signal} signal tripped`, () => {
    // Derive the expected counts from the MUTATED record, not the captured one:
    // the count/total cases override those very fields, and the refusal reports
    // what the envelope actually carried.
    const mutated = { ...captureRealListAllEnvelope(), ...override } as Record<string, unknown>;
    const shown = (value: unknown) => (typeof value === "number" ? value : "unknown");
    const expectedCounts = `count=${shown(mutated.count)} of total=${shown(mutated.total)}`;
    assert.throws(
      () => parsePmItemsOutput(realEnvelopeWith(override)),
      (error: unknown) => error instanceof Error
        && error.name === "CommandError"
        && error.message.includes(expectedDetail)
        && error.message.includes(expectedCounts),
      `the refusal must name the ${signal} signal and the counts`,
    );
  });
}

for (const [signal, override, expectedDetail] of [
  [
    "nonzero unreadable directory count",
    { completeness: { status: "complete", unreadable_item_count: 0, unreadable_directory_count: 1 } },
    "unreadable_directory_count=1",
  ],
  [
    "missing unreadable counters",
    { completeness: { status: "complete" } },
    "unreadable_item_count=<missing>",
  ],
  [
    "non-integer unreadable counter",
    { completeness: { status: "complete", unreadable_item_count: 0.5, unreadable_directory_count: 0 } },
    "unreadable_item_count=0.5",
  ],
  [
    "missing omission count",
    { omission_receipt: { has_omissions: false, omitted_field_groups: [] } },
    "omitted_field_group_count=<missing>",
  ],
  [
    "missing omission groups",
    { omission_receipt: { has_omissions: false, omitted_field_group_count: 0 } },
    "omitted_field_groups=<missing>",
  ],
  [
    "malformed omission groups",
    { omission_receipt: { has_omissions: false, omitted_field_group_count: 0, omitted_field_groups: "none" } },
    'omitted_field_groups="none"',
  ],
  ["malformed read-output receipt", { read_output: "none" }, "read_output=<missing>"],
  [
    "wrong read-output contract version",
    () => ({ read_output: { ...(captureRealListAllEnvelope().read_output as Record<string, unknown>), contract_version: 2 } }),
    "read_output.contract_version=2",
  ],
  [
    "wrong read-output command",
    () => ({ read_output: { ...(captureRealListAllEnvelope().read_output as Record<string, unknown>), command: "get" } }),
    'read_output.command="get"',
  ],
  [
    "budget overrun",
    () => ({ read_output: { ...(captureRealListAllEnvelope().read_output as Record<string, unknown>), within_budget: false } }),
    "read_output.within_budget=false",
  ],
  [
    "compacted rows",
    () => ({ read_output: { ...(captureRealListAllEnvelope().read_output as Record<string, unknown>), rows_compacted: true } }),
    "budget_compaction",
  ],
  [
    "omitted result",
    () => ({ read_output: { ...(captureRealListAllEnvelope().read_output as Record<string, unknown>), result_omitted: true } }),
    "budget_omission",
  ],
  [
    "missing requested dimensions",
    () => ({ read_output: { ...(captureRealListAllEnvelope().read_output as Record<string, unknown>), requested_dimensions: undefined } }),
    "read_output.requested_dimensions=<missing>",
  ],
  [
    "missing include dimension",
    () => ({ read_output: { ...(captureRealListAllEnvelope().read_output as Record<string, unknown>), requested_dimensions: ["amount", "cost"] } }),
    "requested_dimensions missing include",
  ],
  [
    "missing amount dimension",
    () => ({ read_output: { ...(captureRealListAllEnvelope().read_output as Record<string, unknown>), requested_dimensions: ["include", "cost"] } }),
    "requested_dimensions missing amount",
  ],
  [
    "missing cost dimension",
    () => ({ read_output: { ...(captureRealListAllEnvelope().read_output as Record<string, unknown>), requested_dimensions: ["include", "amount"] } }),
    "requested_dimensions missing cost",
  ],
  ["budget-exceeded disclosure", { output_budget_exceeded: { omitted_result: false } }, "output_budget_exceeded=<present>"],
  [
    "filtered status scope",
    () => ({ filters: { ...(captureRealListAllEnvelope().filters as Record<string, unknown>), status: "open" } }),
    "filtered_corpus",
  ],
  [
    "runtime filters",
    () => ({ filters: { ...(captureRealListAllEnvelope().filters as Record<string, unknown>), runtime_filters: { team: "one" } } }),
    "filtered_corpus",
  ],
  [
    "excluded terminal items",
    () => ({ filters: { ...(captureRealListAllEnvelope().filters as Record<string, unknown>), exclude_terminal: true } }),
    "terminal_items_excluded",
  ],
  [
    "unproven strict read",
    () => ({ filters: { ...(captureRealListAllEnvelope().filters as Record<string, unknown>), strict_read: false } }),
    "strict_read_unproven",
  ],
  [
    "bounded page",
    () => ({ filters: { ...(captureRealListAllEnvelope().filters as Record<string, unknown>), no_truncate: false } }),
    "page_incomplete",
  ],
  ["applied row limit", { applied_limit: 100 }, "page_incomplete"],
  ["projected rows", { projection: { mode: "compact", fields: ["id"] } }, "projection_incomplete"],
  ["cross-call session", { read_session: { served_item_ids: [] } }, "session_projection"],
] as const) {
  test(`parsePmItemsOutput refuses ${signal}`, () => {
    const resolvedOverride = typeof override === "function" ? override() : override;
    assert.throws(
      () => parsePmItemsOutput(realEnvelopeWith(resolvedOverride)),
      (error: unknown) => error instanceof Error && error.message.includes(expectedDetail),
      `the refusal must name ${expectedDetail}`,
    );
  });
}

test("parsePmItemsOutput lets every item of a real complete envelope flow through unchanged", () => {
  const envelope = captureRealListAllEnvelope();
  const items = envelope.items as unknown[];
  assert.deepEqual(parsePmItemsOutput(JSON.stringify(envelope)), items);
});

for (const [signal, override, expectedDetail] of [
  ["missing truncated receipt", { truncated: undefined }, "page_incomplete"],
  ["missing has_more receipt", { has_more: undefined }, "page_incomplete"],
  ["missing next_cursor receipt", { next_cursor: undefined }, "page_incomplete"],
  [
    "nonzero unreadable item count behind complete status",
    { completeness: { status: "complete", unreadable_item_count: 1, unreadable_directory_count: 0 } },
    "unreadable_item_count=1",
  ],
  [
    "contradictory omission count",
    { omission_receipt: { has_omissions: false, omitted_field_group_count: 1, omitted_field_groups: ["body"] } },
    "omitted_field_group_count=1",
  ],
  ["missing universal-output receipt", { read_output: undefined }, "read_output=<missing>"],
  [
    "compacted strings",
    {
      read_output: {
        ...(captureRealListAllEnvelope().read_output as Record<string, unknown>),
        strings_compacted: true,
      },
    },
    "budget_compaction",
  ],
  [
    "budget-truncation disclosure",
    { output_budget_truncation: { reason: "output_budget_reached" } },
    "output_budget_truncation=<present>",
  ],
] as const) {
  test(`parsePmItemsOutput refuses a real complete-list envelope with ${signal}`, () => {
    assert.throws(
      () => parsePmItemsOutput(realEnvelopeWith(override)),
      (error: unknown) => error instanceof Error && error.message.includes(expectedDetail),
      `the refusal must name ${expectedDetail}`,
    );
  });
}

test("parsePmItemsOutput refuses row-count disagreement and unusable identities", () => {
  const envelope = captureRealListAllEnvelope();
  const items = envelope.items as Array<Record<string, unknown>>;
  assert.throws(
    () => parsePmItemsOutput(realEnvelopeWith({ items: items.slice(1) })),
    /count_mismatch/,
  );
  assert.throws(
    () => parsePmItemsOutput(realEnvelopeWith({ items: [{ ...items[0], id: " " }, ...items.slice(1)] })),
    /invalid_item_id/,
  );
  assert.throws(
    () => parsePmItemsOutput(realEnvelopeWith({ items: [items[0], ...items], count: items.length + 1, total: items.length + 1 })),
    /duplicate_item_id/,
  );
});

test("readPmItems still reads this repository's real tracker end to end", () => {
  const items = readPmItems(join(repoRoot(), ".agents", "pm"));
  assert.ok(items.length > 0, "the real tracker read must return its items");
});

test("readPmItems invokes the exact canonical complete-corpus command", () => {
  const envelope = captureRealListAllEnvelope();
  let invoked: string[] | undefined;
  const items = readPmItems("/tracker", (args) => {
    invoked = args;
    const stdout = JSON.stringify(envelope);
    return { pid: 1, output: [null, stdout, ""], stdout, stderr: "", status: 0, signal: null };
  });
  assert.deepEqual(invoked, [
    "--pm-path",
    "/tracker",
    "list",
    "--all",
    "--json",
    "--include-body",
    "--strict-read",
    "--no-truncate",
    "--output-budget",
    "unbounded",
    "--output-limit",
    "unbounded",
    "--output-include",
    "full",
  ]);
  assert.deepEqual(items, envelope.items);
});

test("pm item parser refuses malformed rows and never falls back to an uncertified results array", () => {
  const envelope = captureRealListAllEnvelope();
  const items = envelope.items as Array<Record<string, unknown>>;
  assert.throws(
    () => parsePmItemsOutput(realEnvelopeWith({ items: [null, ...items.slice(1)] })),
    /invalid_item_id/,
  );
  assert.throws(
    () => parsePmItemsOutput(realEnvelopeWith({ items: undefined, results: items })),
    /invalid_envelope/,
  );
});

test("pm next parser tolerates sparse envelopes without inventing ids", () => {
  for (const output of ["null", "42", "[]", JSON.stringify({ recommended: "pm-a", ready: {}, blocked: null })]) {
    assert.deepEqual(parseNextOrderedIdsOutput(output), []);
  }
  assert.deepEqual(parseNextOrderedIdsOutput(JSON.stringify({
    recommended: { id: 42 },
    ready: [{ id: "pm-ready" }, { id: 42 }],
    blocked: [{ id: "pm-blocked" }],
  })), ["pm-ready", "pm-blocked"]);
});

test("compact activity parser supports legacy fields, defaults, bounds, and malformed envelopes", () => {
  assert.deepEqual(parseRecentActivityOutput("null"), []);
  assert.deepEqual(parseRecentActivityOutput(JSON.stringify({ compact_activity: "invalid" })), []);
  const legacy = parseRecentActivityOutput(JSON.stringify({
    activity: [
      42,
      { ts: "" },
      { timestamp: "2026-08-07T08:00:00Z" },
      { timestamp: "2026-08-07T09:00:00Z", author: "agent", operation: "create", item_id: "pm-legacy", message: "created" },
    ],
  }), 1000);
  assert.deepEqual(legacy, [
    { timestamp: "2026-08-07T08:00:00Z", author: undefined, operation: "activity", itemId: undefined, message: undefined },
    { timestamp: "2026-08-07T09:00:00Z", author: "agent", operation: "create", itemId: "pm-legacy", message: "created" },
  ]);
  assert.equal(parseRecentActivityOutput(JSON.stringify({ activity: legacy }), 0).length, 1);
  assert.deepEqual(parseRecentActivityOutput(JSON.stringify({
    compact_activity: [
      { ts: "2026-08-07T10:00:00Z", id: "pm-first" },
      { ts: "2026-08-07T09:00:00Z", id: "pm-second" },
      { ts: "2026-08-07T08:00:00Z", id: "pm-third" },
    ],
  }), 2).map((entry) => entry.itemId), ["pm-first", "pm-second"]);
  const overLimit = Array.from({ length: 101 }, (_, index) => ({
    timestamp: `2026-08-07T10:${String(index % 60).padStart(2, "0")}:00Z`,
    item_id: `pm-${String(index).padStart(3, "0")}`,
  }));
  assert.equal(parseRecentActivityOutput(JSON.stringify({ activity: overLimit }), 1000).length, 100);
});

test("full activity parser validates envelopes and preserves optional evidence", () => {
  assert.deepEqual(parseActivitySinceOutput("null"), []);
  assert.deepEqual(parseActivitySinceOutput(JSON.stringify({ activity: "invalid" })), []);
  const parsed = parseActivitySinceOutput(JSON.stringify({
    activity: [
      42,
      { ts: "", id: "pm-no-time" },
      { ts: "2026-08-07T10:00:00Z", id: "" },
      {
        ts: "2026-08-07T10:00:00Z",
        id: "pm-full",
        author: "agent",
        op: "update",
        patch: [],
        before_hash: "before",
        after_hash: "after",
        message: "updated",
      },
      { ts: "2026-08-07T10:00:00Z", id: "pm-defaults" },
    ],
  }));
  assert.deepEqual(parsed, [
    {
      ts: "2026-08-07T10:00:00Z",
      author: "agent",
      op: "update",
      id: "pm-full",
      patch: [],
      before_hash: "before",
      after_hash: "after",
      message: "updated",
    },
    {
      ts: "2026-08-07T10:00:00Z",
      author: undefined,
      op: "activity",
      id: "pm-defaults",
      patch: undefined,
      before_hash: undefined,
      after_hash: undefined,
      message: undefined,
    },
  ]);
});

test("selectNextItems ranks unblocked priority before blocked work", () => {
  const next = selectNextItems(items, { generatedAt: "2026-06-06T00:00:00Z", nextCount: 3 });
  assert.deepEqual(next.map((item) => item.id), ["pm-b", "pm-c"]);
  assert.ok(!next.some(item => item.id === "pm-a"));
});

test("selectNextItems honors the canonical pm next order over the local scorer", () => {
  // `pm next` supplies the authoritative ranking so `brief next` agrees with it.
  // Here the canonical order deliberately contradicts the local score ordering
  // (which would be pm-b, pm-c) to prove delegation wins after blocker checks.
  const next = selectNextItems(items, {
    generatedAt: "2026-06-06T00:00:00Z",
    nextCount: 3,
    nextOrder: ["pm-c", "pm-a", "pm-b"],
  });
  assert.deepEqual(next.map((item) => item.id), ["pm-c", "pm-b"]);
});

test("selectNextItems keeps candidates absent from pm next order after ranked ones", () => {
  // A partial canonical order (only pm-c) must place pm-c first; the rest keep
  // the deterministic local tiebreak among executable candidates.
  const next = selectNextItems(items, {
    generatedAt: "2026-06-06T00:00:00Z",
    nextCount: 5,
    nextOrder: ["pm-c"],
  });
  // pm-c is canonically ranked first; unranked pm-b follows, while blocked pm-a
  // remains held regardless of its position in the canonical order.
  assert.deepEqual(next.map((item) => item.id), ["pm-c", "pm-b"]);
});

test("explicit dependency-order overrides the canonical pm next order", () => {
  // `--dependency-order` is a deliberate override of the default ranking, so a
  // supplied nextOrder must not win: prerequisite-first sorting is preserved and
  // the blocked pm-a is never surfaced ahead of its prerequisites.
  const next = selectNextItems(items, {
    generatedAt: "2026-06-06T00:00:00Z",
    nextCount: 3,
    dependencyOrder: true,
    nextOrder: ["pm-a", "pm-b", "pm-c"],
  });
  assert.equal(next[0]?.id !== "pm-a", true, "blocked pm-a must not lead under dependency-order");
  // Matches the dedicated dependency-order behavior (prerequisites before dependents).
  assert.ok(!next.some(item => item.id === "pm-a"));
});

test("selectNextItems includes evidence-weighted ranking details", () => {
  const next = selectNextItems([
    ...items,
    {
      id: "pm-e",
      title: "Finish release gate",
      type: "Task",
      status: "open",
      priority: 1,
      updated_at: "2026-06-04T00:00:00Z",
      release: "2026.6.12",
      deadline: "2026-06-10T00:00:00Z",
      files: [{ path: "package.json" }, { path: "CHANGELOG.md" }],
    },
  ], { generatedAt: "2026-06-06T00:00:00Z", nextCount: 5 });
  const releaseGate = next.find((item) => item.id === "pm-e");
  assert.ok(releaseGate);
  assert.ok(releaseGate.rankingScore > 0);
  assert.ok(releaseGate.confidence >= 70);
  assert.ok(releaseGate.rankingReasons.includes("unblocked"));
  assert.ok(releaseGate.rankingReasons.includes("release:2026.6.12"));
  assert.ok(releaseGate.rankingReasons.includes("linked_evidence:2"));

  const duplicateEvidence = selectNextItems([{
    id: "pm-link",
    title: "Avoid duplicate evidence",
    type: "Task",
    status: "open",
    priority: 1,
    docs: ["docs/context.md"],
    files: [{ path: "docs/context.md" }],
  }], { generatedAt: "2026-06-06T00:00:00Z", nextCount: 1 });
  assert.ok(duplicateEvidence[0]?.rankingReasons.includes("linked_evidence:1"));
});

test("selectNextItems supports dependency-first ordering for prerequisite planning", () => {
  const dependencyItems: PmItem[] = [
    {
      id: "pm-a",
      title: "Implement parser",
      type: "Task",
      status: "open",
      priority: 2,
      updated_at: "2026-06-05T00:00:00Z",
      deps: ["pm-b"],
    },
    {
      id: "pm-b",
      title: "Define schema",
      type: "Task",
      status: "open",
      priority: 2,
      updated_at: "2026-06-04T00:00:00Z",
    },
    {
      id: "pm-c",
      title: "Add parser tests",
      type: "Task",
      status: "open",
      priority: 2,
      updated_at: "2026-06-03T00:00:00Z",
      deps: ["pm-a"],
    },
  ];
  const next = selectNextItems(dependencyItems, {
    generatedAt: "2026-06-06T00:00:00Z",
    dependencyOrder: true,
    nextCount: 3,
  });
  assert.deepEqual(next.map((item) => item.id), ["pm-b"]);
});

test("selectNextItems does not penalize work blocked only by closed items", () => {
  const next = selectNextItems([
    {
      id: "pm-y",
      title: "Continue implementation",
      type: "Task",
      status: "open",
      priority: 1,
      updated_at: "2026-06-05T00:00:00Z",
      blocked_by: [{ id: "pm-z", kind: "blocked_by" }],
    },
    {
      id: "pm-z",
      title: "Closed prerequisite",
      type: "Task",
      status: "closed",
      priority: 1,
      updated_at: "2026-06-01T00:00:00Z",
    },
  ], { generatedAt: "2026-06-06T00:00:00Z", nextCount: 1 });
  assert.equal(next[0]?.id, "pm-y");
  assert.equal(next[0]?.whyNow, "priority 1");
  assert.ok(next[0]?.rankingReasons.includes("unblocked"));
  assert.ok(!next[0]?.rankingReasons.some((reason) => reason.startsWith("blocked_by_active_dependency")));
});

test("selectNextItems keeps overdue deadlines more urgent than due-today deadlines", () => {
  const next = selectNextItems([
    {
      id: "pm-overdue",
      title: "Overdue release gate",
      type: "Task",
      status: "open",
      priority: 1,
      updated_at: "2026-06-05T00:00:00Z",
      deadline: "2026-06-05T00:00:00Z",
    },
    {
      id: "pm-today",
      title: "Due today release gate",
      type: "Task",
      status: "open",
      priority: 1,
      updated_at: "2026-06-05T00:00:00Z",
      deadline: "2026-06-06T23:00:00Z",
    },
  ], { generatedAt: "2026-06-06T12:00:00Z", nextCount: 2 });
  assert.deepEqual(next.map((item) => item.id), ["pm-overdue", "pm-today"]);
  assert.ok((next[0]?.rankingScore ?? 0) > (next[1]?.rankingScore ?? 0));
  assert.ok(next[0]?.rankingReasons.some((reason) => reason.startsWith("deadline_overdue:")));
});

test("explainNextItems provides score breakdown and dependency signals", () => {
  const explained = explainNextItems(items, { generatedAt: "2026-06-06T00:00:00Z", nextCount: 3 });
  assert.deepEqual(explained.map((entry) => entry.item.id), ["pm-b", "pm-c"]);
  assert.equal(explained[0]?.activeDependents, 1);
  assert.ok(explained.every(entry => entry.score.blocked === 45));
  assert.ok(buildBrief(items, { focusIds: ["pm-a"] }).focus[0].rankingReasons.includes("blocked_by_active_dependency:1"));
  for (const entry of explained) {
    const { total, ...components } = entry.score;
    const componentTotal = Object.values(components).reduce((sum, value) => sum + value, 0);
    assert.equal(total, Math.round(componentTotal));
  }
});

test("explainNextItems deduplicates repeated relationship signals", () => {
  const explained = explainNextItems([
    {
      id: "pm-work",
      title: "Implement duplicate relationship handling",
      type: "Task",
      status: "open",
      priority: 1,
      deps: ["pm-dep", "pm-dep"],
    },
    {
      id: "pm-dep",
      title: "Single prerequisite",
      type: "Task",
      status: "open",
      priority: 2,
    },
  ], { generatedAt: "2026-06-06T00:00:00Z", nextCount: 2 });
  assert.deepEqual(explained.map(entry => entry.item.id), ["pm-dep"]);
  assert.equal(explained[0].activeDependents, 1);
  assert.deepEqual(explained[0].item.dependentIds, ["pm-work"]);
  assert.equal(explained[0].score.dependents, 8);
});

test("next-work defaults and filters preserve only matching open work", () => {
  const candidates: PmItem[] = [
    { id: "pm-current", title: "Current unprioritized work", type: "Task", status: "open", assignee: "agent-a" },
    { id: "pm-stale", title: "Stale unprioritized work", type: "Task", status: "blocked", assignee: "agent-a", updated_at: "2026-01-01T00:00:00Z" },
    { id: "pm-other", title: "Other assignee", type: "Task", status: "open", assignee: "agent-b" },
    { id: "pm-closed", title: "Closed work", type: "Task", status: "closed", assignee: "agent-a" },
  ];

  const defaults = selectNextItems(candidates);
  assert.equal(defaults.length, 3);
  assert.ok(defaults.every((item) => item.id !== "pm-closed"));

  const filtered = selectNextItems(candidates, {
    generatedAt: "2026-06-06T00:00:00Z",
    assignee: "agent-a",
    statuses: ["blocked"],
  });
  assert.deepEqual(filtered.map((item) => item.id), ["pm-stale"]);
  assert.equal(filtered[0]?.whyNow, "updated 156 day(s) ago");

  const current = selectNextItems([candidates[0]!], { generatedAt: "2026-06-06T00:00:00Z" });
  assert.equal(current[0]?.whyNow, "active open work");
  assert.equal(explainNextItems(candidates, { assignee: "missing" }).length, 0);
});

test("detectStaleContext reports stale open work only", () => {
  const stale = detectStaleContext(items, { generatedAt: "2026-06-06T00:00:00Z", staleDays: 7 });
  assert.deepEqual(stale.map((item) => item.itemId), ["pm-c", "pm-b"]);
});

test("summarizeRisks includes blockers, overdue deadlines and stale context", () => {
  const risks = summarizeRisks(items, { generatedAt: "2026-06-06T00:00:00Z", staleDays: 7 });
  assert.ok(risks.some((risk) => risk.itemId === "pm-a" && risk.reason === "blocked by visible dependency"));
  assert.ok(risks.some((risk) => risk.itemId === "pm-c" && risk.reason.includes("deadline passed")));
  assert.ok(risks.some((risk) => risk.itemId === "pm-b" && risk.reason.includes("stale context")));
});

test("buildBrief creates deterministic agent brief with suggestions", () => {
  const brief = buildBrief(items, {
    generatedAt: "2026-06-06T00:00:00Z",
    focusIds: ["pm-a"],
    tokenBudget: 4000,
    pmRoot: ".agents/pm",
    pmVersion: "2026.6.6",
  });
  assert.equal(brief.workspace.itemCount, 4);
  assert.deepEqual(brief.focus.map((item) => item.id), ["pm-a"]);
  assert.deepEqual(brief.blockers, [{ itemId: "pm-a", blockedBy: "pm-b", kind: "blocked_by", title: "Approve changelog", status: "open" }]);
  assert.ok(brief.decisionsNeeded.some((item) => item.id === "pm-b"));
  assert.ok(brief.recommendedPmUpdates.some((update) => update.command.startsWith("pm append pm-c")));
  assert.equal(brief.budget.truncated, false);
});

test("buildBrief adds insights for missing focus and empty filtered results", () => {
  const brief = buildBrief(items, {
    generatedAt: "2026-06-06T00:00:00Z",
    focusIds: ["pm-missing", "pm-d"],
    assignee: "nobody",
  });
  const messages = brief.insights?.map((insight) => insight.message) ?? [];
  assert.ok(messages.some((message) => message.includes("requested focus id(s) were not found")));
  assert.ok(messages.some((message) => message.includes("closed focus item(s) were omitted")));
  assert.ok(messages.some((message) => message.includes("no open work matched filters")));
  const suggestions = brief.insights?.flatMap((insight) => insight.suggestion ? [insight.suggestion] : []) ?? [];
  assert.ok(suggestions.includes("pm get pm-missing"));
  assert.ok(suggestions.includes("pm brief --format markdown"));
});

test("buildBrief explains empty workspaces and filters that narrow a non-empty result", () => {
  const empty = buildBrief([], { generatedAt: "2026-06-06T00:00:00Z" });
  assert.deepEqual(empty.insights, [{
    level: "info",
    message: "no open work items are available in this workspace",
    suggestion: "pm list --status open --limit 20",
  }]);

  const narrowed = buildBrief(items.map(item => item.id === "pm-c" ? { ...item, assignee: "codex" } : item), {
    generatedAt: "2026-06-06T00:00:00Z",
    assignee: "codex",
    nextCount: 4,
  });
  assert.ok(narrowed.next.length > 0);
  assert.ok(narrowed.next.length < 4);
  assert.ok(narrowed.insights?.some((insight) => insight.message.includes("filters narrowed next-work candidates")));
});

test("focus selection deduplicates mixed selectors and summarizes omitted requests", () => {
  const focused = buildBrief(items, {
    generatedAt: "2026-06-06T00:00:00Z",
    focusIds: ["pm-a", "pm-a", "pm-missing-a", "pm-missing-b", "pm-missing-c", "pm-missing-d", "pm-d"],
    focusTypes: ["task", "TASK"],
    includeClosed: true,
    assignee: "nobody",
    statuses: ["blocked"],
  });
  assert.equal(new Set(focused.focus.map((item) => item.id)).size, focused.focus.length);
  assert.ok(focused.focus.some((item) => item.id === "pm-d"));
  assert.ok(focused.insights?.some((insight) => insight.message.includes("pm-missing-a, pm-missing-b, pm-missing-c (+1 more)")));
  assert.ok(focused.insights?.some((insight) => insight.message.includes("assignee=nobody, status=blocked")));
  assert.ok(!focused.insights?.some((insight) => insight.message.includes("closed focus item(s) were omitted")));
});

test("buildBrief does not emit executable guidance for an unsafe focus id", () => {
  const brief = buildBrief(items, { focusIds: ["pm-missing;echo-pwned"] });
  const missingFocus = brief.insights?.find((insight) => insight.message.includes("requested focus id(s) were not found"));
  assert.ok(missingFocus);
  assert.equal(missingFocus.suggestion, undefined);
});

test("buildBrief compacts when token budget is small", () => {
  const brief = buildBrief(items, { generatedAt: "2026-06-06T00:00:00Z", tokenBudget: 500 });
  assert.equal(brief.budget.truncated, true);
  assert.ok(brief.next.length <= 3);
});

test("detectStaleContext allows a zero-day threshold for immediate freshness checks", () => {
  const stale = detectStaleContext(items, { generatedAt: "2026-06-06T00:00:00Z", staleDays: 0 });
  assert.deepEqual(stale.map((item) => item.itemId), ["pm-c", "pm-b", "pm-a"]);
});

test("renderMarkdownBrief emits stable agent sections", () => {
  const markdown = renderMarkdownBrief(buildBrief(items, {
    generatedAt: "2026-06-06T00:00:00Z",
    focusIds: ["pm-a"],
    pmVersion: "2026.6.6",
  }));
  assert.match(markdown, /^# pm brief/);
  assert.match(markdown, /## Next Work/);
  assert.match(markdown, /score \d+; confidence \d+/);
  assert.match(markdown, /pm-a blocked_by pm-b Approve changelog \(open\)/);
  assert.match(markdown, /Recommended PM Updates/);
});

test("renderMarkdownBrief includes brief insights section when available", () => {
  const markdown = renderMarkdownBrief(buildBrief(items, {
    generatedAt: "2026-06-06T00:00:00Z",
    focusIds: ["pm-missing"],
  }));
  assert.match(markdown, /## Brief Insights/);
  assert.match(markdown, /requested focus id\(s\) were not found/);
  assert.match(markdown, /suggestion: `pm get pm-missing`/);
});

test("brief renderers explain an empty workspace without inventing context", () => {
  const brief = buildBrief([], { generatedAt: "2026-06-06T00:00:00Z" });
  const markdown = renderMarkdownBrief(brief);
  assert.match(markdown, /_No open work matched the filters\._/);
  assert.match(markdown, /_No focus items\._/);
  assert.match(markdown, /_No visible blockers\._/);
  assert.match(markdown, /_No risks detected from visible pm metadata\._/);
  assert.match(markdown, /_No stale open items detected\._/);
  assert.match(markdown, /_No update suggestions\._/);

  const slack = renderSlackBrief(brief);
  assert.match(slack, /\*Next Work\*\n_No open work matched the filters\._/);
  assert.match(slack, /\*Focus\*\n_No focus items\._/);
  assert.match(slack, /\*Blockers\*\n_No visible blockers\._/);

  const prompt = renderAgentPrompt(brief);
  assert.match(prompt, /Next work:\n- No open work matched the filters\./);
  assert.match(prompt, /Focus context:\n- No explicit focus item\./);
  assert.match(prompt, /Blockers and risks:\n- No visible blockers or metadata risks\./);
  assert.match(prompt, /Suggested pm commands:\n- No suggested pm updates\./);
});

test("brief renderers preserve sparse optional metadata without placeholder text", () => {
  const brief: AgentBrief = buildBrief([
    { id: "pm-next", title: "Sparse next item", type: "Task", status: "open", priority: 1 },
  ], { generatedAt: "2026-06-06T00:00:00Z", focusIds: ["pm-next"] });
  brief.budget.truncated = true;
  brief.insights = [{ level: "info", message: "Sparse insight" }];
  brief.blockers = [{ itemId: "pm-next", blockedBy: "external-approval", kind: "blocked_by" }];
  brief.momentum = {
    windowDays: 7,
    closedCount: 1,
    byType: {},
    throughputPerDay: 0.14,
    recent: [{ id: "pm-closed", title: "Sparse close", type: "Task", closedAt: "2026-06-05T00:00:00Z" }],
  };
  brief.recentActivity = [
    { timestamp: "2026-06-05T12:00:00Z", operation: "refresh" },
    {
      timestamp: "2026-06-05T13:00:00Z",
      operation: "update",
      author: "agent-a",
      itemId: "pm-next",
      message: "Changed\nmetadata",
    },
  ];

  const markdown = renderMarkdownBrief(brief);
  assert.match(markdown, /- info: Sparse insight\n/);
  assert.match(markdown, /- pm-next blocked_by external-approval\n/);
  assert.match(markdown, /Closed 1 item\(s\).*day\(s\)\n/);
  assert.match(markdown, /- 2026-06-05T12:00:00Z refresh\n/);
  assert.match(markdown, /- 2026-06-05T13:00:00Z by agent-a update pm-next - Changed metadata\n/);
  assert.doesNotMatch(markdown, /undefined/);

  const slack = renderSlackBrief(brief);
  assert.match(slack, /budget \d+ ≈ \d+, trimmed/);
  assert.match(slack, /• info: Sparse insight\n/);
  assert.match(slack, /• `pm-next` blocked_by `external-approval`\n/);
  assert.match(slack, /• 2026-06-05T12:00:00Z refresh\n/);
  assert.match(slack, /• 2026-06-05T13:00:00Z by agent-a update `pm-next` — Changed metadata\n/);
  assert.doesNotMatch(slack, /undefined/);

  const prompt = renderAgentPrompt(brief);
  assert.match(prompt, /blocker: pm-next blocked_by external-approval\n/);
  assert.match(prompt, /- 2026-06-05T12:00:00Z refresh\n/);
  assert.match(prompt, /- 2026-06-05T13:00:00Z by agent-a update pm-next - Changed metadata\n/);
  assert.doesNotMatch(prompt, /undefined/);
});

test("renderAgentPrompt emits copy-pasteable next-turn instructions", () => {
  const prompt = renderAgentPrompt(buildBrief(items, {
    generatedAt: "2026-06-06T00:00:00Z",
    focusIds: ["pm-a"],
    pmVersion: "2026.6.12",
    tokenBudget: 2500,
  }));
  assert.match(prompt, /^You are continuing work in a pm-managed project\./);
  assert.match(prompt, /Next work:/);
  assert.match(prompt, /pm-b: Approve changelog/);
  assert.match(prompt, /score=\d+; confidence=\d+/);
  assert.match(prompt, /Suggested pm commands:/);
  assert.match(prompt, /pm append pm-c/);
  assert.match(prompt, /Record meaningful decisions, tests, and blockers in pm before handing off\./);

  const deduped = renderAgentPrompt(buildBrief([
    {
      id: "pm-context",
      title: "Condense duplicate context",
      type: "Task",
      status: "open",
      priority: 1,
      docs: ["docs/context.md"],
      files: [{ path: "docs/context.md" }],
    },
  ], {
    generatedAt: "2026-06-06T00:00:00Z",
    focusIds: ["pm-context"],
  }));
  assert.equal(deduped.match(/docs\/context\.md/g)?.length, 1);
});

test("extension registers --include-history, --history-limit, and --format slack flags", async () => {
  const flags = await registeredFlagLongs("brief");
  assert.ok(flags.includes("--include-history"));
  assert.ok(flags.includes("--history-limit"));
  const formatFlag = (await registeredFlags("brief")).find((flag) => flag.long === "--format");
  assert.match(formatFlag?.description ?? "", /slack/);
});

test("buildBrief omits recentActivity when includeHistory is not set", () => {
  const brief = buildBrief(items, { generatedAt: "2026-06-06T00:00:00Z", focusIds: ["pm-a"] });
  assert.equal(brief.recentActivity, undefined);
});

test("buildBrief includes recent activity when includeHistory is set", () => {
  const brief = buildBrief(items, {
    generatedAt: "2026-06-06T00:00:00Z",
    focusIds: ["pm-a"],
    includeHistory: true,
    historyLimit: 5,
    pmRoot: ".agents/pm",
  });
  assert.ok(Array.isArray(brief.recentActivity));
  for (const entry of brief.recentActivity ?? []) {
    assert.ok(typeof entry.timestamp === "string" && entry.timestamp.length > 0);
    assert.ok(typeof entry.operation === "string" && entry.operation.length > 0);
  }
});

test("readRecentActivity returns an array without throwing", () => {
  const activity = readRecentActivity(".agents/pm", 3);
  assert.ok(Array.isArray(activity));
  for (const entry of activity) {
    assert.ok(typeof entry.timestamp === "string");
    assert.ok(typeof entry.operation === "string");
  }
});

test("buildBrief highlights focus types alongside focus ids", () => {
  const brief = buildBrief(items, {
    generatedAt: "2026-06-06T00:00:00Z",
    focusTypes: ["decision"],
  });
  assert.ok(brief.focus.some((item) => item.id === "pm-b"));
  assert.ok(brief.focus.some((item) => item.type === "Decision"));
});

test("type focus silently excludes closed matches without claiming explicit focus ids were omitted", () => {
  const brief = buildBrief([
    ...items,
    { id: "pm-closed-decision", title: "Archived decision", type: "Decision", status: "closed", priority: 2 },
  ], {
    generatedAt: "2026-06-06T00:00:00Z",
    focusTypes: ["decision"],
  });
  assert.ok(!brief.focus.some((item) => item.id === "pm-closed-decision"));
  assert.ok(!(brief.insights ?? []).some((insight) => insight.message.includes("pm-closed-decision")));
});

test("buildBrief focus types combine with explicit focus ids", () => {
  const brief = buildBrief(items, {
    generatedAt: "2026-06-06T00:00:00Z",
    focusIds: ["pm-a"],
    focusTypes: ["decision"],
  });
  assert.deepEqual(brief.focus.map((item) => item.id), ["pm-a", "pm-b"]);
});

test("renderSlackBrief emits Slack-formatted bold headers and bullet items", () => {
  const brief = buildBrief(items, {
    generatedAt: "2026-06-06T00:00:00Z",
    focusIds: ["pm-a"],
    includeHistory: true,
    pmRoot: ".agents/pm",
    pmVersion: "2026.6.13",
  });
  brief.recentActivity = [{ timestamp: "2026-06-05T12:00:00Z", operation: "comment", itemId: "pm-a" }];
  const slack = renderSlackBrief(brief);
  assert.match(slack, /^\*pm brief\*/);
  assert.match(slack, /\*Next Work\*/);
  assert.match(slack, /\*Focus\*/);
  assert.match(slack, /\*Blockers\*/);
  assert.match(slack, /\*Risks\*/);
  assert.match(slack, /\*Stale Context\*/);
  assert.match(slack, /• `pm-b` Approve changelog/);
  assert.match(slack, /`pm-a` blocked_by `pm-b` Approve changelog/);
  assert.doesNotMatch(slack, /`pm-b` pm-b Approve changelog/);
  assert.match(slack, /\*Recent Activity\*/);
  assert.ok(!slack.includes("# pm brief"));
  assert.ok(!slack.includes("## "));
});

test("renderSlackBrief omits Recent Activity section when history is not included", () => {
  const slack = renderSlackBrief(buildBrief(items, { generatedAt: "2026-06-06T00:00:00Z", focusIds: ["pm-a"] }));
  assert.ok(!slack.includes("*Recent Activity*"));
});

test("renderSlackBrief renders actionable brief insights", () => {
  const slack = renderSlackBrief(buildBrief(items, {
    generatedAt: "2026-06-06T00:00:00Z",
    focusIds: ["pm-missing"],
  }));
  assert.match(slack, /\*Brief Insights\*/);
  assert.match(slack, /• warning: requested focus id\(s\) were not found: pm-missing — `pm get pm-missing`/);
});

test("renderMarkdownBrief includes Recent Activity section when history is present", () => {
  const brief = buildBrief(items, {
    generatedAt: "2026-06-06T00:00:00Z",
    focusIds: ["pm-a"],
    includeHistory: true,
    pmRoot: ".agents/pm",
  });
  brief.recentActivity = [{ timestamp: "2026-06-05T12:00:00Z", operation: "comment", itemId: "pm-a" }];
  const markdown = renderMarkdownBrief(brief);
  assert.match(markdown, /## Recent Activity/);
});

test("renderAgentPrompt includes recent activity when history is present", () => {
  const brief = buildBrief(items, {
    generatedAt: "2026-06-06T00:00:00Z",
    focusIds: ["pm-a"],
    includeHistory: true,
    pmRoot: ".agents/pm",
  });
  brief.recentActivity = [{ timestamp: "2026-06-05T12:00:00Z", operation: "comment", itemId: "pm-a" }];
  const prompt = renderAgentPrompt(brief);
  assert.match(prompt, /Recent activity:/);
});

const momentumItems: PmItem[] = [
  { id: "pm-m1", title: "Fast task", type: "Task", status: "closed", created_at: "2026-06-06T00:00:00Z", closed_at: "2026-06-09T00:00:00Z" },
  { id: "pm-m2", title: "Slow issue", type: "Issue", status: "done", created_at: "2026-06-01T00:00:00Z", closed_at: "2026-06-08T00:00:00Z" },
  { id: "pm-m3", title: "Stale close (no closed_at)", type: "Task", status: "closed", updated_at: "2026-06-09T00:00:00Z" },
  { id: "pm-m4", title: "Old close outside window", type: "Task", status: "closed", created_at: "2026-04-01T00:00:00Z", closed_at: "2026-05-01T00:00:00Z" },
  { id: "pm-m5", title: "Still open", type: "Task", status: "open", created_at: "2026-06-05T00:00:00Z" },
];

test("summarizeMomentum counts closes within the window with cycle-time stats", () => {
  const momentum = summarizeMomentum(momentumItems, { generatedAt: "2026-06-10T00:00:00Z", completedDays: 7 });
  assert.equal(momentum.windowDays, 7);
  assert.equal(momentum.closedCount, 3);
  assert.deepEqual({ ...momentum.byType }, { Task: 2, Issue: 1 });
  assert.equal(momentum.throughputPerDay, 0.43);
  assert.ok(momentum.cycleTime);
  assert.equal(momentum.cycleTime?.sampleSize, 2);
  assert.equal(momentum.cycleTime?.medianDays, 5);
  assert.equal(momentum.cycleTime?.p90Days, 7);
  assert.deepEqual(momentum.recent.map((entry) => entry.id), ["pm-m1", "pm-m3", "pm-m2"]);
  assert.equal(momentum.recent.find((entry) => entry.id === "pm-m1")?.cycleDays, 3);
  assert.equal(momentum.recent.find((entry) => entry.id === "pm-m3")?.cycleDays, undefined);
});

test("summarizeMomentum excludes closes older than the window and open items", () => {
  const momentum = summarizeMomentum(momentumItems, { generatedAt: "2026-06-10T00:00:00Z", completedDays: 7 });
  assert.ok(!momentum.recent.some((entry) => entry.id === "pm-m4"));
  assert.ok(!momentum.recent.some((entry) => entry.id === "pm-m5"));
  const wide = summarizeMomentum(momentumItems, { generatedAt: "2026-06-10T00:00:00Z", completedDays: 90 });
  assert.equal(wide.closedCount, 4);
});

test("summarizeMomentum excludes closed items lacking a real close timestamp", () => {
  // A closed item with only created_at has no closed_at/updated_at signal, so
  // it must not be placed in the window nor inject a spurious 0-day cycle time.
  const noCloseSignal: PmItem[] = [
    { id: "pm-only-created", title: "Imported, no close stamp", type: "Task", status: "closed", created_at: "2026-06-09T00:00:00Z" },
    { id: "pm-real", title: "Properly closed", type: "Task", status: "closed", created_at: "2026-06-06T00:00:00Z", closed_at: "2026-06-08T00:00:00Z" },
  ];
  const momentum = summarizeMomentum(noCloseSignal, { generatedAt: "2026-06-10T00:00:00Z", completedDays: 7 });
  assert.equal(momentum.closedCount, 1);
  assert.deepEqual(momentum.recent.map((entry) => entry.id), ["pm-real"]);
  assert.equal(momentum.cycleTime?.sampleSize, 1);
  assert.equal(momentum.cycleTime?.medianDays, 2);
});

test("summarizeMomentum tallies reserved-name item types without prototype collisions", () => {
  const reservedTypeItems: PmItem[] = [
    { id: "pm-r1", title: "Weird type A", type: "toString", status: "closed", created_at: "2026-06-08T00:00:00Z", closed_at: "2026-06-09T00:00:00Z" },
    { id: "pm-r2", title: "Weird type B", type: "toString", status: "closed", created_at: "2026-06-07T00:00:00Z", closed_at: "2026-06-09T00:00:00Z" },
    { id: "pm-r3", title: "Normal", type: "Task", status: "closed", created_at: "2026-06-06T00:00:00Z", closed_at: "2026-06-08T00:00:00Z" },
  ];
  const momentum = summarizeMomentum(reservedTypeItems, { generatedAt: "2026-06-10T00:00:00Z", completedDays: 7 });
  assert.equal(momentum.byType["toString"], 2);
  assert.equal(momentum.byType["Task"], 1);
  assert.equal(momentum.closedCount, 3);
  // JSON output (used by --format json) must serialize the null-proto map cleanly.
  assert.deepEqual(JSON.parse(JSON.stringify(momentum.byType)), { toString: 2, Task: 1 });
});

test("summarizeMomentum clamps a negative window to zero", () => {
  const momentum = summarizeMomentum(momentumItems, { generatedAt: "2026-06-10T00:00:00Z", completedDays: -5 });
  assert.equal(momentum.windowDays, 0);
  assert.equal(momentum.throughputPerDay, 0);
});

test("summarizeMomentum reports an empty window cleanly", () => {
  const momentum = summarizeMomentum(momentumItems, { generatedAt: "2027-01-01T00:00:00Z", completedDays: 7 });
  assert.equal(momentum.closedCount, 0);
  assert.deepEqual({ ...momentum.byType }, {});
  assert.equal(momentum.cycleTime, undefined);
  assert.deepEqual(momentum.recent, []);
});

test("buildBrief always includes a momentum summary", () => {
  const brief = buildBrief(momentumItems, { generatedAt: "2026-06-10T00:00:00Z", completedDays: 7 });
  assert.equal(brief.momentum.closedCount, 3);
});

test("renderMarkdownBrief includes a Momentum section with velocity metrics", () => {
  const markdown = renderMarkdownBrief(buildBrief(momentumItems, { generatedAt: "2026-06-10T00:00:00Z", completedDays: 7 }));
  assert.match(markdown, /## Momentum/);
  assert.match(markdown, /Closed 3 item\(s\) in the last 7 day\(s\)/);
  assert.match(markdown, /Cycle time: median 5d, p90 7d \(n=2\)/);
});

test("renderMarkdownBrief renders an empty Momentum section when nothing closed recently", () => {
  const markdown = renderMarkdownBrief(buildBrief(momentumItems, { generatedAt: "2027-01-01T00:00:00Z", completedDays: 7 }));
  assert.match(markdown, /## Momentum\n\n_No items closed in the last 7 day\(s\)\._/);
});

test("renderSlackBrief includes a Momentum section", () => {
  const slack = renderSlackBrief(buildBrief(momentumItems, { generatedAt: "2026-06-10T00:00:00Z", completedDays: 7 }));
  assert.match(slack, /\*Momentum\*/);
  assert.match(slack, /Closed 3 item\(s\)/);
});

test("renderAgentPrompt surfaces momentum when items closed recently", () => {
  const prompt = renderAgentPrompt(buildBrief(momentumItems, { generatedAt: "2026-06-10T00:00:00Z", completedDays: 7 }));
  assert.match(prompt, /Recent momentum:/);
  assert.match(prompt, /Closed 3 item\(s\) in the last 7 day\(s\); throughput 0.43\/day, median cycle 5d/);
});

test("brief command registers a --completed-days flag and brief momentum exposes --days", async () => {
  assert.ok((await registeredFlagLongs("brief")).includes("--completed-days"));
  assert.ok((await registeredCommandPaths()).includes("brief momentum"), "brief momentum command should be registered");
  const momentumFlags = await registeredFlagLongs("brief momentum");
  assert.ok(momentumFlags.includes("--days"));
  assert.ok(momentumFlags.includes("--format"));
});

// ---------------------------------------------------------------------------
// brief since / buildDelta
// ---------------------------------------------------------------------------

function actEntry(
  id: string,
  op: string,
  ts: string,
  patch: Array<{ op: "add" | "replace" | "remove"; path: string; value?: unknown }> = [],
  author = "pi-agent",
): DeltaActivityEntry {
  return { ts, author, op, id, patch };
}

function itemsById(items: PmItem[]): Map<string, PmItem> {
  return new Map(items.map((item) => [item.id, item]));
}

describe("brief since / buildDelta", () => {
  test("classifies created, closed, status-transition, reprioritized, and note", () => {
    const entries: DeltaActivityEntry[] = [
      // pm-new: created
      actEntry("pm-new", "create", "2026-07-20T01:00:00Z", [
        { op: "add", path: "/metadata/title", value: "New item" },
        { op: "add", path: "/metadata/type", value: "Feature" },
        { op: "add", path: "/metadata/status", value: "open" },
        { op: "add", path: "/metadata/priority", value: 2 },
      ]),
      // pm-closed: closed via close op + close_reason
      actEntry("pm-closed", "close", "2026-07-21T01:00:00Z", [
        { op: "replace", path: "/metadata/status", value: "closed" },
        { op: "add", path: "/metadata/close_reason", value: "completed" },
      ]),
      // pm-status: open -> in_progress (started)
      actEntry("pm-status", "update", "2026-07-20T01:45:00Z", [
        { op: "replace", path: "/metadata/status", value: "open" },
      ]),
      actEntry("pm-status", "update", "2026-07-20T02:00:00Z", [
        { op: "replace", path: "/metadata/status", value: "in_progress" },
      ]),
      // pm-prio: priority 3 -> 1
      actEntry("pm-prio", "update", "2026-07-20T02:30:00Z", [
        { op: "replace", path: "/metadata/priority", value: 3 },
      ]),
      actEntry("pm-prio", "update", "2026-07-20T03:00:00Z", [
        { op: "replace", path: "/metadata/priority", value: 1 },
      ]),
      // pm-note: note added
      actEntry("pm-note", "note_add", "2026-07-20T04:00:00Z", [
        { op: "add", path: "/metadata/notes/1", value: { text: "hi" } },
      ]),
    ];
    const items: PmItem[] = [
      { id: "pm-new", title: "New item", type: "Feature", status: "open", priority: 2 },
      { id: "pm-closed", title: "Done thing", type: "Task", status: "closed", priority: 3 },
      { id: "pm-status", title: "In flight", type: "Task", status: "in_progress", priority: 2 },
      { id: "pm-prio", title: "Reordered", type: "Chore", status: "open", priority: 1 },
      { id: "pm-note", title: "Noted", type: "Task", status: "open", priority: 4 },
    ];
    const summary = buildDelta(entries, itemsById(items), { since: "2026-07-20", workspace: ".agents/pm", pmVersion: "test" });
    const byId = new Map(summary.items.map((c) => [c.id, c]));
    assert.equal(byId.get("pm-new")?.created, true);
    assert.equal(byId.get("pm-closed")?.closed, true);
    assert.equal(byId.get("pm-closed")?.closeReason, "completed");
    assert.equal(byId.get("pm-status")?.statusTransition?.from, "open");
    assert.equal(byId.get("pm-status")?.statusTransition?.to, "in_progress");
    assert.equal(byId.get("pm-status")?.statusLabel, "started");
    assert.equal(byId.get("pm-prio")?.priorityChange?.from, "3");
    assert.equal(byId.get("pm-prio")?.priorityChange?.to, 1);
    assert.equal(byId.get("pm-note")?.notesAdded, 1);
    assert.equal(summary.totals.created, 1);
    assert.equal(summary.totals.closed, 1);
    assert.equal(summary.totals.statusChanged, 1);
    assert.equal(summary.totals.reprioritized, 1);
    assert.equal(summary.totals.notes, 1);
    assert.equal(summary.totals.itemsChanged, 5);
    assert.equal(summary.totals.events, 7);
  });

  test("derives newly-blocked and unblocked status labels", () => {
    const entries: DeltaActivityEntry[] = [
      // pm-block: open -> blocked (newly blocked)
      actEntry("pm-block", "update", "2026-07-20T01:00:00Z", [
        { op: "replace", path: "/metadata/status", value: "blocked" },
      ]),
      // pm-unblock: blocked -> open (unblocked)
      actEntry("pm-unblock", "update", "2026-07-20T01:30:00Z", [
        { op: "replace", path: "/metadata/status", value: "blocked" },
      ]),
      actEntry("pm-unblock", "update", "2026-07-20T02:00:00Z", [
        { op: "replace", path: "/metadata/status", value: "open" },
      ]),
    ];
    const items: PmItem[] = [
      { id: "pm-block", title: "B", type: "Task", status: "blocked", priority: 2 },
      { id: "pm-unblock", title: "U", type: "Task", status: "open", priority: 2 },
    ];
    const summary = buildDelta(entries, itemsById(items), { since: "2026-07-20" });
    const byId = new Map(summary.items.map((c) => [c.id, c]));
    assert.equal(byId.get("pm-block")?.statusLabel, "newly blocked");
    assert.equal(byId.get("pm-unblock")?.statusLabel, "unblocked");
  });

  test("counts dependency add/remove from /metadata/deps patch paths", () => {
    const entries: DeltaActivityEntry[] = [
      actEntry("pm-deps", "update", "2026-07-20T01:00:00Z", [
        { op: "add", path: "/metadata/deps/0", value: { id: "pm-x", kind: "depends_on" } },
        { op: "add", path: "/metadata/deps/1", value: { id: "pm-y", kind: "depends_on" } },
        { op: "remove", path: "/metadata/deps/0" },
        { op: "add", path: "/relationships/0", value: { id: "pm-z" } },
      ]),
    ];
    const items: PmItem[] = [{ id: "pm-deps", title: "D", type: "Task", status: "open", priority: 2 }];
    const summary = buildDelta(entries, itemsById(items), { since: "2026-07-20" });
    const change = summary.items[0];
    assert.equal(change.depsAdded, 3);
    assert.equal(change.depsRemoved, 1);
    assert.equal(summary.totals.depsAdded, 3);
    assert.equal(summary.totals.depsRemoved, 1);
  });

  test("deterministic ordering: created before status-changed before other; priority tie-break", () => {
    // pm-other: only a note (rank 4, priority 5)
    // pm-status: status change (rank 3, priority 3)
    // pm-created: created (rank 0, priority 1)
    // pm-created2: created (rank 0, priority 2)
    const entries: DeltaActivityEntry[] = [
      actEntry("pm-created", "create", "2026-07-20T01:00:00Z", [
        { op: "add", path: "/metadata/title", value: "C1" },
        { op: "add", path: "/metadata/status", value: "open" },
      ]),
      actEntry("pm-created2", "create", "2026-07-20T02:00:00Z", [
        { op: "add", path: "/metadata/title", value: "C2" },
        { op: "add", path: "/metadata/status", value: "open" },
      ]),
      actEntry("pm-status", "update", "2026-07-20T03:00:00Z", [
        { op: "replace", path: "/metadata/status", value: "in_progress" },
      ]),
      actEntry("pm-other", "note_add", "2026-07-20T04:00:00Z", [
        { op: "add", path: "/metadata/notes/0", value: {} },
      ]),
    ];
    const items: PmItem[] = [
      { id: "pm-created", title: "C1", type: "Task", status: "open", priority: 1 },
      { id: "pm-created2", title: "C2", type: "Task", status: "open", priority: 2 },
      { id: "pm-status", title: "S", type: "Task", status: "in_progress", priority: 3 },
      { id: "pm-other", title: "O", type: "Task", status: "open", priority: 5 },
    ];
    const summary = buildDelta(entries, itemsById(items), { since: "2026-07-20" });
    assert.deepEqual(
      summary.items.map((c) => c.id),
      ["pm-created", "pm-created2", "pm-status", "pm-other"],
    );
  });

  test("empty window produces zero totals, empty items, and a 'No changes' render", () => {
    const summary = buildDelta([], new Map(), { since: "2026-07-01" });
    assert.equal(summary.totals.itemsChanged, 0);
    assert.equal(summary.totals.events, 0);
    assert.equal(summary.items.length, 0);
    const md = renderMarkdownDelta(summary);
    assert.match(md, /No changes since 2026-07-01/);
    const text = renderTextDelta(summary);
    assert.match(text, /No changes since 2026-07-01/);
  });

  test("JSON summary shape is stable and markdown renderer contains expected section headers", () => {
    const entries: DeltaActivityEntry[] = [
      actEntry("pm-new", "create", "2026-07-20T01:00:00Z", [
        { op: "add", path: "/metadata/title", value: "New" },
        { op: "add", path: "/metadata/status", value: "open" },
      ]),
      actEntry("pm-closed", "close", "2026-07-20T02:00:00Z", [
        { op: "replace", path: "/metadata/status", value: "closed" },
        { op: "add", path: "/metadata/close_reason", value: "completed" },
      ]),
      actEntry("pm-note", "note_add", "2026-07-20T03:00:00Z", [
        { op: "add", path: "/metadata/notes/0", value: {} },
      ]),
    ];
    const items: PmItem[] = [
      { id: "pm-new", title: "New", type: "Feature", status: "open", priority: 1 },
      { id: "pm-closed", title: "Done", type: "Task", status: "closed", priority: 2 },
      { id: "pm-note", title: "Noted", type: "Task", status: "open", priority: 3 },
    ];
    const summary = buildDelta(entries, itemsById(items), {
      since: "2026-07-20",
      until: "2026-07-22",
      author: "alice",
      workspace: ".agents/pm",
      pmVersion: "test",
      generatedAt: "2026-07-22T00:00:00Z",
    });
    assert.equal(summary.since, "2026-07-20");
    assert.equal(summary.until, "2026-07-22");
    assert.equal(summary.author, "alice");
    assert.equal(summary.workspace, ".agents/pm");
    assert.equal(summary.pmVersion, "test");
    assert.equal(summary.generatedAt, "2026-07-22T00:00:00Z");
    assert.equal(summary.totals.created, 1);
    assert.equal(summary.totals.closed, 1);
    assert.equal(summary.totals.notes, 1);
    const md = renderMarkdownDelta(summary);
    assert.match(md, /# Delta since 2026-07-20 until 2026-07-22 by alice/);
    assert.match(md, /## Summary/);
    assert.match(md, /## Created/);
    assert.match(md, /## Closed/);
    assert.match(md, /## Discussion/);
    assert.match(md, /## Refresh/);
    const slack = renderSlackDelta(summary);
    assert.match(slack, /\*Delta since 2026-07-20 until 2026-07-22 by alice\*/);
    assert.match(slack, /\*Created\*/);
    const text = renderTextDelta(summary);
    assert.match(text, /^Delta since 2026-07-20 until 2026-07-22 by alice/);
    assert.match(text, /pm-new: New — created/);
    assert.match(text, /Refresh: pm brief since 2026-07-20/);
  });

  test("empty Slack deltas and reopened histories stay explicit", () => {
    assert.equal(renderSlackDelta(buildDelta([], new Map(), { since: "2026-07-01" })), "No changes since 2026-07-01.\n");
    const summary = buildDelta([
      actEntry("pm-reopened", "update", "2026-07-20T01:00:00Z", [{ op: "replace", path: "/metadata/status", value: "closed" }]),
      actEntry("pm-reopened", "update", "2026-07-20T02:00:00Z", [{ op: "replace", path: "/metadata/status", value: "open" }]),
    ], itemsById([{ id: "pm-reopened", title: "Reopened", type: "Task", status: "open" }]), { since: "2026-07-20" });
    assert.equal(summary.items[0]?.reopened, true);
    assert.equal(summary.totals.reopened, 1);

    const closedAgain = buildDelta([
      actEntry("pm-closed-again", "close", "2026-07-20T01:00:00Z"),
      actEntry("pm-closed-again", "reopen", "2026-07-20T02:00:00Z"),
      actEntry("pm-closed-again", "close", "2026-07-20T03:00:00Z"),
    ], itemsById([{ id: "pm-closed-again", title: "Closed again", type: "Task", status: "closed" }]), { since: "2026-07-20" });
    assert.equal(closedAgain.items[0]?.closed, true);
    assert.equal(closedAgain.items[0]?.reopened, false);
    assert.equal(closedAgain.totals.closed, 1);
  });

  test("delta token budgets retain one actionable item and disclose omitted work", () => {
    const entries = Array.from({ length: 5 }, (_, index) => actEntry(
      `pm-budget-${index}`,
      "create",
      `2026-07-20T0${index + 1}:00:00Z`,
      [{ op: "add", path: "/metadata/title", value: `Budget item ${index}` }],
    ));
    const budgetItems: PmItem[] = entries.map((entry, index) => ({
      id: entry.id,
      title: `Budget item ${index} with enough detail to consume the deliberately small output budget`,
      type: "Task",
      status: "open",
    }));
    const summary = buildDelta(entries, itemsById(budgetItems), { since: "2026-07-20", tokenBudget: 1, maxItems: 5 });
    assert.equal(summary.items.length, 1);
    assert.equal(summary.truncated, true);
    assert.equal(summary.omittedItems, 4);
  });

  test("activity without a classified field change remains visible as other work", () => {
    const summary = buildDelta([
      actEntry("pm-other", "activity", "2026-07-20T01:00:00Z"),
    ], itemsById([{ id: "pm-other", title: "External activity", type: "Task", status: "open" }]), { since: "2026-07-20" });
    assert.match(renderMarkdownDelta(summary), /## Other\n\n- pm-other:/);
  });

  test("normalizeCheckpoint trims whitespace and passes all forms through unchanged", () => {
    assert.equal(normalizeCheckpoint("7d"), "7d");
    assert.equal(normalizeCheckpoint("24h"), "24h");
    assert.equal(normalizeCheckpoint("2w"), "2w");
    assert.equal(normalizeCheckpoint("30m"), "30m");
    assert.equal(normalizeCheckpoint("  7d  "), "7d");
    // signed relatives, ISO timestamps, and plain dates are untouched
    assert.equal(normalizeCheckpoint("-7d"), "-7d");
    assert.equal(normalizeCheckpoint("2026-07-20"), "2026-07-20");
    assert.equal(normalizeCheckpoint("2026-07-20T00:00:00Z"), "2026-07-20T00:00:00Z");
  });

  test("creation baseline is not counted as retitle/reprioritize/reassign/status change", () => {
    const entries: DeltaActivityEntry[] = [
      actEntry("pm-fresh", "create", "2026-07-20T01:00:00Z", [
        { op: "add", path: "/metadata/title", value: "Fresh" },
        { op: "add", path: "/metadata/status", value: "open" },
        { op: "add", path: "/metadata/priority", value: 1 },
        { op: "add", path: "/metadata/assignee", value: "bob" },
      ]),
    ];
    const items: PmItem[] = [{ id: "pm-fresh", title: "Fresh", type: "Feature", status: "open", priority: 1 }];
    const summary = buildDelta(entries, itemsById(items), { since: "2026-07-20" });
    const change = summary.items[0];
    assert.equal(change.created, true);
    assert.equal(change.retitled, false);
    assert.equal(change.priorityChange, undefined);
    assert.equal(change.reassigned, undefined);
    assert.equal(change.statusTransition, undefined);
    assert.equal(summary.totals.retitled, 0);
    assert.equal(summary.totals.reprioritized, 0);
    assert.equal(summary.totals.reassigned, 0);
    assert.equal(summary.totals.statusChanged, 0);
    // post-creation edits ARE still real changes
    const withEdit: DeltaActivityEntry[] = [
      ...entries,
      actEntry("pm-fresh", "update", "2026-07-20T02:00:00Z", [{ op: "replace", path: "/metadata/status", value: "in_progress" }]),
    ];
    const editedChange = buildDelta(withEdit, itemsById(items), { since: "2026-07-20" }).items[0];
    assert.equal(editedChange.created, true);
    assert.equal(editedChange.statusLabel, "started");
  });

  test("each changed item appears in exactly one markdown section (no duplication)", () => {
    // pm-multi is created AND has a note AND a dependency change: it must render once.
    const entries: DeltaActivityEntry[] = [
      actEntry("pm-multi", "create", "2026-07-20T01:00:00Z", [{ op: "add", path: "/metadata/title", value: "Multi" }]),
      actEntry("pm-multi", "note_add", "2026-07-20T02:00:00Z", [{ op: "add", path: "/metadata/notes/1", value: { text: "n" } }]),
      actEntry("pm-multi", "update", "2026-07-20T03:00:00Z", [{ op: "add", path: "/metadata/deps/0", value: { id: "pm-x" } }]),
    ];
    const items: PmItem[] = [{ id: "pm-multi", title: "Multi", type: "Task", status: "open", priority: 2 }];
    const summary = buildDelta(entries, itemsById(items), { since: "2026-07-20" });
    const md = renderMarkdownDelta(summary);
    assert.equal((md.match(/pm-multi/g) ?? []).length, 1);
    // its single line still surfaces every change
    assert.match(md, /pm-multi:.*created.*\+1 dep.*note/);
    // primary section is Created (highest rank)
    assert.match(md, /## Created\n\n- pm-multi/);
    // the Refresh block is a proper fenced code block, not an inline ```cmd```
    assert.match(md, /## Refresh\n\n```\npm brief since [^\n]+\n```/);
  });

  test("counts real /metadata/dependencies adds and ignores the close side-effect removal", () => {
    const entries: DeltaActivityEntry[] = [
      // real pm emits dependency edits at /metadata/dependencies (not /metadata/deps)
      actEntry("pm-dep", "update", "2026-07-20T01:00:00Z", [{ op: "add", path: "/metadata/dependencies", value: [{ id: "pm-x", kind: "depends_on" }] }]),
      // closing tears down edges: `remove /metadata/dependencies` is a side-effect, not a user removal
      actEntry("pm-dep", "close", "2026-07-20T02:00:00Z", [
        { op: "remove", path: "/metadata/dependencies" },
        { op: "replace", path: "/metadata/status", value: "closed" },
      ]),
    ];
    const items: PmItem[] = [{ id: "pm-dep", title: "Dep", type: "Task", status: "closed", priority: 2 }];
    const change = buildDelta(entries, itemsById(items), { since: "2026-07-20" }).items[0];
    assert.equal(change.depsAdded, 1);
    assert.equal(change.depsRemoved, 0, "close-side-effect removal must not count as a dependency removal");
  });

  test("buildDelta clamps maxItems to at least 1 (exported-API guard)", () => {
    const entries: DeltaActivityEntry[] = [
      actEntry("pm-1", "create", "2026-07-20T01:00:00Z"),
      actEntry("pm-2", "create", "2026-07-20T02:00:00Z"),
      actEntry("pm-3", "create", "2026-07-20T03:00:00Z"),
    ];
    const items: PmItem[] = [
      { id: "pm-1", title: "1", type: "Task", status: "open", priority: 2 },
      { id: "pm-2", title: "2", type: "Task", status: "open", priority: 2 },
      { id: "pm-3", title: "3", type: "Task", status: "open", priority: 2 },
    ];
    // the top-ranked item under a valid budget of 1
    const topId = buildDelta(entries, itemsById(items), { since: "2026-07-20", maxItems: 1 }).items[0].id;
    // maxItems 0 / negative must not slice from the end or drop everything
    for (const bad of [0, -2]) {
      const summary = buildDelta(entries, itemsById(items), { since: "2026-07-20", maxItems: bad });
      assert.ok(summary.items.length >= 1, `maxItems=${bad} kept at least one item`);
      assert.equal(summary.items[0].id, topId, `maxItems=${bad} kept the top-ranked item, not a tail slice`);
    }
  });

  test("buildDelta tolerates a patch element without a string path", () => {
    const entries: DeltaActivityEntry[] = [
      actEntry("pm-bad", "update", "2026-07-20T01:00:00Z", [
        { op: "add" } as unknown as { op: "add"; path: string },
        { op: "replace", path: "/metadata/status", value: "in_progress" },
      ]),
    ];
    const items: PmItem[] = [{ id: "pm-bad", title: "B", type: "Task", status: "in_progress", priority: 2 }];
    assert.doesNotThrow(() => {
      const change = buildDelta(entries, itemsById(items), { since: "2026-07-20" }).items[0];
      assert.equal(change.statusTransition?.to, "in_progress");
    });
  });

  test("delta renderers preserve every lifecycle and sparse removed-item fallback", () => {
    const entries: DeltaActivityEntry[] = [
      actEntry("pm-canceled", "cancel", "2026-07-20T01:00:00Z"),
      actEntry("pm-reopened", "close", "2026-07-20T01:00:00Z"),
      actEntry("pm-reopened", "reopen", "2026-07-20T02:00:00Z"),
      actEntry("pm-unblocked", "update", "2026-07-20T01:00:00Z", [{ op: "replace", path: "/metadata/status", value: "blocked" }]),
      actEntry("pm-unblocked", "update", "2026-07-20T02:00:00Z", [{ op: "replace", path: "/metadata/status", value: "in_progress" }]),
      actEntry("pm-priority", "update", "2026-07-20T02:00:00Z", [{ op: "replace", path: "/metadata/priority", value: 2 }]),
      actEntry("pm-assignee", "update", "2026-07-20T02:00:00Z", [{ op: "add", path: "/metadata/assignee", value: "agent-a" }]),
      actEntry("pm-dependency", "update", "2026-07-20T02:00:00Z", [{ op: "add", path: "/metadata/dependencies/0", value: { id: "pm-x" } }]),
      actEntry("pm-comments", "comment_add", "2026-07-20T01:00:00Z"),
      actEntry("pm-comments", "comment_add", "2026-07-20T02:00:00Z"),
      actEntry("pm-removed", "create", "2026-07-20T02:00:00Z", [{ op: "add", path: "/metadata/title", value: "Removed after creation" }]),
      actEntry("pm-unknown", "activity", "2026-07-20T02:00:00Z"),
    ];
    const current: PmItem[] = [
      { id: "pm-canceled", title: "Canceled item", type: "Task", status: "canceled", priority: 1 },
      { id: "pm-reopened", title: "Reopened item", type: "Task", status: "open", priority: 1 },
      { id: "pm-unblocked", title: "Unblocked item", type: "Task", status: "in_progress", priority: 2 },
      { id: "pm-priority", title: "Prioritized item", type: "Task", status: "open", priority: 2 },
      { id: "pm-assignee", title: "Assigned item", type: "Task", status: "open", priority: 2 },
      { id: "pm-dependency", title: "Dependency item", type: "Task", status: "open", priority: 2 },
      { id: "pm-comments", title: "Discussed item", type: "Task", status: "open", priority: 2 },
    ];
    const summary = buildDelta(entries, itemsById(current), {
      since: "2026-07-20",
      maxItems: Number.POSITIVE_INFINITY,
      tokenBudget: 100_000,
    });
    const changes = new Map(summary.items.map((change) => [change.id, change]));
    assert.equal(changes.get("pm-canceled")?.canceled, true);
    assert.equal(changes.get("pm-reopened")?.reopened, true);
    assert.equal(changes.get("pm-unblocked")?.statusLabel, "unblocked");
    assert.equal(changes.get("pm-priority")?.priorityChange?.from, undefined);
    assert.equal(changes.get("pm-assignee")?.reassigned?.to, "agent-a");
    assert.equal(changes.get("pm-dependency")?.depsAdded, 1);
    assert.equal(changes.get("pm-comments")?.commentsAdded, 2);
    assert.equal(changes.get("pm-removed")?.title, "Removed after creation");
    assert.equal(changes.get("pm-removed")?.type, "Item");
    assert.equal(changes.get("pm-unknown")?.title, "(unknown/removed)");

    const markdown = renderMarkdownDelta(summary);
    assert.match(markdown, /## Canceled/);
    assert.match(markdown, /## Reopened/);
    assert.match(markdown, /## Reprioritized/);
    assert.match(markdown, /## Dependencies/);
    assert.match(markdown, /assigned → agent-a/);
    assert.match(markdown, /2 comments/);
    assert.doesNotMatch(markdown, /until| by /);

    const text = renderTextDelta(summary);
    assert.match(text, /^Delta since 2026-07-20 \(\.agents\/pm, pm unknown\)/);
    assert.match(text, /pm-priority: Prioritized item — priority → 2/);
    const slack = renderSlackDelta(summary);
    assert.match(slack, /^\*Delta since 2026-07-20\*/);
    assert.match(slack, /\*Canceled\*/);

    const truncated = buildDelta(entries, itemsById(current), {
      since: "2026-07-20",
      maxItems: 2,
      tokenBudget: 100_000,
    });
    assert.equal(truncated.truncated, true);
    assert.match(renderMarkdownDelta(truncated), /_truncated: 7 lower-ranked item\(s\) omitted/);
    assert.match(renderTextDelta(truncated), /\(truncated, 7 omitted\)/);
    assert.match(renderSlackDelta(truncated), /_\(7 omitted\)_/);
  });
});

// ---------------------------------------------------------------------------
// brief diverge / buildDivergence
// ---------------------------------------------------------------------------

function divEvent(
  op: string,
  ts: string,
  patch: Array<{ op: string; path: string; value?: unknown }> = [],
  opts: { author?: string; afterHash?: string } = {},
): DivergeEvent {
  return {
    ts,
    author: opts.author ?? "pi-agent",
    op,
    patch,
    after_hash: opts.afterHash,
  };
}

describe("brief diverge / buildDivergence", () => {
  test("parseHistoryJsonl tolerates blank and malformed lines", () => {
    const text = [
      '{"ts":"2026-07-20T01:00:00Z","author":"a","op":"create","patch":[],"after_hash":"h1"}',
      "",
      "   ",
      "not-json",
      '{"ts":"2026-07-20T02:00:00Z","author":"b","op":"update","patch":[{"op":"replace","path":"/metadata/status","value":"open"}],"after_hash":"h2"}',
      '{"op":"update"}', // missing ts — should be skipped
    ].join("\n");
    const events = parseHistoryJsonl(text);
    assert.equal(events.length, 2);
    assert.equal(events[0]?.op, "create");
    assert.equal(events[1]?.op, "update");
  });

  test("parseHistoryJsonl returns empty for undefined/empty input", () => {
    assert.deepEqual(parseHistoryJsonl(undefined), []);
    assert.deepEqual(parseHistoryJsonl(""), []);
  });

  test("changedFieldPaths normalizes trailing numeric array segments", () => {
    const events: DivergeEvent[] = [
      divEvent("update", "2026-07-20T01:00:00Z", [
        { op: "add", path: "/metadata/tags/3", value: "foo" },
        { op: "add", path: "/metadata/tags/7", value: "bar" },
        { op: "replace", path: "/metadata/status", value: "open" },
        { op: "add", path: "/metadata/notes/1", value: {} },
      ]),
    ];
    const fields = [...changedFieldPaths(events)].sort();
    // /metadata/tags/3 and /metadata/tags/7 both normalize to /metadata/tags
    assert.ok(fields.includes("/metadata/tags"));
    assert.ok(fields.includes("/metadata/status"));
    assert.ok(fields.includes("/metadata/notes"));
    // no raw numeric paths
    assert.ok(!fields.includes("/metadata/tags/3"));
    assert.ok(!fields.includes("/metadata/tags/7"));
    assert.ok(!fields.includes("/metadata/notes/1"));
  });

  test("eventKey uses after_hash when available, else ts|author|op", () => {
    assert.equal(eventKey(divEvent("create", "2026-07-20T01:00:00Z", [], { afterHash: "abc123" })), "abc123");
    assert.equal(eventKey(divEvent("update", "2026-07-20T01:00:00Z", [], { author: "bob" })), "2026-07-20T01:00:00Z|bob|update");
  });

  test("classifyItemDivergence: head-only when only head has new events", () => {
    const result = classifyItemDivergence({
      id: "pm-1",
      ancestor: { events: [divEvent("create", "2026-07-19T00:00:00Z", [], { afterHash: "a0" })], itemPresent: true },
      base: { events: [divEvent("create", "2026-07-19T00:00:00Z", [], { afterHash: "a0" })], itemPresent: true },
      head: { events: [divEvent("create", "2026-07-19T00:00:00Z", [], { afterHash: "a0" }), divEvent("update", "2026-07-20T01:00:00Z", [{ op: "replace", path: "/metadata/status", value: "in_progress" }], { afterHash: "h1" })], itemPresent: true },
    });
    assert.equal(result.kind, "head-only");
    assert.equal(result.severity, "low");
    assert.equal(result.head.eventCount, 1);
    assert.equal(result.base.eventCount, 0);
  });

  test("classifyItemDivergence: base-only when only base has new events", () => {
    const result = classifyItemDivergence({
      id: "pm-1",
      ancestor: { events: [divEvent("create", "2026-07-19T00:00:00Z", [], { afterHash: "a0" })], itemPresent: true },
      base: { events: [divEvent("create", "2026-07-19T00:00:00Z", [], { afterHash: "a0" }), divEvent("update", "2026-07-20T01:00:00Z", [{ op: "replace", path: "/metadata/title", value: "New" }], { afterHash: "b1" })], itemPresent: true },
      head: { events: [divEvent("create", "2026-07-19T00:00:00Z", [], { afterHash: "a0" })], itemPresent: true },
    });
    assert.equal(result.kind, "base-only");
  });

  test("classifyItemDivergence: unchanged when neither side has new events", () => {
    const ancestorEvent = divEvent("create", "2026-07-19T00:00:00Z", [], { afterHash: "a0" });
    const result = classifyItemDivergence({
      id: "pm-1",
      ancestor: { events: [ancestorEvent], itemPresent: true },
      base: { events: [ancestorEvent], itemPresent: true },
      head: { events: [ancestorEvent], itemPresent: true },
    });
    assert.equal(result.kind, "unchanged");
  });

  test("classifyItemDivergence: duplicate-id when item absent at ancestor but present on both sides", () => {
    const result = classifyItemDivergence({
      id: "pm-dup",
      ancestor: { events: [], itemPresent: false },
      base: { events: [divEvent("create", "2026-07-20T01:00:00Z", [{ op: "add", path: "/metadata/title", value: "Base" }], { afterHash: "b1" })], itemPresent: true },
      head: { events: [divEvent("create", "2026-07-20T02:00:00Z", [{ op: "add", path: "/metadata/title", value: "Head" }], { afterHash: "h1" })], itemPresent: true },
    });
    assert.equal(result.kind, "duplicate-id");
    assert.equal(result.severity, "high");
  });

  test("classifyItemDivergence: delete-vs-edit when .toon absent on exactly one side", () => {
    const ancestorEvent = divEvent("create", "2026-07-19T00:00:00Z", [], { afterHash: "a0" });
    const result = classifyItemDivergence({
      id: "pm-del",
      ancestor: { events: [ancestorEvent], itemPresent: true },
      base: { events: [ancestorEvent, divEvent("update", "2026-07-20T01:00:00Z", [{ op: "replace", path: "/metadata/status", value: "closed" }], { afterHash: "b1" })], itemPresent: false },
      head: { events: [ancestorEvent, divEvent("update", "2026-07-20T02:00:00Z", [{ op: "replace", path: "/metadata/status", value: "in_progress" }], { afterHash: "h1" })], itemPresent: true },
    });
    assert.equal(result.kind, "delete-vs-edit");
    assert.equal(result.severity, "high");
  });

  test("classifyItemDivergence: field-collision when both sides touch the same non-benign field", () => {
    const ancestorEvent = divEvent("create", "2026-07-19T00:00:00Z", [{ op: "add", path: "/metadata/status", value: "open" }], { afterHash: "a0" });
    const result = classifyItemDivergence({
      id: "pm-coll",
      ancestor: { events: [ancestorEvent], itemPresent: true },
      base: { events: [ancestorEvent, divEvent("update", "2026-07-20T01:00:00Z", [{ op: "replace", path: "/metadata/status", value: "closed" }], { afterHash: "b1" })], itemPresent: true },
      head: { events: [ancestorEvent, divEvent("update", "2026-07-20T02:00:00Z", [{ op: "replace", path: "/metadata/status", value: "in_progress" }], { afterHash: "h1" })], itemPresent: true },
    });
    assert.equal(result.kind, "field-collision");
    assert.equal(result.severity, "medium");
    assert.deepEqual(result.collidingFields, ["/metadata/status"]);
  });

  test("classifyItemDivergence: union-safe when both sides touch disjoint fields", () => {
    const ancestorEvent = divEvent("create", "2026-07-19T00:00:00Z", [{ op: "add", path: "/metadata/status", value: "open" }], { afterHash: "a0" });
    const result = classifyItemDivergence({
      id: "pm-uni",
      ancestor: { events: [ancestorEvent], itemPresent: true },
      base: { events: [ancestorEvent, divEvent("update", "2026-07-20T01:00:00Z", [{ op: "replace", path: "/metadata/priority", value: 1 }], { afterHash: "b1" })], itemPresent: true },
      head: { events: [ancestorEvent, divEvent("update", "2026-07-20T02:00:00Z", [{ op: "replace", path: "/metadata/assignee", value: "bob" }], { afterHash: "h1" })], itemPresent: true },
    });
    assert.equal(result.kind, "union-safe");
    assert.equal(result.severity, "low");
    assert.deepEqual(result.collidingFields, []);
  });

  test("BENIGN_FIELDS alone never yields field-collision", () => {
    const ancestorEvent = divEvent("create", "2026-07-19T00:00:00Z", [], { afterHash: "a0" });
    const result = classifyItemDivergence({
      id: "pm-benign",
      ancestor: { events: [ancestorEvent], itemPresent: true },
      base: { events: [ancestorEvent, divEvent("update", "2026-07-20T01:00:00Z", [{ op: "replace", path: "/metadata/updated_at", value: "2026-07-20T01:00:00Z" }], { afterHash: "b1" })], itemPresent: true },
      head: { events: [ancestorEvent, divEvent("update", "2026-07-20T02:00:00Z", [{ op: "replace", path: "/metadata/updated_at", value: "2026-07-20T02:00:00Z" }], { afterHash: "h1" })], itemPresent: true },
    });
    // both sides only touched /metadata/updated_at (benign) — disjoint non-benign fields → union-safe
    assert.equal(result.kind, "union-safe");
    assert.deepEqual(result.collidingFields, []);
  });

  test("buildDivergence verdict precedence: review-required beats union-safe", () => {
    const items = [
      classifyItemDivergence({
        id: "pm-uni",
        ancestor: { events: [divEvent("create", "2026-07-19T00:00:00Z", [], { afterHash: "a0" })], itemPresent: true },
        base: { events: [divEvent("create", "2026-07-19T00:00:00Z", [], { afterHash: "a0" }), divEvent("update", "2026-07-20T01:00:00Z", [{ op: "replace", path: "/metadata/priority", value: 1 }], { afterHash: "b1" })], itemPresent: true },
        head: { events: [divEvent("create", "2026-07-19T00:00:00Z", [], { afterHash: "a0" }), divEvent("update", "2026-07-20T02:00:00Z", [{ op: "replace", path: "/metadata/assignee", value: "bob" }], { afterHash: "h1" })], itemPresent: true },
      }),
      classifyItemDivergence({
        id: "pm-coll",
        ancestor: { events: [divEvent("create", "2026-07-19T00:00:00Z", [{ op: "add", path: "/metadata/status", value: "open" }], { afterHash: "a0" })], itemPresent: true },
        base: { events: [divEvent("create", "2026-07-19T00:00:00Z", [{ op: "add", path: "/metadata/status", value: "open" }], { afterHash: "a0" }), divEvent("update", "2026-07-20T01:00:00Z", [{ op: "replace", path: "/metadata/status", value: "closed" }], { afterHash: "b1" })], itemPresent: true },
        head: { events: [divEvent("create", "2026-07-19T00:00:00Z", [{ op: "add", path: "/metadata/status", value: "open" }], { afterHash: "a0" }), divEvent("update", "2026-07-20T02:00:00Z", [{ op: "replace", path: "/metadata/status", value: "in_progress" }], { afterHash: "h1" })], itemPresent: true },
      }),
    ];
    const summary = buildDivergence(items, {
      base: "main", head: "feat/x", baseSha: "s1", headSha: "s2", ancestorSha: "s0",
      workspace: ".agents/pm", pmVersion: "test", fence: { attributesInstalled: true, driversConfigured: true, ok: true, missing: [] },
    });
    assert.equal(summary.verdict, "review-required");
    // field-collision (rank 2) before union-safe (rank 3)
    assert.equal(summary.items[0]?.kind, "field-collision");
    assert.equal(summary.items[1]?.kind, "union-safe");
  });

  test("large high-severity divergence stays bounded without hiding safety guidance", () => {
    const collisions = Array.from({ length: 8 }, (_, index) => classifyItemDivergence({
      id: `pm-duplicate-${index}`,
      ancestor: { events: [], itemPresent: false },
      base: { events: [divEvent("create", "2026-07-20T01:00:00Z", [], { afterHash: `base-${index}` })], itemPresent: true },
      head: { events: [divEvent("create", "2026-07-20T02:00:00Z", [], { afterHash: `head-${index}` })], itemPresent: true },
    }));
    const summary = buildDivergence(collisions, {
      base: "main",
      head: "agent-work",
      baseSha: "base",
      headSha: "head",
      ancestorSha: "ancestor",
      ancestorDate: "2026-07-20T00:00:00Z",
      workspace: ".agents/pm",
      pmVersion: "test",
      fence: { attributesInstalled: false, driversConfigured: false, ok: false, missing: ["attributes", "drivers"] },
      tokenBudget: 1,
      maxItems: 8,
    });
    assert.equal(summary.items.length, 1);
    assert.equal(summary.truncated, true);
    assert.equal(summary.omittedItems, 7);
    assert.ok(summary.recommendedCommands.includes("pm merge install"));
    assert.ok(summary.recommendedCommands.some((command) => command.startsWith("pm history pm-duplicate-")));
    assert.ok(summary.recommendedCommands.includes("pm brief since 2026-07-20T00:00:00Z"));

    const unrelated = { ...summary, unrelatedHistories: true };
    for (const output of [renderMarkdownDivergence(unrelated), renderTextDivergence(unrelated), renderSlackDivergence(unrelated)]) {
      assert.match(output, /unrelated histories/i);
      assert.match(output, /merge driver fence not installed/i);
      assert.match(output, /7 .*omitted|truncated.*7/i);
    }

    const full = buildDivergence(collisions, {
      base: "main", head: "agent-work", baseSha: "base", headSha: "head", ancestorSha: "ancestor",
      workspace: ".agents/pm", pmVersion: "test",
      fence: { attributesInstalled: true, driversConfigured: true, ok: true, missing: [] },
      tokenBudget: 1_000_000,
      maxItems: 8,
      format: "json",
    });
    const partiallyTrimmed = buildDivergence(collisions, {
      base: "main", head: "agent-work", baseSha: "base", headSha: "head", ancestorSha: "ancestor",
      workspace: ".agents/pm", pmVersion: "test",
      fence: { attributesInstalled: true, driversConfigured: true, ok: true, missing: [] },
      tokenBudget: Math.floor(full.budget!.estimatedTokens * 0.7),
      maxItems: 8,
      format: "json",
    });
    assert.ok(partiallyTrimmed.items.length > 1 && partiallyTrimmed.items.length < collisions.length);
  });

  test("buildDivergence verdict: union-safe when all both-sided items are union-safe", () => {
    const items = [
      classifyItemDivergence({
        id: "pm-uni",
        ancestor: { events: [divEvent("create", "2026-07-19T00:00:00Z", [], { afterHash: "a0" })], itemPresent: true },
        base: { events: [divEvent("create", "2026-07-19T00:00:00Z", [], { afterHash: "a0" }), divEvent("update", "2026-07-20T01:00:00Z", [{ op: "replace", path: "/metadata/priority", value: 1 }], { afterHash: "b1" })], itemPresent: true },
        head: { events: [divEvent("create", "2026-07-19T00:00:00Z", [], { afterHash: "a0" }), divEvent("update", "2026-07-20T02:00:00Z", [{ op: "replace", path: "/metadata/assignee", value: "bob" }], { afterHash: "h1" })], itemPresent: true },
      }),
    ];
    const summary = buildDivergence(items, {
      base: "main", head: "feat/x", baseSha: "s1", headSha: "s2", ancestorSha: "s0",
      workspace: ".agents/pm", pmVersion: "test", fence: { attributesInstalled: true, driversConfigured: true, ok: true, missing: [] },
    });
    assert.equal(summary.verdict, "union-safe");
  });

  test("buildDivergence verdict: clean when no both-sided items", () => {
    const items = [
      classifyItemDivergence({
        id: "pm-h",
        ancestor: { events: [divEvent("create", "2026-07-19T00:00:00Z", [], { afterHash: "a0" })], itemPresent: true },
        base: { events: [divEvent("create", "2026-07-19T00:00:00Z", [], { afterHash: "a0" })], itemPresent: true },
        head: { events: [divEvent("create", "2026-07-19T00:00:00Z", [], { afterHash: "a0" }), divEvent("update", "2026-07-20T01:00:00Z", [{ op: "replace", path: "/metadata/status", value: "in_progress" }], { afterHash: "h1" })], itemPresent: true },
      }),
    ];
    const summary = buildDivergence(items, {
      base: "main", head: "feat/x", baseSha: "s1", headSha: "s2", ancestorSha: "s0",
      workspace: ".agents/pm", pmVersion: "test", fence: { attributesInstalled: true, driversConfigured: true, ok: true, missing: [] },
    });
    assert.equal(summary.verdict, "clean");
    // head-only is not rendered without --include-clean
    assert.equal(summary.items.length, 0);
  });

  test("buildDivergence deterministic ordering: duplicate-id before delete-vs-edit before field-collision before union-safe, tie-break by id", () => {
    const items = [
      classifyItemDivergence({
        id: "pm-z",
        ancestor: { events: [divEvent("create", "2026-07-19T00:00:00Z", [{ op: "add", path: "/metadata/status", value: "open" }], { afterHash: "a0" })], itemPresent: true },
        base: { events: [divEvent("create", "2026-07-19T00:00:00Z", [{ op: "add", path: "/metadata/status", value: "open" }], { afterHash: "a0" }), divEvent("update", "2026-07-20T01:00:00Z", [{ op: "replace", path: "/metadata/assignee", value: "x" }], { afterHash: "b1" })], itemPresent: true },
        head: { events: [divEvent("create", "2026-07-19T00:00:00Z", [{ op: "add", path: "/metadata/status", value: "open" }], { afterHash: "a0" }), divEvent("update", "2026-07-20T02:00:00Z", [{ op: "replace", path: "/metadata/priority", value: 1 }], { afterHash: "h1" })], itemPresent: true },
      }),
      classifyItemDivergence({
        id: "pm-a",
        ancestor: { events: [divEvent("create", "2026-07-19T00:00:00Z", [{ op: "add", path: "/metadata/status", value: "open" }], { afterHash: "a0" })], itemPresent: true },
        base: { events: [divEvent("create", "2026-07-19T00:00:00Z", [{ op: "add", path: "/metadata/status", value: "open" }], { afterHash: "a0" }), divEvent("update", "2026-07-20T01:00:00Z", [{ op: "replace", path: "/metadata/assignee", value: "x" }], { afterHash: "b1" })], itemPresent: true },
        head: { events: [divEvent("create", "2026-07-19T00:00:00Z", [{ op: "add", path: "/metadata/status", value: "open" }], { afterHash: "a0" }), divEvent("update", "2026-07-20T02:00:00Z", [{ op: "replace", path: "/metadata/priority", value: 1 }], { afterHash: "h1" })], itemPresent: true },
      }),
    ];
    // both are union-safe; tie-break by id ascending → pm-a before pm-z
    const summary = buildDivergence(items, {
      base: "main", head: "feat/x", baseSha: "s1", headSha: "s2", ancestorSha: "s0",
      workspace: ".agents/pm", pmVersion: "test", fence: { attributesInstalled: true, driversConfigured: true, ok: true, missing: [] },
    });
    assert.deepEqual(summary.items.map((i) => i.id), ["pm-a", "pm-z"]);
  });

  test("buildDivergence --include-clean surfaces one-sided items", () => {
    const items = [
      classifyItemDivergence({
        id: "pm-h",
        ancestor: { events: [divEvent("create", "2026-07-19T00:00:00Z", [], { afterHash: "a0" })], itemPresent: true },
        base: { events: [divEvent("create", "2026-07-19T00:00:00Z", [], { afterHash: "a0" })], itemPresent: true },
        head: { events: [divEvent("create", "2026-07-19T00:00:00Z", [], { afterHash: "a0" }), divEvent("update", "2026-07-20T01:00:00Z", [{ op: "replace", path: "/metadata/status", value: "in_progress" }], { afterHash: "h1" })], itemPresent: true },
      }),
      classifyItemDivergence({
        id: "pm-b",
        ancestor: { events: [divEvent("create", "2026-07-19T00:00:00Z", [], { afterHash: "a0" })], itemPresent: true },
        base: { events: [divEvent("create", "2026-07-19T00:00:00Z", [], { afterHash: "a0" }), divEvent("update", "2026-07-20T01:00:00Z", [{ op: "replace", path: "/metadata/title", value: "New" }], { afterHash: "b1" })], itemPresent: true },
        head: { events: [divEvent("create", "2026-07-19T00:00:00Z", [], { afterHash: "a0" })], itemPresent: true },
      }),
    ];
    const summary = buildDivergence(items, {
      base: "main", head: "feat/x", baseSha: "s1", headSha: "s2", ancestorSha: "s0",
      workspace: ".agents/pm", pmVersion: "test", fence: { attributesInstalled: true, driversConfigured: true, ok: true, missing: [] },
      includeClean: true,
    });
    // head-only (rank 4) before base-only (rank 5)
    assert.deepEqual(summary.items.map((i) => i.kind), ["head-only", "base-only"]);
  });

  test("buildDivergence: unrelated histories (ancestorSha === undefined) treats every changed item as one-sided", () => {
    const items = [
      classifyItemDivergence({
        id: "pm-h",
        ancestor: { events: [], itemPresent: false },
        base: { events: [], itemPresent: false },
        head: { events: [divEvent("create", "2026-07-20T01:00:00Z", [{ op: "add", path: "/metadata/title", value: "H" }], { afterHash: "h1" })], itemPresent: true },
      }),
    ];
    const summary = buildDivergence(items, {
      base: "main", head: "feat/x", baseSha: "s1", headSha: "s2", ancestorSha: undefined,
      workspace: ".agents/pm", pmVersion: "test", fence: { attributesInstalled: true, driversConfigured: true, ok: true, missing: [] },
      includeClean: true,
    });
    assert.equal(summary.ancestorSha, undefined);
    assert.equal(summary.verdict, "clean");
    assert.equal(summary.items[0]?.kind, "head-only");
  });

  test("buildDivergence: unrelatedHistories is an explicit boolean that survives JSON round-trip", () => {
    const item = classifyItemDivergence({
      id: "pm-h",
      ancestor: { events: [], itemPresent: false },
      base: { events: [], itemPresent: false },
      head: { events: [divEvent("create", "2026-07-20T01:00:00Z", [{ op: "add", path: "/metadata/title", value: "H" }], { afterHash: "h1" })], itemPresent: true },
    });
    const common = {
      base: "main", head: "feat/x", baseSha: "s1", headSha: "s2",
      workspace: ".agents/pm", pmVersion: "test",
      fence: { attributesInstalled: true, driversConfigured: true, ok: true, missing: [] },
    };

    const unrelated = buildDivergence([item], { ...common, ancestorSha: undefined });
    assert.equal(unrelated.unrelatedHistories, true);
    // JSON.stringify drops `undefined`, so `ancestorSha` disappears from the wire
    // format — the boolean is the only signal a JSON consumer can rely on.
    const wire = JSON.parse(JSON.stringify(unrelated));
    assert.equal("ancestorSha" in wire, false);
    assert.equal(wire.unrelatedHistories, true);

    const related = buildDivergence([item], { ...common, ancestorSha: "s0" });
    assert.equal(related.unrelatedHistories, false);
    assert.equal(JSON.parse(JSON.stringify(related)).unrelatedHistories, false);
  });

  test("buildDivergence recommends --allow-unrelated-histories only when there is no merge base", () => {
    const item = classifyItemDivergence({
      id: "pm-h",
      ancestor: { events: [], itemPresent: false },
      base: { events: [], itemPresent: false },
      head: { events: [divEvent("create", "2026-07-20T01:00:00Z", [{ op: "add", path: "/metadata/title", value: "H" }], { afterHash: "h1" })], itemPresent: true },
    });
    const common = {
      base: "main", head: "feat/x", baseSha: "s1", headSha: "s2",
      workspace: ".agents/pm", pmVersion: "test",
      fence: { attributesInstalled: true, driversConfigured: true, ok: true, missing: [] },
    };

    // git refuses a no-merge-base merge outright, so the bare form would be a
    // command that cannot succeed.
    const unrelated = buildDivergence([item], { ...common, ancestorSha: undefined });
    assert.ok(unrelated.recommendedCommands.includes("git merge --allow-unrelated-histories main"));
    assert.equal(unrelated.recommendedCommands.includes("git merge main"), false);

    const related = buildDivergence([item], { ...common, ancestorSha: "s0" });
    assert.ok(related.recommendedCommands.includes("git merge main"));
    assert.equal(related.recommendedCommands.some((c) => c.includes("--allow-unrelated-histories")), false);
  });

  const DRIVERS = {
    itemToonDriver: "pm merge driver item %O %A %B",
    historyDriver: "pm merge driver history %O %A %B",
  };

  test("evaluateFence: ok when git resolves both merge attributes and both drivers exist", () => {
    const fence = evaluateFence({ itemToonAttr: "pm-item-toon", historyAttr: "pm-history", ...DRIVERS });
    assert.equal(fence.ok, true);
    assert.equal(fence.attributesInstalled, true);
    assert.equal(fence.driversConfigured, true);
    assert.deepEqual(fence.missing, []);
  });

  test("evaluateFence: not ok when git resolves no merge attribute for the pm paths", () => {
    const fence = evaluateFence({ itemToonAttr: undefined, historyAttr: undefined, ...DRIVERS });
    assert.equal(fence.ok, false);
    assert.equal(fence.attributesInstalled, false);
  });

  test("evaluateFence: not ok when only one of the two attributes resolves", () => {
    assert.equal(evaluateFence({ itemToonAttr: "pm-item-toon", historyAttr: undefined, ...DRIVERS }).attributesInstalled, false);
    assert.equal(evaluateFence({ itemToonAttr: undefined, historyAttr: "pm-history", ...DRIVERS }).attributesInstalled, false);
  });

  test("evaluateFence: a foreign merge driver on the pm paths is not the pm fence", () => {
    // Another tool claiming these paths must not read as the pm fence being installed.
    const fence = evaluateFence({ itemToonAttr: "union", historyAttr: "union", ...DRIVERS });
    assert.equal(fence.attributesInstalled, false);
    assert.equal(fence.ok, false);
  });

  test("evaluateFence: not ok when drivers not configured", () => {
    const fence = evaluateFence({
      itemToonAttr: "pm-item-toon",
      historyAttr: "pm-history",
      itemToonDriver: undefined,
      historyDriver: undefined,
    });
    assert.equal(fence.ok, false);
    assert.equal(fence.driversConfigured, false);
  });

  test("fenceProbePaths prefers a real observed item path over the conventional fallback", () => {
    assert.deepEqual(fenceProbePaths(".agents/pm"), {
      historyPath: ".agents/pm/history/pm-fence-probe.jsonl",
      itemPath: ".agents/pm/tasks/pm-fence-probe.toon",
    });
    assert.deepEqual(fenceProbePaths(".agents/pm", ".agents/pm/features/pm-x.toon"), {
      historyPath: ".agents/pm/history/pm-fence-probe.jsonl",
      itemPath: ".agents/pm/features/pm-x.toon",
    });
  });

  test("checkAttrMerge resolves what git would actually apply, including a nested attributes file", () => {
    const dir = mkdtempSync(join(tmpdir(), "pm-brief-attr-"));
    try {
      spawnSync("git", ["init", "-q", "-b", "main", "."], { cwd: dir, stdio: "pipe", encoding: "utf-8" });
      mkdirSync(join(dir, ".agents", "pm", "history"), { recursive: true });
      // Attributes live in a SUBDIRECTORY, not at the repo root — the case that
      // repo-root .gitattributes parsing cannot see.
      writeFileSync(
        join(dir, ".agents", "pm", ".gitattributes"),
        'history/*.jsonl merge=pm-history\ntasks/*.toon merge=pm-item-toon\n',
      );

      const resolved = checkAttrMerge(dir, [
        ".agents/pm/history/pm-fence-probe.jsonl",
        ".agents/pm/tasks/pm-fence-probe.toon",
        ".agents/pm/unfenced/other.txt",
      ]);
      assert.equal(resolved.get(".agents/pm/history/pm-fence-probe.jsonl"), "pm-history");
      assert.equal(resolved.get(".agents/pm/tasks/pm-fence-probe.toon"), "pm-item-toon");
      // "unspecified" carries no driver name and must be dropped, not stored.
      assert.equal(resolved.has(".agents/pm/unfenced/other.txt"), false);

      const fence = evaluateFence({
        historyAttr: resolved.get(".agents/pm/history/pm-fence-probe.jsonl"),
        itemToonAttr: resolved.get(".agents/pm/tasks/pm-fence-probe.toon"),
        ...DRIVERS,
      });
      assert.equal(fence.attributesInstalled, true, "a nested .gitattributes still fences the workspace");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("renderMarkdownDivergence emits verdict heading and empty case", () => {
    const summary = buildDivergence([], {
      base: "main", head: "feat/x", baseSha: "s1", headSha: "s2", ancestorSha: "s0",
      workspace: ".agents/pm", pmVersion: "test", generatedAt: "2026-07-24T00:00:00Z",
      fence: { attributesInstalled: true, driversConfigured: true, ok: true, missing: [] },
    });
    const md = renderMarkdownDivergence(summary);
    assert.match(md, /No pm item divergence between main and feat\/x/);
  });

  test("renderMarkdownDivergence emits fence warning when not ok", () => {
    const items = [
      classifyItemDivergence({
        id: "pm-uni",
        ancestor: { events: [divEvent("create", "2026-07-19T00:00:00Z", [], { afterHash: "a0" })], itemPresent: true },
        base: { events: [divEvent("create", "2026-07-19T00:00:00Z", [], { afterHash: "a0" }), divEvent("update", "2026-07-20T01:00:00Z", [{ op: "replace", path: "/metadata/priority", value: 1 }], { afterHash: "b1" })], itemPresent: true },
        head: { events: [divEvent("create", "2026-07-19T00:00:00Z", [], { afterHash: "a0" }), divEvent("update", "2026-07-20T02:00:00Z", [{ op: "replace", path: "/metadata/assignee", value: "bob" }], { afterHash: "h1" })], itemPresent: true },
      }),
    ];
    const summary = buildDivergence(items, {
      base: "main", head: "feat/x", baseSha: "s1", headSha: "s2", ancestorSha: "s0",
      workspace: ".agents/pm", pmVersion: "test", generatedAt: "2026-07-24T00:00:00Z",
      fence: { attributesInstalled: false, driversConfigured: true, ok: false, missing: [".gitattributes entries"] },
    });
    const md = renderMarkdownDivergence(summary);
    assert.match(md, /Merge Driver Fence Not Installed/);
    assert.match(md, /pm merge install/);
  });

  test("renderTextDivergence and renderSlackDivergence produce expected output", () => {
    const items = [
      classifyItemDivergence({
        id: "pm-coll",
        ancestor: { events: [divEvent("create", "2026-07-19T00:00:00Z", [{ op: "add", path: "/metadata/status", value: "open" }], { afterHash: "a0" })], itemPresent: true },
        base: { events: [divEvent("create", "2026-07-19T00:00:00Z", [{ op: "add", path: "/metadata/status", value: "open" }], { afterHash: "a0" }), divEvent("update", "2026-07-20T01:00:00Z", [{ op: "replace", path: "/metadata/status", value: "closed" }], { afterHash: "b1" })], itemPresent: true },
        head: { events: [divEvent("create", "2026-07-19T00:00:00Z", [{ op: "add", path: "/metadata/status", value: "open" }], { afterHash: "a0" }), divEvent("update", "2026-07-20T02:00:00Z", [{ op: "replace", path: "/metadata/status", value: "in_progress" }], { afterHash: "h1" })], itemPresent: true },
      }),
    ];
    const summary = buildDivergence(items, {
      base: "main", head: "feat/x", baseSha: "s1", headSha: "s2", ancestorSha: "s0",
      workspace: ".agents/pm", pmVersion: "test", generatedAt: "2026-07-24T00:00:00Z",
      fence: { attributesInstalled: true, driversConfigured: true, ok: true, missing: [] },
    });
    const text = renderTextDivergence(summary);
    assert.match(text, /Divergence: main <- feat\/x/);
    assert.match(text, /verdict: review-required/);
    assert.match(text, /pm-coll/);
    const slack = renderSlackDivergence(summary);
    assert.match(slack, /\*Divergence/);
    assert.match(slack, /Field Collision/);
  });
});

// ---------------------------------------------------------------------------
// brief diverge end-to-end integration test (real git repo + real pm CLI)
// ---------------------------------------------------------------------------

describe("brief diverge end-to-end", () => {
  const cases = [
    { name: "integration: real git repo with divergent branches", tracker: ".agents/pm", absolute: false },
    { name: "integration: custom in-repo tracker reported as an absolute SDK path", tracker: "project/tracker", absolute: true },
  ];
  for (const { name, tracker, absolute } of cases) test(name, async () => {
    const tmpDir = await realpath(await mkdtemp(join(tmpdir(), "pm-diverge-test-")));
    try {
      const git = (args: string[]) => { const r = spawnSync("git", args, { cwd: tmpDir, stdio: "pipe", encoding: "utf-8", maxBuffer: 64 * 1024 * 1024 }); if (r.status !== 0) throw new Error(`git ${args.join(" ")} failed: ${r.stderr}`); return r.stdout.trim(); };
      const pm = (args: string[]) => { const r = spawnSync(process.execPath, [INSTALLED_PM_ENTRY, ...args], { cwd: tmpDir, stdio: "pipe", encoding: "utf-8", maxBuffer: 64 * 1024 * 1024 }); if (r.status !== 0) throw new Error(`pm ${args.join(" ")} failed: ${r.stderr}`); return r.stdout.trim(); };

      // init repo
      git(["init"]);
      git(["config", "user.email", "test@test.com"]);
      git(["config", "user.name", "Test"]);
      const pmPath = join(tmpDir, tracker);

      // init pm tracker
      pm(["init", "--pm-path", pmPath]);

      // create 3 items — this is the ancestor
      pm(["--pm-path", pmPath, "create", "Task", "--title", "Item 1", "--author", "agent-a", "--json"]);
      pm(["--pm-path", pmPath, "create", "Task", "--title", "Item 2", "--author", "agent-a", "--json"]);
      pm(["--pm-path", pmPath, "create", "Task", "--title", "Item 3", "--author", "agent-a", "--json"]);
      git(["add", "--", tracker]);
      git(["commit", "-m", "ancestor: 3 items"]);
      const ancestorSha = git(["rev-parse", "HEAD"]);

      // get item ids
      const listOutput = pm(["--pm-path", pmPath, "list", "--all", "--json", "--strict-read", "--no-truncate", "--output-budget", "unbounded", "--output-limit", "unbounded", "--output-include", "full"]);
      const parsed = JSON.parse(listOutput) as { items?: Array<{ id: string; title: string }> };
      const itemList = parsed.items ?? (parsed as unknown as Array<{ id: string; title: string }>);
      const item1 = itemList.find((i) => i.title === "Item 1")?.id;
      const item2 = itemList.find((i) => i.title === "Item 2")?.id;
      const item3 = itemList.find((i) => i.title === "Item 3")?.id;
      assert.ok(item1 && item2 && item3, "all 3 items created");

      // Branch A: change item1 status, item2 priority
      git(["checkout", "-b", "branch-a"]);
      pm(["--pm-path", pmPath, "update", item1!, "--status", "in_progress", "--author", "agent-a"]);
      pm(["--pm-path", pmPath, "update", item2!, "--priority", "1", "--author", "agent-a"]);
      git(["add", "--", tracker]);
      git(["commit", "-m", "branch-a: item1 status, item2 priority"]);

      // Branch B (from ancestor): change item1 status to different value (field-collision),
      // item3 title (one-sided), item2 assignee (union-safe with A's priority edit)
      git(["checkout", ancestorSha]);
      git(["checkout", "-b", "branch-b"]);
      pm(["--pm-path", pmPath, "update", item1!, "--status", "blocked", "--author", "agent-b"]);
      pm(["--pm-path", pmPath, "update", item3!, "--title", "Item 3 Renamed", "--author", "agent-b"]);
      pm(["--pm-path", pmPath, "update", item2!, "--assignee", "agent-b", "--author", "agent-b"]);
      git(["add", "--", tracker]);
      git(["commit", "-m", "branch-b: item1 status (collision), item3 title, item2 assignee"]);

      // Drive the REAL registered command, not a re-implementation of its pipeline.
      // This is what covers the wiring the unit tests cannot reach: ref resolution,
      // pmRootRelFromCtx, listChangedPaths, classifyPaths, the check-attr fence probe,
      // renderer selection and --output.
      const { commands } = await activateBrief();
      const runDiverge = async (options: Record<string, unknown>, pmRoot: string): Promise<DivergeCommandResult> =>
        (await runRegisteredCommandForTest(commands, {
          command: "brief diverge",
          args: ["branch-b"],
          options,
          global: { json: false },
          pmRoot,
        })).result as DivergeCommandResult;

      // the command resolves the repo from process.cwd(), so run it inside the fixture
      const previousCwd = process.cwd();
      let jsonResult: DivergeCommandResult;
      let markdownResult: DivergeCommandResult;
      const outFile = join(tmpDir, "diverge.json");
      try {
        process.chdir(tmpDir);
        jsonResult = await runDiverge({ head: "branch-a", "include-clean": true, format: "json", output: outFile }, absolute ? pmPath : tracker);
        markdownResult = await runDiverge({ head: "branch-a", "include-clean": true }, pmPath);
      } finally {
        process.chdir(previousCwd);
      }

      // --output path: the command reports the file it wrote plus a decision summary
      assert.equal(jsonResult.ok, true);
      assert.equal(jsonResult.format, "json");
      assert.equal(jsonResult.output, outFile);
      assert.equal(jsonResult.verdict, "review-required");

      const json = await readFile(outFile, "utf-8");
      const summary = JSON.parse(json) as {
        verdict: string;
        workspace: string;
        base: string;
        head: string;
        ancestorSha?: string;
        fence: { ok: boolean };
        items: Array<{ id: string; kind: string; collidingFields: string[] }>;
      };

      // ref resolution and workspace wiring came from the command, not the test
      assert.equal(summary.base, "branch-b");
      assert.equal(summary.head, "branch-a");
      assert.equal(summary.workspace, tracker);
      assert.ok(!json.includes(JSON.stringify(tmpDir).slice(1, -1)), "exported JSON omits the checkout prefix");
      assert.ok(summary.ancestorSha, "merge base resolved by the command");

      const item1Result = summary.items.find((i) => i.id === item1);
      const item2Result = summary.items.find((i) => i.id === item2);
      const item3Result = summary.items.find((i) => i.id === item3);
      assert.ok(item1Result);
      assert.ok(item2Result);
      assert.ok(item3Result);
      assert.equal(item1Result!.kind, "field-collision");
      assert.ok(item1Result!.collidingFields.includes("/metadata/status"));
      assert.equal(item2Result!.kind, "union-safe");
      // item3: only branch-b changed it (title) → one-sided
      assert.ok(item3Result!.kind === "base-only" || item3Result!.kind === "head-only", `item3 should be one-sided, got ${item3Result!.kind}`);

      // renderer selection: the default markdown path returns the rendered-result
      // envelope the pm renderer hook consumes
      assert.equal(markdownResult.pmBriefRendered, true);
      const markdown = String(markdownResult.output);
      assert.match(markdown, /review-required/);
      assert.ok(!markdown.includes(tmpDir), "markdown omits the checkout prefix");
      assert.ok(markdown.includes(`${tracker} · pm `), "markdown uses the same workspace label");
      assert.ok(markdown.includes(item1!), "markdown render names the colliding item");
    } finally {
      await rm(tmpDir, { recursive: true, force: true });
    }
  });
});

// ---------------------------------------------------------------------------
// brief diverge — review round 2 (CodeRabbit findings)
// ---------------------------------------------------------------------------
describe("brief diverge / review round 2 hardening", () => {
  test("scanHistoryJsonl counts an object line without ts as malformed (single source of truth)", () => {
    // Previously parseHistoryJsonl dropped this line while countMalformedLines did
    // not count it, so the report under-stated the data loss.
    const text = [
      JSON.stringify({ ts: "2026-07-20T00:00:00Z", op: "create", after_hash: "a1" }),
      JSON.stringify({ op: "update", author: "bob" }), // parses as an object, but no ts
      "{not json at all",
      "",
      "   ",
      JSON.stringify(["an", "array"]), // parses, but is not an object
    ].join("\n");

    const scan = scanHistoryJsonl(text);
    assert.equal(scan.events.length, 1);
    assert.equal(scan.malformedLines, 3, "no-ts object, non-JSON line, and array line are all unusable");
    // The wrappers must agree with the single pass, and with each other.
    assert.deepEqual(parseHistoryJsonl(text), scan.events);
    assert.equal(countMalformedLines(text), scan.malformedLines);
    // Blank lines are never counted.
    assert.equal(scanHistoryJsonl("\n\n   \n").malformedLines, 0);
    assert.equal(scanHistoryJsonl(undefined).malformedLines, 0);
  });

  test("pmRootRelFromCtx accepts an in-repo directory whose name merely starts with dots", () => {
    // `rel.startsWith("..")` used to reject this legitimate sibling.
    assert.equal(pmRootRelFromCtx("/repo/..cache/pm", "/repo"), "..cache/pm");
    assert.equal(pmRootRelFromCtx("/repo/.agents/pm", "/repo"), ".agents/pm");
  });

  test("pmRootRelFromCtx rejects a pm root outside the repo and one equal to the repo root", () => {
    assert.throws(() => pmRootRelFromCtx("/elsewhere/pm", "/repo"), /outside the git repository root/);
    assert.throws(() => pmRootRelFromCtx("/repo/../pm", "/repo"), /outside the git repository root/);
    // An empty relative path would make every downstream prefix a bare "/…" and
    // match nothing, silently reporting no divergence. It must fail loudly.
    assert.throws(() => pmRootRelFromCtx("/repo", "/repo"), /resolves to the git repository root/);
  });

  test("git readers fail loudly instead of reporting a false clean verdict", () => {
    // A non-existent repo root makes git itself fail. The safety property is that
    // this surfaces as an error rather than as "nothing changed" / "file absent",
    // which would render as a `clean` verdict.
    const missing = "/nonexistent-repo-root-for-pm-brief-diverge-test";
    assert.throws(() => listChangedPaths(missing, "aaaa", "bbbb", ".agents/pm"), /git (diff|ls-tree).*(failed|could not run)/);
    assert.throws(() => readBlob(missing, "aaaa", ".agents/pm/history/x.jsonl"), /git show.*(failed|could not run)/);
    assert.throws(() => mergeBase(missing, "aaaa", "bbbb"), /git merge-base.*(failed|could not run)/);
    assert.throws(() => resolveRepoRoot(missing), /Unable to determine git repo root/);
  });

  test("git readers distinguish missing content from invalid revisions and commands", () => {
    const repo = process.cwd();
    assert.throws(() => mergeBase(repo, "HEAD", "definitely-missing-ref"), /git merge-base failed/);
    assert.throws(() => listChangedPaths(repo, "HEAD", "definitely-missing-ref", ".agents/pm"), /git diff failed/);
    assert.equal(readBlob(repo, "HEAD", ".agents/pm/history/definitely-missing.jsonl"), undefined);
    assert.throws(() => readBlob(repo, "--definitely-invalid-option", "x"), /git show .* failed/);
  });

  test("check-attr failures cannot be mistaken for an installed merge fence", async () => {
    const nonRepo = await mkdtemp(join(tmpdir(), "pm-brief-non-repo-"));
    try {
      assert.throws(() => checkAttrMerge(nonRepo, [".agents/pm/tasks/pm-a.toon"]), /git check-attr failed/);
    } finally {
      await rm(nonRepo, { recursive: true, force: true });
    }
  });

  test("a signaled git process fails closed instead of returning an empty change set", async (t) => {
    if (process.platform === "win32") {
      t.skip("POSIX signal semantics are not available on Windows");
      return;
    }
    const fakeBin = await mkdtemp(join(tmpdir(), "pm-brief-signaled-git-"));
    const previousPath = process.env.PATH;
    try {
      const fakeGit = join(fakeBin, "git");
      await writeFile(fakeGit, "#!/bin/sh\nkill -TERM $$\n", "utf-8");
      await chmod(fakeGit, 0o755);
      process.env.PATH = `${fakeBin}:${previousPath ?? ""}`;
      assert.throws(() => listChangedPaths(process.cwd(), "HEAD", "HEAD", ".agents/pm"), /terminated by signal SIGTERM/);
    } finally {
      if (previousPath === undefined) delete process.env.PATH;
      else process.env.PATH = previousPath;
      await rm(fakeBin, { recursive: true, force: true });
    }
  });

  test("git ref and default-base discovery report actionable usage errors", () => {
    assert.throws(() => resolveRef(process.cwd(), "refs/heads/definitely-missing-pm-brief-ref"), /Unknown git ref/);
    const empty = mkdtempSync(join(tmpdir(), "pm-brief-no-default-base-"));
    try {
      const initialized = spawnSync("git", ["init", "-q", empty], { encoding: "utf-8" });
      assert.equal(initialized.status, 0, initialized.stderr);
      assert.throws(() => detectDefaultBase(empty), /Unable to detect a default base branch/);
    } finally {
      rmSync(empty, { recursive: true, force: true });
    }
  });

  test("mergeBase returns undefined only for the legitimate no-merge-base case", () => {
    // Real repo, two orphan roots: git exits 1, which means "unrelated histories"
    // and must stay a non-throwing undefined rather than becoming an error.
    const dir = mkdtempSync(join(tmpdir(), "pm-brief-mb-"));
    try {
      const git = (...args: string[]): void => {
        spawnSync("git", args, { cwd: dir, stdio: "pipe", encoding: "utf-8" });
      };
      git("init", "-q", "-b", "main", ".");
      git("config", "user.email", "t@t.t");
      git("config", "user.name", "t");
      writeFileSync(join(dir, "a.txt"), "a");
      git("add", "-A");
      git("commit", "-qm", "root a");
      git("checkout", "-q", "--orphan", "other");
      git("rm", "-rq", "--cached", ".");
      writeFileSync(join(dir, "b.txt"), "b");
      git("add", "-A");
      git("commit", "-qm", "root b");

      assert.equal(mergeBase(dir, "main", "other"), undefined);
      // A shared history still yields a sha.
      assert.ok(mergeBase(dir, "main", "main"));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

// ---------------------------------------------------------------------------
// brief duplicates — post-merge near-duplicate sweep
// ---------------------------------------------------------------------------

/** Helper: build a synthetic SimilarItemMatch with sane defaults. */
function match(id: string, score: number, reason: SimilarItemMatch["reason"] = "title_token_jaccard", title = id): SimilarItemMatch {
  return { id, title, status: "open", type: "Task", score, reason };
}

/** Helper: build a PmItem with the fields the sweep needs. */
function dupItem(id: string, opts: { title?: string; status?: string; type?: string; createdAt?: string } = {}): PmItem {
  return {
    id,
    title: opts.title ?? id,
    type: opts.type ?? "Task",
    status: opts.status ?? "open",
    created_at: opts.createdAt,
  };
}

describe("brief duplicates", () => {
  test("selectDuplicateCandidates keeps all statuses by default and applies --status and --since filters", () => {
    const items: PmItem[] = [
      dupItem("pm-a", { status: "open", createdAt: "2026-07-20T00:00:00Z" }),
      dupItem("pm-b", { status: "closed", createdAt: "2026-07-18T00:00:00Z" }),
      dupItem("pm-c", { status: "in_progress", createdAt: "2026-07-25T00:00:00Z" }),
    ];
    // default: all statuses
    assert.equal(selectDuplicateCandidates(items).length, 3);
    // status filter
    assert.equal(selectDuplicateCandidates(items, { statuses: ["open"] }).map((i) => i.id).join(","), "pm-a");
    // since filter: only items at or after the timestamp
    assert.equal(selectDuplicateCandidates(items, { since: "2026-07-25T00:00:00Z" }).map((i) => i.id).join(","), "pm-c");
    // since + status combined
    assert.equal(selectDuplicateCandidates(items, { statuses: ["open", "in_progress"], since: "2026-07-20T00:00:00Z" }).length, 2);
  });

  test("no-duplicates case yields an empty summary and a clean text line", () => {
    const items: PmItem[] = [dupItem("pm-a"), dupItem("pm-b")];
    const summary = buildDuplicateSweep(items, new Map(), { threshold: 0.6 });
    assert.equal(summary.count, 0);
    assert.equal(summary.pairs.length, 0);
    assert.equal(summary.scanned, 2);
    assert.match(renderTextDuplicates(summary), /No likely duplicate items found/);
    assert.match(renderMarkdownDuplicates(summary), /_No likely duplicate items found._/);
  });

  test("exact-title pair is reported with the exact_title reason", () => {
    const items: PmItem[] = [
      dupItem("pm-a", { title: "Fix flaky auth test" }),
      dupItem("pm-b", { title: "Fix flaky auth test" }),
    ];
    const matches = new Map<string, SimilarItemMatch[]>([
      ["pm-a", [match("pm-b", 1, "exact_title")]],
    ]);
    const summary = buildDuplicateSweep(items, matches, { threshold: 0.6 });
    assert.equal(summary.count, 1);
    assert.equal(summary.pairs[0].reason, "exact_title");
    assert.equal(summary.pairs[0].score, 1);
  });

  test("token-jaccard pair is reported with the title_token_jaccard reason", () => {
    const items: PmItem[] = [
      dupItem("pm-a", { title: "Fix flaky auth test" }),
      dupItem("pm-b", { title: "flaky auth test fails intermittently" }),
    ];
    const matches = new Map<string, SimilarItemMatch[]>([
      ["pm-a", [match("pm-b", 0.565, "title_token_jaccard")]],
    ]);
    const summary = buildDuplicateSweep(items, matches, { threshold: 0.6 });
    assert.equal(summary.count, 1);
    assert.equal(summary.pairs[0].reason, "title_token_jaccard");
    assert.equal(summary.pairs[0].score, 0.565);
  });

  test("pair collapsing: A~B and B~A collapse to one pair keyed on the sorted id pair", () => {
    const items: PmItem[] = [
      dupItem("pm-a", { title: "Fix flaky auth test" }),
      dupItem("pm-b", { title: "Fix flaky auth test" }),
    ];
    // Both directions report a match; the lower score should be overridden by the higher.
    const matches = new Map<string, SimilarItemMatch[]>([
      ["pm-a", [match("pm-b", 0.5, "title_token_jaccard")]],
      ["pm-b", [match("pm-a", 0.9, "title_token_jaccard")]],
    ]);
    const summary = buildDuplicateSweep(items, matches, { threshold: 0.6 });
    assert.equal(summary.count, 1, "A~B and B~A collapse to a single pair");
    assert.equal(summary.pairs[0].id, "pm-a|pm-b");
    assert.equal(summary.pairs[0].score, 0.9, "the highest score is kept");
  });

  test("ranking is by score descending then pair id for stable output", () => {
    const items: PmItem[] = [
      dupItem("pm-a", { title: "x" }),
      dupItem("pm-b", { title: "x" }),
      dupItem("pm-c", { title: "y" }),
      dupItem("pm-d", { title: "y" }),
    ];
    const matches = new Map<string, SimilarItemMatch[]>([
      ["pm-a", [match("pm-b", 0.7)]],
      ["pm-c", [match("pm-d", 0.9)]],
    ]);
    const summary = buildDuplicateSweep(items, matches, { threshold: 0.6 });
    assert.deepEqual(
      summary.pairs.map((p) => p.id),
      ["pm-c|pm-d", "pm-a|pm-b"],
      "higher score first",
    );
    // equal scores break ties by pair id ascending
    const even = new Map<string, SimilarItemMatch[]>([
      ["pm-a", [match("pm-b", 0.8)]],
      ["pm-c", [match("pm-d", 0.8)]],
    ]);
    const tied = buildDuplicateSweep(items, even, { threshold: 0.6 });
    assert.deepEqual(tied.pairs.map((p) => p.id), ["pm-a|pm-b", "pm-c|pm-d"]);
  });

  test("remediation: both open relates the newer item to the older (by created_at)", () => {
    const older: DuplicatePairItem = { id: "pm-a", title: "A", status: "open", type: "Task", createdAt: "2026-07-01T00:00:00Z" };
    const newer: DuplicatePairItem = { id: "pm-b", title: "B", status: "open", type: "Task", createdAt: "2026-07-10T00:00:00Z" };
    assert.equal(
      duplicateRemediationCommand(older, newer),
      "pm update pm-b --dep id=pm-a,kind=related",
    );
    // argument order must not matter (unordered)
    assert.equal(
      duplicateRemediationCommand(newer, older),
      "pm update pm-b --dep id=pm-a,kind=related",
    );
  });

  test("remediation: exactly one closed links the open item to the closed one", () => {
    const open: DuplicatePairItem = { id: "pm-a", title: "A", status: "open", type: "Task", createdAt: "2026-07-01T00:00:00Z" };
    const closed: DuplicatePairItem = { id: "pm-b", title: "B", status: "closed", type: "Task", createdAt: "2026-07-10T00:00:00Z" };
    assert.equal(
      duplicateRemediationCommand(open, closed),
      "pm update pm-a --dep id=pm-b,kind=related",
    );
    // swapped argument order keeps the same command (open relates to closed)
    assert.equal(
      duplicateRemediationCommand(closed, open),
      "pm update pm-a --dep id=pm-b,kind=related",
    );
  });

  test("remediation uses the one available creation timestamp before id ordering", () => {
    const dated: DuplicatePairItem = { id: "pm-z", title: "Dated", status: "open", type: "Task", createdAt: "2026-07-20T00:00:00Z" };
    const undated: DuplicatePairItem = { id: "pm-a", title: "Undated", status: "open", type: "Task" };
    assert.equal(duplicateRemediationCommand(dated, undated), "pm update pm-a --dep id=pm-z,kind=related");
    assert.equal(duplicateRemediationCommand(undated, dated), "pm update pm-a --dep id=pm-z,kind=related");
  });

  test("remediation without creation timestamps uses stable id ordering", () => {
    const higher: DuplicatePairItem = { id: "pm-z", title: "Higher id", status: "open", type: "Task" };
    const lower: DuplicatePairItem = { id: "pm-a", title: "Lower id", status: "open", type: "Task" };
    assert.equal(duplicateRemediationCommand(higher, lower), "pm update pm-z --dep id=pm-a,kind=related");
    assert.equal(duplicateRemediationCommand(lower, higher), "pm update pm-z --dep id=pm-a,kind=related");
  });

  test("--limit truncates the ranked pair list", () => {
    const items: PmItem[] = [
      dupItem("pm-a", { title: "x" }),
      dupItem("pm-b", { title: "x" }),
      dupItem("pm-c", { title: "y" }),
      dupItem("pm-d", { title: "y" }),
      dupItem("pm-e", { title: "z" }),
      dupItem("pm-f", { title: "z" }),
    ];
    const matches = new Map<string, SimilarItemMatch[]>([
      ["pm-a", [match("pm-b", 0.9)]],
      ["pm-c", [match("pm-d", 0.8)]],
      ["pm-e", [match("pm-f", 0.7)]],
    ]);
    const summary = buildDuplicateSweep(items, matches, { threshold: 0.6, limit: 2 });
    assert.equal(summary.count, 2);
    assert.deepEqual(summary.pairs.map((p) => p.id), ["pm-a|pm-b", "pm-c|pm-d"]);
  });

  test("text format renders both ids, titles, statuses, types, score, reason, and remediation", () => {
    const items: PmItem[] = [
      dupItem("pm-a", { title: "Fix flaky auth test", status: "open", type: "Task", createdAt: "2026-07-01T00:00:00Z" }),
      dupItem("pm-b", { title: "Fix flaky auth test", status: "in_progress", type: "Issue", createdAt: "2026-07-10T00:00:00Z" }),
    ];
    const matches = new Map<string, SimilarItemMatch[]>([
      ["pm-a", [match("pm-b", 1, "exact_title")]],
    ]);
    const summary = buildDuplicateSweep(items, matches, { threshold: 0.6 });
    const text = renderTextDuplicates(summary);
    assert.match(text, /pm-a\|pm-b  score 1  exact_title/);
    assert.match(text, /pm-a: Fix flaky auth test \(Task, open\)/);
    assert.match(text, /pm-b: Fix flaky auth test \(Issue, in_progress\)/);
    assert.match(text, /→ pm update pm-b --dep id=pm-a,kind=related/);
  });

  test("markdown format renders headers, score, reason, and remediation", () => {
    const items: PmItem[] = [
      dupItem("pm-a", { title: "A", status: "open" }),
      dupItem("pm-b", { title: "A", status: "closed" }),
    ];
    const matches = new Map<string, SimilarItemMatch[]>([
      ["pm-a", [match("pm-b", 0.65, "title_token_jaccard")]],
    ]);
    const summary = buildDuplicateSweep(items, matches, { threshold: 0.6 });
    const md = renderMarkdownDuplicates(summary);
    assert.match(md, /# pm brief duplicates/);
    assert.match(md, /## pm-a\|pm-b — score 0\.65 \(title_token_jaccard\)/);
    assert.match(md, /`pm-a` A \(Task, open\)/);
    assert.match(md, /`pm-b` A \(Task, closed\)/);
    assert.match(md, /\*\*Suggested:\*\* `pm update pm-a --dep id=pm-b,kind=related`/);
  });

  test("json output is a bare object (not wrapped) with the expected shape", () => {
    const items: PmItem[] = [
      dupItem("pm-a", { title: "A", status: "open", createdAt: "2026-07-01T00:00:00Z" }),
      dupItem("pm-b", { title: "A", status: "open", createdAt: "2026-07-10T00:00:00Z" }),
    ];
    const matches = new Map<string, SimilarItemMatch[]>([
      ["pm-a", [match("pm-b", 0.7, "title_token_jaccard")]],
    ]);
    const summary = buildDuplicateSweep(items, matches, { threshold: 0.6 });
    const parsed = JSON.parse(JSON.stringify(summary)) as DuplicateSweepSummary;
    // bare object: no envelope. `total`/`truncated` let a caller tell "1 pair found"
    // apart from "1 of 40 shown", matching brief since / brief diverge.
    assert.deepEqual(
      Object.keys(parsed).sort(),
      ["count", "generatedAt", "pairs", "scanned", "threshold", "total", "truncated"],
    );
    assert.equal(parsed.total, 1);
    assert.equal(parsed.truncated, false);
    assert.equal(parsed.count, 1);
    assert.equal(parsed.threshold, 0.6);
    assert.equal(parsed.scanned, 2);
    const pair = parsed.pairs[0] as DuplicatePair;
    assert.equal(pair.id, "pm-a|pm-b");
    assert.equal(pair.score, 0.7);
    assert.equal(pair.reason, "title_token_jaccard");
    assert.equal(pair.items.length, 2);
    assert.equal(pair.items[0].id, "pm-a");
    assert.equal(pair.items[1].id, "pm-b");
    assert.match(pair.remediation, /pm update pm-b --dep id=pm-a,kind=related/);
  });

  test("score is rounded to 3 decimals", () => {
    const items: PmItem[] = [dupItem("pm-a"), dupItem("pm-b")];
    const matches = new Map<string, SimilarItemMatch[]>([
      ["pm-a", [match("pm-b", 0.5652173913043478, "title_token_jaccard")]],
    ]);
    const summary = buildDuplicateSweep(items, matches, { threshold: 0.3 });
    assert.equal(summary.pairs[0].score, 0.565);
  });

  test("parseDuplicateThreshold rejects below 0, above 1, and non-numeric values", () => {
    assert.equal(parseDuplicateThreshold(undefined, 0.6), 0.6);
    assert.equal(parseDuplicateThreshold("0.5", 0.6), 0.5);
    assert.equal(parseDuplicateThreshold("1", 0.6), 1);
    assert.equal(parseDuplicateThreshold("0", 0.6), 0);
    assert.throws(() => parseDuplicateThreshold("-0.1", 0.6), /between 0 and 1/);
    assert.throws(() => parseDuplicateThreshold("1.1", 0.6), /between 0 and 1/);
    assert.throws(() => parseDuplicateThreshold("abc", 0.6), /between 0 and 1/);
  });

  test("parseSinceTimestamp accepts ISO dates and full timestamps, rejects invalid formats", () => {
    assert.equal(parseSinceTimestamp("2026-07-20"), "2026-07-20");
    assert.equal(parseSinceTimestamp("2026-07-20T00:00:00Z"), "2026-07-20T00:00:00Z");
    assert.equal(parseSinceTimestamp("2026-07-20T00:00:00+02:00"), "2026-07-20T00:00:00+02:00");
    assert.throws(() => parseSinceTimestamp("7d"), /ISO 8601 timestamp/);
    assert.throws(() => parseSinceTimestamp("not-a-date"), /ISO 8601 timestamp/);
    assert.throws(() => parseSinceTimestamp("2026-13-40"), /ISO 8601 timestamp/);
  });

  test("brief duplicates command is registered with the expected flags", async () => {
    assert.ok((await registeredCommandPaths()).includes("brief duplicates"), "brief duplicates command should be registered");
    const flags = await registeredFlagLongs("brief duplicates");
    for (const expected of ["--threshold", "--limit", "--status", "--since", "--format", "--output"]) {
      assert.ok(flags.includes(expected), `flag ${expected} should be registered`);
    }
  });

  test("command run rejects an out-of-range --threshold before touching the tracker", async () => {
    const { commands } = await activateBrief();
    const run = (options: Record<string, unknown>) =>
      runRegisteredCommandForTest(commands, { command: "brief duplicates", options, pmRoot: "/nonexistent-tracker" });
    await assert.rejects(() => run({ threshold: "1.5" }), /between 0 and 1/);
    await assert.rejects(() => run({ threshold: "-0.2" }), /between 0 and 1/);
    await assert.rejects(() => run({ threshold: "abc" }), /between 0 and 1/);
  });

  test("command run rejects a non-ISO --since before touching the tracker", async () => {
    const { commands } = await activateBrief();
    const run = (options: Record<string, unknown>) =>
      runRegisteredCommandForTest(commands, { command: "brief duplicates", options, pmRoot: "/nonexistent-tracker" });
    await assert.rejects(() => run({ since: "7d" }), /ISO 8601 timestamp/);
  });

  test("buildDuplicateSweep reports truncation instead of hiding it", () => {
    const items: PmItem[] = [
      dupItem("pm-a", { title: "Shared title", status: "open", createdAt: "2026-07-01T00:00:00Z" }),
      dupItem("pm-b", { title: "Shared title", status: "open", createdAt: "2026-07-02T00:00:00Z" }),
      dupItem("pm-c", { title: "Shared title", status: "open", createdAt: "2026-07-03T00:00:00Z" }),
    ];
    const matches = new Map<string, SimilarItemMatch[]>([
      ["pm-a", [match("pm-b", 0.9, "exact_title"), match("pm-c", 0.8, "exact_title")]],
      ["pm-b", [match("pm-c", 0.7, "exact_title")]],
    ]);
    const summary = buildDuplicateSweep(items, matches, { threshold: 0.6, limit: 1 });
    assert.equal(summary.count, 1, "only one pair is shown");
    assert.equal(summary.total, 3, "but three were found");
    assert.equal(summary.truncated, true, "and the caller can tell");
  });

  test("buildDuplicateSweep rejects a non-positive limit instead of reporting a clean tracker", () => {
    const items: PmItem[] = [
      dupItem("pm-a", { title: "A", status: "open", createdAt: "2026-07-01T00:00:00Z" }),
      dupItem("pm-b", { title: "A", status: "open", createdAt: "2026-07-02T00:00:00Z" }),
    ];
    const matches = new Map<string, SimilarItemMatch[]>([["pm-a", [match("pm-b", 0.9, "exact_title")]]]);
    for (const limit of [0, -1, 1.5]) {
      assert.throws(
        () => buildDuplicateSweep(items, matches, { threshold: 0.6, limit }),
        /limit must be a positive integer/,
        `limit ${limit} must be rejected, not silently reported as no duplicates`,
      );
    }
  });

  test("selectDuplicateCandidates throws on an unparseable since instead of keeping everything", () => {
    const items: PmItem[] = [
      dupItem("pm-a", { title: "A", status: "open", createdAt: "2026-07-01T00:00:00Z" }),
    ];
    // Date.parse yields NaN and `created < NaN` is false, so a naive guard would let
    // every item through and silently widen the sweep. This is the exported path a
    // direct SDK caller uses, so it must fail loudly.
    for (const bad of ["7d", "not-a-date", "totally bogus"]) {
      assert.throws(
        () => selectDuplicateCandidates(items, { since: bad }),
        /since must be an ISO 8601 timestamp/,
        `since ${JSON.stringify(bad)} must be rejected`,
      );
    }
  });

  test("selectDuplicateCandidates drops a since candidate that has no created_at", () => {
    const items: PmItem[] = [
      dupItem("pm-a", { title: "A", status: "open", createdAt: "2026-07-10T00:00:00Z" }),
      dupItem("pm-b", { title: "B", status: "open" }),
    ];
    const kept = selectDuplicateCandidates(items, { since: "2026-07-01T00:00:00Z" });
    assert.deepEqual(kept.map((i) => i.id), ["pm-a"], "an item with no created_at cannot be proven in-window");
  });

  test("collapseDuplicatePairs drops a pair whose matched id is absent from the loaded items", () => {
    const items: PmItem[] = [
      dupItem("pm-a", { title: "A", status: "open", createdAt: "2026-07-01T00:00:00Z" }),
    ];
    const itemsById = new Map(items.map((i) => [i.id, i]));
    // The SDK returned a match for an id this sweep never loaded; it must be skipped
    // rather than producing a pair with fabricated title/status/type.
    const matches = new Map<string, SimilarItemMatch[]>([["pm-a", [match("pm-ghost", 0.95, "exact_title")]]]);
    assert.deepEqual(collapseDuplicatePairs(items, matches, itemsById), []);
  });

  test("collapseDuplicatePairs ignores an SDK self-match without hiding valid peers", () => {
    const items: PmItem[] = [dupItem("pm-a"), dupItem("pm-b")];
    const itemsById = new Map(items.map((item) => [item.id, item]));
    const matches = new Map<string, SimilarItemMatch[]>([
      ["pm-a", [match("pm-a", 1, "exact_title"), match("pm-b", 0.8, "exact_title")]],
    ]);
    assert.deepEqual(collapseDuplicatePairs(items, matches, itemsById).map((pair) => pair.id), ["pm-a|pm-b"]);
  });

  test("buildDuplicateSweep applies documented defaults", () => {
    const items: PmItem[] = [dupItem("pm-a"), dupItem("pm-b")];
    const summary = buildDuplicateSweep(items, new Map([
      ["pm-a", [match("pm-b", 0.8, "exact_title")]],
    ]));
    assert.equal(summary.threshold, 0.6);
    assert.equal(summary.count, 1);
    assert.equal(summary.truncated, false);
    assert.match(summary.generatedAt, /^\d{4}-\d{2}-\d{2}T/);
  });

  test("buildDuplicateSweep uses a caller-supplied candidate list without re-filtering", () => {
    const items: PmItem[] = [
      dupItem("pm-a", { title: "A", status: "open", createdAt: "2026-07-01T00:00:00Z" }),
      dupItem("pm-b", { title: "A", status: "closed", createdAt: "2026-07-02T00:00:00Z" }),
    ];
    const matches = new Map<string, SimilarItemMatch[]>([["pm-a", [match("pm-b", 0.9, "exact_title")]]]);
    // `statuses` would exclude pm-b, but an explicit candidate list is authoritative:
    // one source of truth for what was scanned.
    const summary = buildDuplicateSweep(items, matches, {
      threshold: 0.6,
      statuses: ["open"],
      candidates: items,
    });
    assert.equal(summary.scanned, 2);
    assert.equal(summary.count, 1);
  });

  test("command run rejects an invalid --format", async () => {
    const { commands } = await activateBrief();
    const run = (options: Record<string, unknown>) =>
      runRegisteredCommandForTest(commands, { command: "brief duplicates", options, pmRoot: "/nonexistent-tracker" });
    await assert.rejects(() => run({ format: "yaml" }), /--format must be text, json, or markdown/);
  });
});

// ---------------------------------------------------------------------------
// brief governance — sdk/governance scanner integration
// ---------------------------------------------------------------------------

/** Helper: build a synthetic GovernanceSummary with sane defaults for render tests. */
function govSummary(overrides: Partial<GovernanceSummary> = {}): GovernanceSummary {
  return {
    duplicateClusters: [],
    duplicateClustersTotal: 0,
    staleInProgress: [],
    staleInProgressTotal: 0,
    storageFindings: [],
    storageFindingsTotal: 0,
    secretFindings: [],
    secretFindingsTotal: 0,
    threshold: 0.6,
    staleThresholdHours: 72,
    generatedAt: "2026-07-26T12:00:00.000Z",
    ...overrides,
  };
}

describe("brief governance", () => {
  test("governanceIsEmpty returns true for undefined and an all-empty summary", () => {
    assert.equal(governanceIsEmpty(undefined), true);
    assert.equal(governanceIsEmpty(govSummary()), true);
    assert.equal(
      governanceIsEmpty(govSummary({ duplicateClusters: [{ clusterId: "pm-a", items: [], maxScore: 1, reason: "exact_title", remediation: "pm update pm-b --dep id=pm-a,kind=related" }] })),
      false,
    );
  });

  test("buildBrief includes the governance section when provided and non-empty", () => {
    const items: PmItem[] = [
      { id: "pm-a", title: "Task A", type: "Task", status: "open", created_at: "2026-07-20T00:00:00Z", updated_at: "2026-07-20T00:00:00Z" },
    ];
    const governance = govSummary({
      staleInProgress: [{ id: "pm-a", lastActivityAt: "2026-07-20T00:00:00Z", ageHours: 200, remediation: "pm update pm-a --status open" }],
      staleInProgressTotal: 1,
    });
    const brief = buildBrief(items, { governance, generatedAt: "2026-07-26T12:00:00Z", pmRoot: ".agents/pm", pmVersion: "test" });
    assert.ok(brief.governance, "governance section should be present");
    assert.equal(brief.governance!.staleInProgress.length, 1);
    assert.equal(brief.governance!.staleInProgress[0].id, "pm-a");
  });

  test("buildBrief omits the governance section when all findings are empty", () => {
    const items: PmItem[] = [
      { id: "pm-a", title: "Task A", type: "Task", status: "open", created_at: "2026-07-20T00:00:00Z", updated_at: "2026-07-20T00:00:00Z" },
    ];
    const brief = buildBrief(items, { governance: govSummary(), generatedAt: "2026-07-26T12:00:00Z", pmRoot: ".agents/pm", pmVersion: "test" });
    assert.equal(brief.governance, undefined, "empty governance should not appear in the brief");
  });

  test("renderMarkdownBrief includes a Governance section with actionable commands", () => {
    const items: PmItem[] = [
      { id: "pm-a", title: "Fix flaky auth test", type: "Task", status: "open", created_at: "2026-07-20T00:00:00Z", updated_at: "2026-07-20T00:00:00Z" },
    ];
    const governance = govSummary({
      duplicateClusters: [{
        clusterId: "pm-a",
        items: [
          { id: "pm-a", title: "Fix flaky auth test", status: "open", type: "Task" },
          { id: "pm-b", title: "Fix flaky auth test", status: "open", type: "Task" },
        ],
        maxScore: 1.0,
        reason: "exact_title",
        remediation: "pm update pm-b --dep id=pm-a,kind=related",
      }],
      duplicateClustersTotal: 1,
    });
    const brief = buildBrief(items, { governance, generatedAt: "2026-07-26T12:00:00Z", pmRoot: ".agents/pm", pmVersion: "test" });
    const md = renderMarkdownBrief(brief);
    assert.match(md, /## Governance/);
    assert.match(md, /Duplicate clusters/);
    assert.match(md, /pm-a.*Fix flaky auth test/);
    assert.match(md, /pm update pm-b --dep id=pm-a,kind=related/);
  });

  test("renderAgentPrompt includes governance findings as compact actionable lines", () => {
    const items: PmItem[] = [
      { id: "pm-a", title: "Task A", type: "Task", status: "open", created_at: "2026-07-20T00:00:00Z", updated_at: "2026-07-20T00:00:00Z" },
    ];
    const governance = govSummary({
      secretFindings: [{ itemId: "pm-a", field: "description", rule: "github_token", remediation: "pm update pm-a --description \"<redacted>\"" }],
      secretFindingsTotal: 1,
    });
    const brief = buildBrief(items, { governance, generatedAt: "2026-07-26T12:00:00Z", pmRoot: ".agents/pm", pmVersion: "test" });
    const prompt = renderAgentPrompt(brief);
    assert.match(prompt, /Governance findings/);
    assert.match(prompt, /secret in pm-a field `description`.*github_token/);
    // The secret VALUE must never appear in the output
    assert.doesNotMatch(prompt, /ghp_[A-Za-z0-9]/);
  });

  test("stale governance findings retain rollups and remediation in brief renderers", () => {
    const governance = govSummary({
      staleInProgress: [{
        id: "pm-stale",
        lastActivityAt: "2026-07-20T00:00:00Z",
        ageHours: 200,
        remediation: "pm update pm-stale --status open",
      }],
      staleInProgressTotal: 3,
    });
    const brief = buildBrief([
      { id: "pm-stale", title: "Reassess stale work", type: "Task", status: "in_progress" },
    ], { governance, generatedAt: "2026-07-26T12:00:00Z", pmRoot: ".agents/pm", pmVersion: "test" });
    const markdown = renderMarkdownBrief(brief);
    assert.match(markdown, /Stale in-progress \(72h threshold\) \(\+2 more\)/);
    assert.match(markdown, /pm update pm-stale --status open/);
    const prompt = renderAgentPrompt(brief);
    assert.match(prompt, /stale in-progress pm-stale: 200h since last activity/);
    assert.match(prompt, /pm update pm-stale --status open/);
  });

  test("renderSlackBrief includes governance section", () => {
    const items: PmItem[] = [
      { id: "pm-a", title: "Task A", type: "Task", status: "open", created_at: "2026-07-20T00:00:00Z", updated_at: "2026-07-20T00:00:00Z" },
    ];
    const governance = govSummary({
      duplicateClusters: [{
        clusterId: "pm-a",
        items: [{ id: "pm-a", title: "Task A", status: "open", type: "Task" }, { id: "pm-b", title: "Task A", status: "open", type: "Task" }],
        maxScore: 1,
        reason: "exact_title",
        remediation: "pm update pm-b --dep id=pm-a,kind=related",
      }],
      duplicateClustersTotal: 1,
      staleInProgress: [{ id: "pm-a", lastActivityAt: "2026-07-20T00:00:00Z", ageHours: 100, remediation: "pm update pm-a --status open" }],
      staleInProgressTotal: 1,
      storageFindings: [{
        kind: "unparseable_config",
        path: ".agents/pm/settings.json",
        detail: "invalid settings",
        remediation: "pm config project set <key> <value>",
      }],
      storageFindingsTotal: 1,
    });
    const brief = buildBrief(items, { governance, generatedAt: "2026-07-26T12:00:00Z", pmRoot: ".agents/pm", pmVersion: "test" });
    const slack = renderSlackBrief(brief);
    assert.match(slack, /\*Governance\*/);
    assert.match(slack, /• \*pm-a\* — score 1/);
    assert.doesNotMatch(slack, /\*\*pm-a\*\*/);
    assert.match(slack, /Stale in-progress/);
    assert.match(slack, /pm-a.*100h/);
    assert.match(slack, /_Storage integrity_\n/);
    assert.doesNotMatch(slack, /Storage integrity \(\+/);
    const markdown = renderMarkdownBrief(brief);
    assert.match(markdown, /### Stale in-progress \(72h threshold\)\n/);
    assert.doesNotMatch(markdown, /Stale in-progress.*\(\+/);
  });

  test("governance renderers disclose capped sparse findings without fabricating ids or remediation", () => {
    const governance = govSummary({
      duplicateClusters: [{
        clusterId: "pm-duplicate",
        items: [{ id: "pm-a", title: "Duplicate\nitem", status: "open", type: "Task" }],
        maxScore: 0.9,
        reason: "title_token_jaccard",
        remediation: "",
      }],
      duplicateClustersTotal: 3,
      staleInProgress: [{
        id: "pm-stale",
        lastActivityAt: "2026-07-20T00:00:00Z",
        ageHours: 200,
        remediation: "",
      }],
      staleInProgressTotal: 2,
      storageFindings: [{
        kind: "unparseable_config",
        path: ".agents/pm/settings.json",
        detail: "invalid settings",
        remediation: "",
      }],
      storageFindingsTotal: 2,
      secretFindings: [{ itemId: "pm-secret", field: "description", rule: "github_token", remediation: "" }],
      secretFindingsTotal: 2,
    });
    const brief = buildBrief([
      { id: "pm-a", title: "Duplicate item", type: "Task", status: "open" },
    ], { governance, generatedAt: "2026-07-26T12:00:00Z", pmRoot: ".agents/pm", pmVersion: "test" });

    const markdown = renderMarkdownBrief(brief);
    assert.match(markdown, /pm-a: Duplicate item/);
    assert.doesNotMatch(markdown, /Duplicate\nitem/);
    assert.match(markdown, /Duplicate clusters.*\(\+2 more\)/);
    assert.match(markdown, /Stale in-progress.*\(\+1 more\)/);
    assert.match(markdown, /Storage integrity \(\+1 more\)/);
    assert.match(markdown, /Secrets in item text \(\+1 more\)/);
    assert.match(markdown, /unparseable_config: invalid settings/);
    assert.doesNotMatch(markdown, /unparseable_config `undefined`/);
    assert.doesNotMatch(markdown, /  - → ``/);

    const slack = renderSlackBrief(brief);
    assert.match(slack, /Duplicate clusters.*\(\+2 more\)/);
    assert.match(slack, /Stale in-progress.*\(\+1 more\)/);
    assert.match(slack, /Storage integrity \(\+1 more\)/);
    assert.match(slack, /Secrets in item text \(\+1 more\)/);
    assert.match(slack, /• unparseable_config: invalid settings/);
    assert.doesNotMatch(slack, /unparseable_config `undefined`/);
    assert.doesNotMatch(slack, /  • → ``/);

    const prompt = renderAgentPrompt(brief);
    assert.match(prompt, /pm-a:Duplicate item/);
    assert.doesNotMatch(prompt, /Duplicate\nitem/);
    assert.match(prompt, /storage unparseable_config: invalid settings/);
    assert.match(prompt, /\+2 more duplicate cluster\(s\) not shown/);
    assert.match(prompt, /\+1 more stale in-progress item\(s\) not shown/);
    assert.match(prompt, /\+1 more storage finding\(s\) not shown/);
    assert.match(prompt, /\+1 more secret finding\(s\) not shown/);
    assert.doesNotMatch(prompt, /storage unparseable_config undefined/);
    assert.doesNotMatch(prompt, /^  - $/m);
  });

  test("renderTextGovernance renders a standalone summary with +N more rollup", () => {
    const summary = govSummary({
      duplicateClusters: [{
        clusterId: "pm-a",
        items: [{ id: "pm-a", title: "A", status: "open", type: "Task" }, { id: "pm-b", title: "A", status: "open", type: "Task" }],
        maxScore: 1.0,
        reason: "exact_title",
        remediation: "pm update pm-b --dep id=pm-a,kind=related",
      }],
      duplicateClustersTotal: 5,
    });
    const text = renderTextGovernance(summary);
    assert.match(text, /Duplicate clusters/);
    assert.match(text, /\(\+4 more\)/);
    assert.match(text, /pm update pm-b --dep id=pm-a,kind=related/);
  });

  test("renderTextGovernance preserves complete findings without false rollups", () => {
    const summary = govSummary({
      staleInProgress: [{ id: "pm-stale", lastActivityAt: "2026-07-20T00:00:00Z", ageHours: 200, remediation: "pm update pm-stale --status open" }],
      staleInProgressTotal: 1,
      storageFindings: [{ kind: "history_conflict_marker", id: "pm-storage", path: "history/pm-storage.jsonl", detail: "conflict", remediation: "pm history-repair pm-storage" }],
      storageFindingsTotal: 1,
      secretFindings: [{ itemId: "pm-secret", field: "description", rule: "github_token", remediation: "pm update pm-secret --description redacted" }],
      secretFindingsTotal: 1,
    });
    const text = renderTextGovernance(summary);
    assert.match(text, /Stale in-progress \(72h threshold\):/);
    assert.match(text, /pm update pm-stale --status open/);
    assert.match(text, /history_conflict_marker pm-storage: conflict/);
    assert.match(text, /pm history-repair pm-storage/);
    assert.match(text, /Secrets in item text:/);
    assert.match(text, /pm update pm-secret --description redacted/);
    assert.doesNotMatch(text, /\(\+\d+ more\)/);
  });

  test("renderTextGovernance renders no-findings case cleanly", () => {
    const text = renderTextGovernance(govSummary());
    assert.match(text, /No governance findings/);
  });

  test("renderMarkdownGovernance renders a markdown header and findings", () => {
    const summary = govSummary({
      storageFindings: [{
        kind: "history_conflict_marker",
        id: "pm-x",
        path: "history/pm-x.jsonl",
        detail: "unresolved merge-conflict markers at line 3",
        remediation: "pm history-repair pm-x",
      }],
      storageFindingsTotal: 1,
    });
    const md = renderMarkdownGovernance(summary);
    assert.match(md, /# pm brief governance/);
    assert.match(md, /Storage integrity/);
    assert.match(md, /pm history-repair pm-x/);
  });

  test("renderMarkdownGovernance renders the explicit no-findings message", () => {
    const md = renderMarkdownGovernance(govSummary());
    assert.match(md, /# pm brief governance/);
    assert.match(md, /_No governance findings\._/);
  });

  test("secret findings NEVER include scanned secret values in any render format", async () => {
    const awsKey = "AKIAIOSFODNN7EXAMPLE";
    const githubToken = "ghp_ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghij";
    const items: PmItem[] = [
      { id: "pm-a", title: "A", description: `credential ${awsKey}`, type: "Task", status: "open", created_at: "2026-07-20T00:00:00Z", updated_at: "2026-07-20T00:00:00Z" },
      { id: "pm-b", title: "B", body: `credential ${githubToken}`, type: "Task", status: "open", created_at: "2026-07-20T00:00:00Z", updated_at: "2026-07-20T00:00:00Z" },
      { id: "pm-c", title: "C", nested: { token: awsKey }, type: "Task", status: "open", created_at: "2026-07-20T00:00:00Z", updated_at: "2026-07-20T00:00:00Z" },
    ];
    const governance = await collectGovernanceSignals(items, {
      pmRoot: join(dirname(fileURLToPath(import.meta.url)), "..", ".agents", "pm"),
      generatedAt: "2026-07-26T12:00:00Z",
    });
    const nestedFinding = governance.secretFindings.find((finding) => finding.itemId === "pm-c");
    assert.ok(nestedFinding, "custom nested field should be detected");
    assert.match(nestedFinding.remediation, /^pm get pm-c /);
    assert.doesNotMatch(nestedFinding.remediation, /--nested/);
    const directFinding = governance.secretFindings.find((finding) => finding.itemId === "pm-a");
    assert.ok(directFinding, "top-level description should be detected");
    assert.match(directFinding.remediation, /^pm update pm-a --description /);
    const brief = buildBrief(items, { governance, generatedAt: "2026-07-26T12:00:00Z", pmRoot: ".agents/pm", pmVersion: "test" });
    const md = renderMarkdownBrief(brief);
    const slack = renderSlackBrief(brief);
    const prompt = renderAgentPrompt(brief);
    const govText = renderTextGovernance(governance);
    const govMd = renderMarkdownGovernance(governance);
    for (const output of [md, slack, prompt, govText, govMd]) {
      // The detector RULE name is fine to print, but the matched secret value must never appear.
      assert.doesNotMatch(output, new RegExp(awsKey));
      assert.doesNotMatch(output, new RegExp(githubToken));
      // The rule names and fields SHOULD appear
      assert.match(output, /aws_access_key|github_token/);
    }
  });

  test("compactToBudget trims governance sections when over budget", () => {
    const items: PmItem[] = [
      { id: "pm-a", title: "Task A", type: "Task", status: "open", created_at: "2026-07-20T00:00:00Z", updated_at: "2026-07-20T00:00:00Z" },
    ];
    // Build a governance summary with many findings so compaction kicks in
    const clusters: GovernanceDuplicateCluster[] = Array.from({ length: 5 }, (_, i) => ({
      clusterId: `pm-cluster-${i}`,
      items: [{ id: `pm-${i}a`, title: `Dup ${i}`, status: "open", type: "Task" }, { id: `pm-${i}b`, title: `Dup ${i}`, status: "open", type: "Task" }],
      maxScore: 0.9,
      reason: "exact_title" as const,
      remediation: `pm update pm-${i}b --dep id=pm-${i}a,kind=related`,
    }));
    const governance = govSummary({
      duplicateClusters: clusters,
      duplicateClustersTotal: 5,
    });
    // Use a very small token budget to force compaction
    const brief = buildBrief(items, { governance, tokenBudget: 500, generatedAt: "2026-07-26T12:00:00Z", pmRoot: ".agents/pm", pmVersion: "test" });
    assert.equal(brief.budget.truncated, true);
    assert.ok(brief.governance, "governance should remain visible under budget pressure");
    assert.ok(brief.governance.duplicateClusters.length < clusters.length);
    assert.equal(brief.omissions?.sections.duplicateClusters, 5 - brief.governance.duplicateClusters.length);
    assert.ok(brief.budget.estimatedTokens <= 500);
    assert.equal(brief.governance.duplicateClustersTotal, 5);
  });

  test("malformed scanner input does not suppress independent secret findings", async () => {
    const summary = await collectGovernanceSignals([
      {
        id: "pm-safe",
        title: "Inspect credential",
        description: "AKIAIOSFODNN7EXAMPLE",
        type: "Task",
        status: "open",
      },
    ], { pmRoot: "\0invalid-pm-root", generatedAt: "2026-07-26T12:00:00Z" });
    assert.equal(summary.duplicateClustersTotal, 0);
    assert.equal(summary.staleInProgressTotal, 0);
    assert.equal(summary.storageFindingsTotal, 1);
    assert.equal(summary.storageFindings[0]?.kind, "unparseable_config");
    assert.equal(summary.secretFindingsTotal, 1);
  });

  test("a secret-scanner traversal failure degrades only the advisory secret section", async () => {
    const hostile = new Proxy<PmItem>({ id: "pm-hostile", title: "Hostile custom data", type: "Task", status: "open" }, {
      ownKeys() {
        throw new Error("custom field traversal failed");
      },
    });
    const summary = await collectGovernanceSignals([hostile], {
      pmRoot: "\0invalid-pm-root",
      generatedAt: "2026-07-26T12:00:00Z",
    });
    assert.equal(summary.secretFindingsTotal, 0);
    assert.equal(summary.storageFindingsTotal, 1, "independent storage failure remains visible");
  });

  test("storage-integrity findings cover every corruption class from a raw directory scan", async () => {
    // Exercises the real scanStorageIntegrity -> toGovernanceStorageFindings
    // mapping directly against corrupt directory trees, so every finding
    // class stays covered even though `brief governance` itself now refuses
    // (via the canonical complete-list contract) on exactly such workspaces.
    // The document bodies must be fully valid pm items so only the intended
    // corruption registers: the scanner classifies a document it cannot parse
    // as unreadable, which would otherwise drown out the other finding kinds.
    const itemDoc = (id: string): string => [
      `id: ${id}`,
      "title: t",
      'description: ""',
      "type: Issue",
      "status: open",
      "priority: 2",
      "tags: []",
      'created_at: "2026-07-20T00:00:00.000Z"',
      'updated_at: "2026-07-20T00:00:00.000Z"',
      "author: pi-agent",
      'body: ""',
      "",
    ].join("\n");
    const makeRoot = (): string => {
      const root = mkdtempSync(join(tmpdir(), "pm-brief-storage-scan-"));
      for (const folder of ["issues", "tasks", "features", "history", "schema"]) {
        mkdirSync(join(root, folder), { recursive: true });
      }
      return root;
    };

    // Workspace one: unreadable item, conflicted/unparseable history, a
    // resurrected item (live document whose newest history op is a delete) and
    // an unparseable config file. Five findings, five distinct kinds.
    const corrupt = makeRoot();
    try {
      writeFileSync(join(corrupt, "issues", "pm-broken.toon"), "not valid toon: [");
      writeFileSync(join(corrupt, "issues", "pm-dead.toon"), itemDoc("pm-dead"));
      writeFileSync(join(corrupt, "history", "pm-conflict.jsonl"), "<<<<<<< HEAD\n{}\n=======\n{}\n>>>>>>> agent\n");
      writeFileSync(join(corrupt, "history", "pm-bad.jsonl"), "{not-json}\n");
      writeFileSync(
        join(corrupt, "history", "pm-dead.jsonl"),
        `${JSON.stringify({ ts: "2026-07-26T12:00:00.000Z", author: "agent-a", op: "delete" })}\n`,
      );
      writeFileSync(join(corrupt, "schema", "broken.json"), "{not-json}\n");
      const summary = await collectGovernanceSignals(
        [{ id: "pm-dead", title: "Resurrected", type: "Issue", status: "open" }],
        { pmRoot: corrupt, generatedAt: "2026-07-26T12:00:00Z" },
      );
      assert.deepEqual(new Set(summary.storageFindings.map((finding) => finding.kind)), new Set([
        "unreadable_item_file",
        "history_conflict_marker",
        "history_unparseable",
        "resurrected_item",
        "unparseable_config",
      ]));
      assert.equal(summary.storageFindingsTotal, 5);
    } finally {
      rmSync(corrupt, { recursive: true, force: true });
    }

    // Workspace two: the same id claimed by documents in two type folders is
    // the add/add collision the duplicate_item_id kind reports (the colliding
    // documents themselves additionally classify as unreadable).
    const collided = makeRoot();
    try {
      writeFileSync(join(collided, "issues", "pm-dup.toon"), itemDoc("pm-dup"));
      writeFileSync(join(collided, "features", "pm-dup.toon"), itemDoc("pm-dup"));
      const summary = await collectGovernanceSignals([], { pmRoot: collided, generatedAt: "2026-07-26T12:00:00Z" });
      assert.ok(
        summary.storageFindings.some((finding) => finding.kind === "duplicate_item_id"),
        `expected a duplicate_item_id finding, saw ${summary.storageFindings.map((f) => f.kind).join(", ")}`,
      );
    } finally {
      rmSync(collided, { recursive: true, force: true });
    }
  });

  test("brief governance command is registered with the expected flags", async () => {
    assert.ok((await registeredCommandPaths()).includes("brief governance"), "brief governance command should be registered");
    const flags = await registeredFlagLongs("brief governance");
    assert.ok(flags.includes("--threshold"), "--threshold flag should be registered");
    assert.ok(flags.includes("--stale-hours"), "--stale-hours flag should be registered");
    assert.ok(flags.includes("--format"), "--format flag should be registered");
  });

  test("brief command registers --no-governance and --governance-threshold flags", async () => {
    const flags = await registeredFlagLongs("brief");
    assert.ok(flags.includes("--no-governance"), "--no-governance flag should be registered");
    assert.ok(flags.includes("--governance-threshold"), "--governance-threshold flag should be registered");
    assert.ok(flags.includes("--stale-hours"), "--stale-hours flag should be registered");
  });
});

// ---------------------------------------------------------------------------
// brief governance end-to-end — real pm workspace with seeded findings
// ---------------------------------------------------------------------------

describe("brief governance end-to-end", () => {
  test("integration: real pm workspace with duplicates, stale in-progress, and a secret", async (t) => {
    const pmBin = process.env.PM_BIN ?? INSTALLED_PM_BIN;

    let pmAvailable = false;
    try {
      const r = spawnSync(pmBin, ["--version"], { stdio: "pipe", encoding: "utf-8" });
      pmAvailable = r.status === 0;
    } catch {
      pmAvailable = false;
    }
    if (!pmAvailable) {
      t.skip("pm not on PATH");
      return;
    }

    const tmpDir = await mkdtemp(join(tmpdir(), "pm-gov-e2e-"));
    try {
      const git = (args: string[]) => {
        const r = spawnSync("git", args, { cwd: tmpDir, stdio: "pipe", encoding: "utf-8", maxBuffer: 64 * 1024 * 1024 });
        if (r.status !== 0) throw new Error(`git ${args.join(" ")} failed: ${r.stderr}`);
        return r.stdout.trim();
      };
      const pm = (args: string[]) => {
        const r = spawnSync(pmBin, args, { cwd: tmpDir, stdio: "pipe", encoding: "utf-8", maxBuffer: 64 * 1024 * 1024 });
        if (r.status !== 0) throw new Error(`pm ${args.join(" ")} failed: ${r.stderr}`);
        return r.stdout.trim();
      };

      git(["init"]);
      git(["config", "user.email", "test@test.com"]);
      git(["config", "user.name", "Test"]);
      const pmPath = join(tmpDir, ".agents", "pm");
      pm(["init", "--pm-path", pmPath]);

      // Seed near-duplicate items (exact title match → duplicate cluster)
      pm(["--pm-path", pmPath, "create", "--title", "Fix flaky auth test", "--type", "Task", "--author", "agent-a", "--json"]);
      pm(["--pm-path", pmPath, "create", "--title", "Fix flaky auth test", "--type", "Task", "--author", "agent-b", "--json"]);
      pm(["--pm-path", pmPath, "create", "--title", "Fix flaky auth test", "--type", "Task", "--author", "agent-c", "--json"]);
      pm(["--pm-path", pmPath, "create", "--title", "Document release gate", "--type", "Task", "--author", "agent-a", "--json"]);
      pm(["--pm-path", pmPath, "create", "--title", "Document release gate", "--type", "Task", "--author", "agent-b", "--json"]);

      // Seed a stale in-progress item: create, set to in_progress, then backdate it.
      const staleJson = pm(["--pm-path", pmPath, "create", "--title", "Old in-progress work", "--type", "Task", "--author", "agent-a", "--json"]);
      const staleCreate = JSON.parse(staleJson) as { id?: string; item?: { id?: string } };
      const staleItemId = staleCreate.id ?? staleCreate.item?.id;
      assert.ok(staleItemId, "pm create must return the created item id");
      pm(["--pm-path", pmPath, "update", staleItemId, "--status", "in_progress", "--author", "agent-a"]);
      // Backdate the item's updated_at and history by editing the .toon and history files directly.
      const oldTimestamp = "2026-06-01T00:00:00.000Z";
      const settings = await readSettings(pmPath);
      const registry = resolveItemTypeRegistry(settings);
      const folder = registry.type_to_folder["Task"] ?? "tasks";
      const toonPath = join(pmPath, folder, `${staleItemId}.toon`);
      const toonContent = await readFile(toonPath, "utf-8");
      const backdated = toonContent.replace(/updated_at:\s*"[^"]*"/, `updated_at: "${oldTimestamp}"`);
      await writeFile(toonPath, backdated, "utf-8");
      // Backdate history entries too
      const historyPath = join(pmPath, "history", `${staleItemId}.jsonl`);
      try {
        const historyContent = await readFile(historyPath, "utf-8");
        const backdatedHistory = historyContent.replace(/"ts":\s*"[^"]*"/g, `"ts": "${oldTimestamp}"`);
        await writeFile(historyPath, backdatedHistory, "utf-8");
      } catch {
        // history file might not exist yet — that's OK
      }

      // Seed an item with a credential-shaped string in its description (fake but realistic)
      const secretJson = pm(["--pm-path", pmPath, "create", "--title", "Deploy with credentials", "--type", "Task", "--author", "agent-a", "--json"]);
      const secretCreate = JSON.parse(secretJson) as { id?: string; item?: { id?: string } };
      const secretItemId = secretCreate.id ?? secretCreate.item?.id;
      assert.ok(secretItemId, "pm create must return the created item id");
      pm(["--pm-path", pmPath, "update", secretItemId, "--description", "Use AWS key AKIAIOSFODNN7EXAMPLE for deployment", "--author", "agent-a"]);

      // Seed every storage-integrity class against a real tracker. Since the
      // complete-list refusal landed, a workspace holding unreadable
      // items makes `brief governance` REFUSE instead of rendering a report
      // built from the readable subset, so the corruption is seeded only after
      // the clean-baseline governance run below and asserted as a typed
      // refusal (the individual finding classes stay covered by the
      // collectGovernanceSignals unit tests against synthetic workspaces).
      const featureFolder = registry.type_to_folder["Feature"] ?? "features";
      const seedCorruption = async (): Promise<void> => {
        await mkdir(join(pmPath, featureFolder), { recursive: true });
        await writeFile(join(pmPath, featureFolder, `${staleItemId}.toon`), backdated, "utf-8");
        await writeFile(join(pmPath, folder, "pm-broken.toon"), "not valid toon: [", "utf-8");
        await writeFile(join(pmPath, "history", "pm-conflict.jsonl"), "<<<<<<< HEAD\n{}\n=======\n{}\n>>>>>>> agent\n", "utf-8");
        await writeFile(join(pmPath, "history", "pm-unparseable.jsonl"), "{not-json}\n", "utf-8");
        const secretHistoryPath = join(pmPath, "history", `${secretItemId}.jsonl`);
        const secretHistory = await readFile(secretHistoryPath, "utf-8");
        await writeFile(secretHistoryPath, `${secretHistory.trimEnd()}\n${JSON.stringify({ ts: "2026-07-26T12:00:00.000Z", author: "agent-a", op: "delete" })}\n`, "utf-8");
        await mkdir(join(pmPath, "schema"), { recursive: true });
        await writeFile(join(pmPath, "schema", "broken.json"), "{not-json}\n", "utf-8");
        git(["add", "-A"]);
        git(["commit", "-m", "corrupt the governance test workspace"]);
      };

      // Commit the seeded workspace
      git(["add", "-A"]);
      git(["commit", "-m", "seed governance test workspace"]);

      // Now run the REAL brief governance command through the registered command
      const { commands } = await activateBrief();
      const runGov = async (options: Record<string, unknown>): Promise<{ pmBriefRendered?: boolean; output?: string }> =>
        (await runRegisteredCommandForTest(commands, {
          command: "brief governance",
          options,
          pmRoot: pmPath,
        })).result as { pmBriefRendered?: boolean; output?: string };

      const jsonOutput = (await runGov({ format: "json", threshold: 0.5, "stale-hours": 1 })).output ?? "";
      const textOutput = (await runGov({ threshold: 0.5, "stale-hours": 1 })).output ?? "";

      // Parse the JSON output
      const summary = JSON.parse(jsonOutput) as GovernanceSummary;

      // 1. Duplicate clusters: the two "Fix flaky auth test" items should form a cluster
      assert.ok(summary.duplicateClustersTotal >= 1, `expected at least 1 duplicate cluster, got ${summary.duplicateClustersTotal}`);
      const dupCluster = summary.duplicateClusters.find((c) => c.items.some((i) => i.title === "Fix flaky auth test"));
      assert.ok(dupCluster, "duplicate cluster for 'Fix flaky auth test' should be present");
      assert.equal(dupCluster.items.length, 3);
      assert.equal(dupCluster.remediation.match(/pm update/g)?.length, 2, "every non-canonical duplicate should receive a remediation command");

      // 2. Stale in-progress: the backdated item should be stale with a 1h threshold
      assert.ok(summary.staleInProgressTotal >= 1, `expected at least 1 stale in-progress item, got ${summary.staleInProgressTotal}`);
      const staleFinding = summary.staleInProgress.find((s) => s.id === staleItemId);
      assert.ok(staleFinding, `stale item ${staleItemId} should be present`);
      assert.ok(staleFinding.ageHours > 1, "age should exceed the 1h threshold");

      // 3. Secrets: the AWS key in the description should be detected
      assert.ok(summary.secretFindingsTotal >= 1, `expected at least 1 secret finding, got ${summary.secretFindingsTotal}`);
      const secretFinding = summary.secretFindings.find((s) => s.itemId === secretItemId);
      assert.ok(secretFinding, `secret finding for ${secretItemId} should be present`);
      assert.equal(secretFinding.rule, "aws_access_key");
      // The secret VALUE must NEVER appear in the JSON output
      assert.doesNotMatch(jsonOutput, /AKIAIOSFODNN7EXAMPLE/);

      // 4. The clean baseline carries no storage findings; every storage-integrity
      // class is covered by the collectGovernanceSignals unit tests against
      // synthetic workspaces, so the e2e pins the wiring rather than each class.
      assert.equal(summary.storageFindingsTotal, 0, "a readable workspace must produce no storage findings");

      // 5. Text output: also verify no secret value leaks, and findings are present
      assert.match(textOutput, /Duplicate clusters/);
      assert.match(textOutput, /Stale in-progress/);
      assert.doesNotMatch(textOutput, /AKIAIOSFODNN7EXAMPLE/);
      // The detector rule SHOULD appear
      assert.match(textOutput, /aws_access_key/);

      // 6. Once the workspace holds unreadable items, the strict canonical list
      // read must refuse instead of rendering a report from the readable subset.
      await seedCorruption();
      await assert.rejects(
        runGov({ format: "json", threshold: 0.5, "stale-hours": 1 }),
        (error: unknown) => error instanceof Error
          && error.name === "CommandError"
          && /"code": "list_source_incomplete"/.test(error.message),
        "a partially unreadable workspace must fail at the strict canonical read boundary",
      );
    } finally {
      await rm(tmpDir, { recursive: true, force: true });
    }
  });
});

describe("brief portable workspace exports", () => {
  test("integration: brief, prompt, and since use checkout-relative labels from a subdirectory", async (t) => {
    const repo = await realpath(await mkdtemp(join(tmpdir(), "pm-brief-portable-")));
    const previousCwd = process.cwd();
    const tracker = "project/tracker";
    const pmRoot = join(repo, tracker);
    try {
      const git = spawnSync("git", ["init", "-q"], { cwd: repo, encoding: "utf-8" });
      assert.equal(git.status, 0, git.stderr);
      for (const args of [
        ["init"],
        ["create", "Task", "--id", "pm-portable", "--title", "Portable tracker task", "--author", "fixture"],
      ]) {
        const result = spawnSync(process.execPath, [INSTALLED_PM_ENTRY, "--pm-path", pmRoot, ...args], { cwd: repo, encoding: "utf-8" });
        assert.equal(result.status, 0, result.stderr);
      }
      const { commands } = await activateBrief();
      process.chdir(join(repo, "project"));
      const run = async (command: string, options: Record<string, unknown>, args: string[] = []): Promise<string> => {
        const outcome = await runRegisteredCommandForTest(commands, { command, options, args, pmRoot });
        const { output } = outcome.result as { output: string };
        assert.equal(typeof output, "string");
        assert.ok(!output.includes(repo), "rendered output omits the checkout prefix");
        assert.ok(!output.includes(JSON.stringify(repo).slice(1, -1)), "JSON omits the checkout prefix");
        return output;
      };
      await t.test("brief", async () => {
        const json = JSON.parse(await run("brief", { format: "json", "no-governance": true, "include-history": true })) as AgentBrief;
        assert.equal(json.workspace.root, tracker);
        assert.ok(json.recentActivity?.some((event) => event.itemId === "pm-portable"), "history is still read from the actual tracker");
      });
      await t.test("brief prompt", async () => {
        const prompt = await run("brief prompt", { "no-governance": true, "include-history": true });
        assert.match(prompt, /workspace=project\/tracker pm=/);
        assert.match(prompt, /Recent activity:[\s\S]*pm-portable/);
      });
      await t.test("brief since", async () => {
        const json = JSON.parse(await run("brief since", { format: "json" }, ["7d"])) as DeltaSummary;
        assert.equal(json.workspace, tracker);
        assert.equal(json.items[0]?.id, "pm-portable");
        const markdown = await run("brief since", { format: "markdown" }, ["7d"]);
        assert.match(markdown, /project\/tracker · pm /);
      });
    } finally {
      process.chdir(previousCwd);
      await rm(repo, { recursive: true, force: true });
    }
  });

  test("integration: non-Git tracker stays readable with and without a shared directory", async () => {
    const dir = await realpath(await mkdtemp(join(tmpdir(), "pm-brief-plain-")));
    const previousCwd = process.cwd();
    const pmRoot = join(dir, "project", "tracker");
    try {
      await mkdir(join(dir, "other"));
      const initialized = spawnSync(process.execPath, [INSTALLED_PM_ENTRY, "init", "--pm-path", pmRoot], { cwd: dir, encoding: "utf-8" });
      assert.equal(initialized.status, 0, initialized.stderr);
      const { commands } = await activateBrief();
      for (const [cwd, expected] of [[dir, "project/tracker"], [join(dir, "other"), "tracker"]]) {
        process.chdir(cwd);
        const result = (await runRegisteredCommandForTest(commands, {
          command: "brief since", args: ["7d"], options: { format: "json" }, pmRoot,
        })).result as { output: string };
        assert.equal((JSON.parse(result.output) as DeltaSummary).workspace, expected);
      }
    } finally {
      process.chdir(previousCwd);
      await rm(dir, { recursive: true, force: true });
    }
  });
});

// ---------------------------------------------------------------------------
// `--by` filter vs pm's host-owned global `--author`
// ---------------------------------------------------------------------------

describe("brief since author filtering", () => {
  test("integration: --by filters the delta, global --author does not", async (t) => {
    const pmBin = process.env.PM_BIN ?? INSTALLED_PM_BIN;

    let pmAvailable = false;
    try {
      const r = spawnSync(pmBin, ["--version"], { stdio: "pipe", encoding: "utf-8" });
      pmAvailable = r.status === 0;
    } catch {
      pmAvailable = false;
    }
    if (!pmAvailable) {
      t.skip("pm not on PATH");
      return;
    }

    const tmpDir = await mkdtemp(join(tmpdir(), "pm-brief-by-test-"));
    const previousCwd = process.cwd();
    try {
      const pm = (args: string[]) => {
        const r = spawnSync(pmBin, args, { cwd: tmpDir, stdio: "pipe", encoding: "utf-8", maxBuffer: 64 * 1024 * 1024 });
        if (r.status !== 0) throw new Error(`pm ${args.join(" ")} failed: ${r.stderr}`);
        return r.stdout.trim();
      };
      const pmPath = join(tmpDir, ".agents", "pm");
      pm(["init", "--pm-path", pmPath]);
      pm(["--pm-path", pmPath, "--author", "agent-alpha", "create", "Task", "--title", "Alpha work item", "--json"]);
      pm(["--pm-path", pmPath, "--author", "agent-beta", "create", "Task", "--title", "Beta work item", "--json"]);

      const { commands } = await activateBrief();
      const runSince = async (options: Record<string, unknown>, global: Record<string, unknown>): Promise<string> => {
        const outcome = await runRegisteredCommandForTest(commands, {
          command: "brief since",
          args: ["7d"],
          options: { format: "markdown", ...options },
          global,
          pmRoot: ".agents/pm",
        });
        return JSON.stringify(outcome.result);
      };

      process.chdir(tmpDir);

      // pm's global `--author` overrides the *mutation* author for the
      // invocation. It must never double as a read filter: agents routinely
      // pass `--author <agent-id>` on every call, and doing so must not
      // silently hide other agents' changes from the brief.
      const asAlpha = await runSince({}, { author: "agent-alpha" });
      assert.match(asAlpha, /Alpha work item/, "global --author must not filter out its own changes");
      assert.match(asAlpha, /Beta work item/, "global --author must NOT act as a filter on other authors");

      // `--by` is the extension's own filter and must narrow the delta.
      const onlyBeta = await runSince({ by: "agent-beta" }, {});
      assert.match(onlyBeta, /Beta work item/, "--by must retain the selected author's changes");
      assert.doesNotMatch(onlyBeta, /Alpha work item/, "--by must exclude other authors' changes");
    } finally {
      process.chdir(previousCwd);
      await rm(tmpDir, { recursive: true, force: true });
    }
  });
});

// ---------------------------------------------------------------------------
// brief merge-decisions — pending field-aware merge receipts surfaced in the brief
// ---------------------------------------------------------------------------

/** Helper: build a synthetic MergeDecisionEntry with sane defaults for unit tests. */
function mergeDecisionEntry(overrides: Partial<MergeDecisionEntry> = {}): MergeDecisionEntry {
  return {
    receiptId: "rec-1",
    itemId: "pm-a",
    itemPath: ".agents/pm/tasks/pm-a.toon",
    preferred: "ours",
    conflictResolution: "preferred_side",
    conflicts: [{ field: "description", discarded: "peer value" }],
    ...overrides,
  };
}

/** Helper: build a synthetic MergeDecisionsSummary with sane defaults for unit tests. */
function mergeSummary(overrides: Partial<MergeDecisionsSummary> = {}): MergeDecisionsSummary {
  return {
    pendingCount: 1,
    compromisedItemIds: ["pm-a"],
    receipts: [mergeDecisionEntry()],
    ...overrides,
  };
}

describe("brief merge-decisions (unit)", () => {
  test("mergeDecisionsIsEmpty returns true for undefined and empty receipts", () => {
    assert.equal(mergeDecisionsIsEmpty(undefined), true);
    assert.equal(mergeDecisionsIsEmpty(mergeSummary({ receipts: [] })), true);
    assert.equal(mergeDecisionsIsEmpty(mergeSummary({ pendingCount: 0, receipts: [] })), true);
    assert.equal(mergeDecisionsIsEmpty(mergeSummary()), false, "a summary with a receipt is not empty");
  });

  test("buildBrief includes the mergeDecisions section when provided and non-empty", () => {
    const items: PmItem[] = [
      { id: "pm-a", title: "Task A", type: "Task", status: "open", created_at: "2026-07-20T00:00:00Z", updated_at: "2026-07-20T00:00:00Z" },
    ];
    const brief = buildBrief(items, { mergeDecisions: mergeSummary(), generatedAt: "2026-07-27T12:00:00Z", pmRoot: ".agents/pm", pmVersion: "test" });
    assert.ok(brief.mergeDecisions, "mergeDecisions section should be present");
    assert.equal(brief.mergeDecisions!.pendingCount, 1);
    assert.equal(brief.mergeDecisions!.receipts[0]!.itemId, "pm-a");
  });

  test("buildBrief omits the mergeDecisions section when there are no receipts", () => {
    const items: PmItem[] = [
      { id: "pm-a", title: "Task A", type: "Task", status: "open", created_at: "2026-07-20T00:00:00Z", updated_at: "2026-07-20T00:00:00Z" },
    ];
    assert.equal(buildBrief(items, { mergeDecisions: undefined, generatedAt: "2026-07-27T12:00:00Z", pmRoot: ".agents/pm", pmVersion: "test" }).mergeDecisions, undefined);
    assert.equal(buildBrief(items, { mergeDecisions: mergeSummary({ receipts: [] }), generatedAt: "2026-07-27T12:00:00Z", pmRoot: ".agents/pm", pmVersion: "test" }).mergeDecisions, undefined, "empty receipts must be omitted");
  });

  test("buildBrief cross-references pending receipts as mergeCompromised markers on focus/next/decision items", () => {
    const items: PmItem[] = [
      { id: "pm-a", title: "Compromised task", type: "Task", status: "open", created_at: "2026-07-20T00:00:00Z", updated_at: "2026-07-20T00:00:00Z" },
      { id: "pm-b", title: "Clean task", type: "Task", status: "open", created_at: "2026-07-20T00:00:00Z", updated_at: "2026-07-20T00:00:00Z" },
    ];
    const brief = buildBrief(items, { mergeDecisions: mergeSummary(), generatedAt: "2026-07-27T12:00:00Z", pmRoot: ".agents/pm", pmVersion: "test" });
    const compromised = brief.next.find((i) => i.id === "pm-a");
    const clean = brief.next.find((i) => i.id === "pm-b");
    assert.ok(compromised, "pm-a should be in next work");
    assert.equal(compromised!.mergeCompromised, true, "the receipt's item must be marked compromised");
    assert.ok(clean, "pm-b should be in next work");
    assert.equal(clean!.mergeCompromised, undefined, "an item with no receipt must not be marked");

    const md = renderMarkdownBrief(brief);
    assert.match(md, /⚠ merge pm-a:/, "markdown focus/next line for the compromised item must carry the ⚠ merge marker");
    assert.doesNotMatch(md, /⚠ merge pm-b:/, "the clean item must not get the marker");

    const prompt = renderAgentPrompt(brief);
    assert.match(prompt, /- ⚠ pm-a \(kept ours\): discarded description=peer value/);

    const slack = renderSlackBrief(brief);
    assert.match(slack, /⚠ merge `pm-a`/);
    assert.match(slack, /\*⚠ Pending Merge Decisions\*/);
  });

  test("direction-independent merge policies name no requested side in any renderer", () => {
    // pm-cli GH-974: a receipt could report `preferred: ours` while retaining
    // the other branch's value, because under stable_value_order the driver
    // picks by a deterministic ordering rather than by branch. Upstream renamed
    // the field to requested_preference to say what it really is. The renderers
    // interpolated it directly, so they reported the REQUESTED side as the side
    // kept — reintroducing the same contradiction one layer up and telling an
    // agent its peer's edit lost when the opposite may have happened.
    //
    // The requested side is deliberately present here: keying the phrasing off
    // its absence rather than off the resolution contract is the bug.
    const items: PmItem[] = [
      { id: "pm-a", title: "Task A", type: "Task", status: "open", created_at: "2026-07-20T00:00:00Z", updated_at: "2026-07-20T00:00:00Z" },
    ];
    for (const [policy, phrase] of [["stable_value_order", "kept by stable value order"], ["latest_document_update", "kept by latest document update"]] as const) {
    const stable = mergeSummary({ receipts: [mergeDecisionEntry({ preferred: "ours", conflictResolution: policy })] });
    const brief = buildBrief(items, { mergeDecisions: stable, generatedAt: "2026-07-27T12:00:00Z", pmRoot: ".agents/pm", pmVersion: "test" });

    for (const [format, rendered] of [
      ["agent prompt", renderAgentPrompt(brief)],
      ["markdown", renderMarkdownBrief(brief)],
      ["slack", renderSlackBrief(brief)],
    ] as const) {
      assert.doesNotMatch(rendered, /kept ours|kept theirs|kept undefined/, `${format} must not report the requested side as the side kept`);
      assert.ok(rendered.includes(phrase), `${format} must say how the conflict was actually settled`);
    }

    }

    // The side-preferring contract still names its side, so the fallback did
    // not simply replace the reporting for every receipt.
    assert.match(renderAgentPrompt(buildBrief(items, { mergeDecisions: mergeSummary(), generatedAt: "2026-07-27T12:00:00Z", pmRoot: ".agents/pm", pmVersion: "test" })), /kept ours/);
  });

  test("a clean workspace renders no merge-decision noise in any format", () => {
    const items: PmItem[] = [
      { id: "pm-a", title: "Task A", type: "Task", status: "open", created_at: "2026-07-20T00:00:00Z", updated_at: "2026-07-20T00:00:00Z" },
    ];
    const brief = buildBrief(items, { mergeDecisions: undefined, generatedAt: "2026-07-27T12:00:00Z", pmRoot: ".agents/pm", pmVersion: "test" });
    for (const item of [...brief.next, ...brief.focus]) assert.equal(item.mergeCompromised, undefined);
    for (const output of [renderMarkdownBrief(brief), renderSlackBrief(brief), renderAgentPrompt(brief)]) {
      assert.doesNotMatch(output, /Pending Merge Decisions/);
      assert.doesNotMatch(output, /⚠ merge/);
      assert.doesNotMatch(output, /merge reconcile/);
    }
  });

  test("buildDivergence surfaces merge decisions and recommends `pm merge reconcile` even for a clean divergence", () => {
    const base = {
      base: "main", head: "feat/x", baseSha: "s1", headSha: "s2", ancestorSha: "s0",
      workspace: ".agents/pm", pmVersion: "test",
      fence: { attributesInstalled: true, driversConfigured: true, ok: true, missing: [] },
    };
    // A pending receipt can linger even when the diverged branches touched
    // disjoint items (clean verdict). The pre-existing both-sided reconcile
    // recommendation (`hasBothSided`) does NOT cover that case, so the merge-
    // decisions integration is what adds `pm merge reconcile` here — the whole
    // point of surfacing receipts in divergence.
    const cleanWithReceipts = buildDivergence([], { ...base, mergeDecisions: mergeSummary() });
    assert.equal(cleanWithReceipts.verdict, "clean");
    assert.ok(cleanWithReceipts.mergeDecisions, "divergence summary must carry the merge decisions");
    assert.ok(cleanWithReceipts.recommendedCommands.includes("pm merge reconcile"), "a pending receipt must recommend reconcile even on a clean divergence");

    const cleanNoReceipts = buildDivergence([], { ...base });
    assert.equal(cleanNoReceipts.verdict, "clean");
    assert.equal(cleanNoReceipts.mergeDecisions, undefined, "divergence with no receipts must not carry merge decisions");
    assert.ok(!cleanNoReceipts.recommendedCommands.includes("pm merge reconcile"), "a clean divergence with no receipts must not recommend reconcile");
  });

  test("buildDivergence renders the merge-decisions section only when receipts are present", () => {
    const base = {
      base: "main", head: "feat/x", baseSha: "s1", headSha: "s2", ancestorSha: "s0",
      workspace: ".agents/pm", pmVersion: "test",
      fence: { attributesInstalled: true, driversConfigured: true, ok: true, missing: [] },
    };
    // A real field-collision so the divergence is `review-required` and the
    // renderers do not short-circuit on the clean verdict, which would skip
    // the merge section before it could be asserted.
    const collisionItem = classifyItemDivergence({
      id: "pm-coll",
      ancestor: { events: [divEvent("create", "2026-07-19T00:00:00Z", [{ op: "add", path: "/metadata/status", value: "open" }], { afterHash: "a0" })], itemPresent: true },
      base: { events: [divEvent("create", "2026-07-19T00:00:00Z", [{ op: "add", path: "/metadata/status", value: "open" }], { afterHash: "a0" }), divEvent("update", "2026-07-20T01:00:00Z", [{ op: "replace", path: "/metadata/status", value: "closed" }], { afterHash: "b1" })], itemPresent: true, malformedLines: 0 },
      head: { events: [divEvent("create", "2026-07-19T00:00:00Z", [{ op: "add", path: "/metadata/status", value: "open" }], { afterHash: "a0" }), divEvent("update", "2026-07-20T02:00:00Z", [{ op: "replace", path: "/metadata/status", value: "in_progress" }], { afterHash: "h1" })], itemPresent: true, malformedLines: 0 },
    });
    assert.equal(collisionItem.kind, "field-collision");

    const withMerge = buildDivergence([collisionItem], { ...base, mergeDecisions: mergeSummary() });
    assert.equal(withMerge.verdict, "review-required");
    assert.ok(withMerge.mergeDecisions, "divergence summary must carry the merge decisions");
    assert.match(renderTextDivergence(withMerge), /pending merge decision/);
    assert.match(renderMarkdownDivergence(withMerge), /## ⚠ Pending Merge Decisions/);
    assert.match(renderSlackDivergence(withMerge), /\*⚠ Pending Merge Decisions\*/);

    const withoutMerge = buildDivergence([collisionItem], { ...base });
    assert.equal(withoutMerge.verdict, "review-required");
    assert.equal(withoutMerge.mergeDecisions, undefined, "divergence with no receipts must not carry merge decisions");
    assert.doesNotMatch(renderTextDivergence(withoutMerge), /pending merge decision/);
    assert.doesNotMatch(renderMarkdownDivergence(withoutMerge), /Pending Merge Decisions/);
    assert.doesNotMatch(renderSlackDivergence(withoutMerge), /Pending Merge Decisions/);
  });
});

// ---------------------------------------------------------------------------
// brief merge-decisions end-to-end — real conflicting git merge
// ---------------------------------------------------------------------------

describe("brief merge-decisions end-to-end", () => {
  /** Skip guard shared by every real-merge E2E test: a missing pm is a real skip. */
  function pmOnPath(pmBin: string): boolean {
    try {
      return spawnSync(pmBin, ["--version"], { stdio: "pipe", encoding: "utf-8" }).status === 0;
    } catch {
      return false;
    }
  }

  /**
   * Build a real two-branch conflicting merge in a temp git repo. The base item
   * is shared; agent-a and agent-b both rewrite the same scalar (`description`)
   * and each append a `notes` entry (a union collection). Agent B is newer;
   * `incomingNewer` chooses whether it is incoming or checked out. Either merge
   * exits 1 and lands a pending field-aware merge receipt.
   *
   * Returns the workspace + the conflicting item id so the caller can drive the
   * real registered `brief`/`brief diverge` commands and assert against reality.
   */
  async function buildConflictingMerge(tmpDir: string, pmBin: string, override: { aDesc: string; bDesc: string; incomingNewer?: boolean }): Promise<string> {
    const git = (args: string[]) => { const r = spawnSync("git", args, { cwd: tmpDir, stdio: "pipe", encoding: "utf-8", maxBuffer: 64 * 1024 * 1024 }); if (r.status !== 0) throw new Error(`git ${args.join(" ")} failed: ${r.stderr}`); return r.stdout.trim(); };
    const pm = (args: string[]) => { const r = spawnSync(pmBin, args, { cwd: tmpDir, stdio: "pipe", encoding: "utf-8", maxBuffer: 64 * 1024 * 1024 }); if (r.status !== 0) throw new Error(`pm ${args.join(" ")} failed: ${r.stderr}`); return r.stdout.trim(); };
    const pmPath = join(tmpDir, ".agents", "pm");
    git(["init"]);
    git(["config", "user.email", "t@t.t"]);
    git(["config", "user.name", "t"]);
    pm(["init", "--pm-path", pmPath]);
    pm(["merge", "install", "--pm-path", pmPath]);
    const createOut = JSON.parse(pm(["--pm-path", pmPath, "create", "--title", "Shared item", "--type", "Task", "--author", "agent-a", "--json"])) as { id?: string; item?: { id?: string } };
    const itemId = createOut.id ?? createOut.item?.id ?? "";
    assert.ok(itemId, "pm create must return the created item id");
    git(["add", "-A"]); git(["commit", "-m", "base"]);
    const base = git(["rev-parse", "HEAD"]);
    git(["checkout", "-b", "agent-a"]);
    pm(["--pm-path", pmPath, "update", itemId, "--description", override.aDesc, "--author", "agent-a"]);
    pm(["--pm-path", pmPath, "notes", itemId, "--add", "note from A", "--author", "agent-a", "--json"]);
    git(["add", "-A"]); git(["commit", "-m", "agent-a"]);
    git(["checkout", base]);
    git(["checkout", "-b", "agent-b"]);
    pm(["--pm-path", pmPath, "update", itemId, "--description", override.bDesc, "--author", "agent-b"]);
    pm(["--pm-path", pmPath, "notes", itemId, "--add", "note from B", "--author", "agent-b", "--json"]);
    git(["add", "-A"]); git(["commit", "-m", "agent-b"]);
    // The driver records the requested side but selects the newest document,
    // independently of branch direction. Agent B was updated after Agent A,
    // so B survives and A is reported as discarded; notes still merge by union.
    if (override.incomingNewer) git(["checkout", "agent-a"]);
    const merge = spawnSync("git", ["merge", override.incomingNewer ? "agent-b" : "agent-a", "-m", "merge"], { cwd: tmpDir, stdio: "pipe", encoding: "utf-8" });
    assert.notEqual(merge.status, 0, "the conflicting merge must exit non-zero");
    assert.equal(readPmItems(pmPath).find((item) => item.id === itemId)?.description, override.bDesc,
      "the persisted item must retain the newer value in either merge direction");
    return itemId;
  }

  test("integration: collectPendingMergeDecisions reads a real pending receipt with normalized item_path", async (t) => {
    const pmBin = process.env.PM_BIN ?? INSTALLED_PM_BIN;
    if (!pmOnPath(pmBin)) { t.skip("pm not on PATH"); return; }

    const tmpDir = await mkdtemp(join(tmpdir(), "pm-merge-conflict-"));
    try {
      const itemId = await buildConflictingMerge(tmpDir, pmBin, { aDesc: "Agent A description", bDesc: "Agent B description" });
      const summary = await collectPendingMergeDecisions(join(tmpDir, ".agents", "pm"));
      assert.ok(summary, "a pending merge should produce a summary");
      assert.equal(summary!.pendingCount, 1);
      assert.equal(summary!.receipts.length, 1);
      const entry = summary!.receipts[0]!;
      assert.equal(entry.itemId, itemId);
      // Upstream unbraind/pm-cli#771: Git wraps the `%P` path in a stray quote
      // layer; the brief must strip it so the path is readable.
      assert.equal(entry.itemPath, ".agents/pm/tasks/" + itemId + ".toon");
      assert.doesNotMatch(entry.itemPath, /^'/, "no leading wrapping quote");
      assert.equal(entry.preferred, "ours");
      // Only the LOSSY scalar conflict is surfaced — the `notes` union collection
      // merged without loss and must NOT appear as a conflict.
      assert.deepEqual(entry.conflicts.map((c) => c.field), ["description"]);
      assert.equal(entry.conflictResolution, "latest_document_update", "the item driver settles scalars by document recency");
      assert.equal(entry.conflicts[0]!.discarded, "Agent A description", "the newer document wins independently of requested branch preference");
    } finally {
      await rm(tmpDir, { recursive: true, force: true });
    }
  });

  test("integration: registered `brief` and `brief diverge` surface pending receipts when the incoming branch is newer", async (t) => {
    const pmBin = process.env.PM_BIN ?? INSTALLED_PM_BIN;
    if (!pmOnPath(pmBin)) { t.skip("pm not on PATH"); return; }

    const tmpDir = await mkdtemp(join(tmpdir(), "pm-merge-brief-e2e-"));
    const previousCwd = process.cwd();
    try {
      const itemId = await buildConflictingMerge(tmpDir, pmBin, { aDesc: "Agent A description", bDesc: "Agent B description", incomingNewer: true });
      const { commands } = await activateBrief();
      // `global: { json: false }` is explicit rather than incidental: the SDK test
      // harness defaults globals to `{ json: true, quiet: true, noPager: true }`,
      // and `brief` now honours the host-owned `--json` global (it previously read
      // `--json` from ctx.options, where the host never puts it, so `pm brief --json`
      // returned markdown). This case asserts the MARKDOWN rendering, so it must ask
      // for markdown instead of relying on the handler ignoring the global.
      const run = async (command: string, options: Record<string, unknown>, args: string[] = []): Promise<{ pmBriefRendered?: boolean; output?: string; ok?: boolean; format?: string; verdict?: string }> =>
        (await runRegisteredCommandForTest(commands, { command, args, options, global: { json: false }, pmRoot: ".agents/pm" })).result as { pmBriefRendered?: boolean; output?: string; ok?: boolean; format?: string; verdict?: string };

      process.chdir(tmpDir);
      const briefMd = await run("brief", {});
      const briefJson = await run("brief", { json: true });
      const divergeMd = await run("brief diverge", { head: "agent-a" }, ["agent-b"]);
      const divergeJson = await run("brief diverge", { head: "agent-a", format: "json" }, ["agent-b"]);

      // brief (markdown): inline marker + dedicated section naming the discarded value.
      assert.equal(briefMd.pmBriefRendered, true);
      const md = String(briefMd.output);
      assert.match(md, new RegExp("⚠ merge " + itemId + ":"));
      assert.match(md, /## ⚠ Pending Merge Decisions/);
      // A real receipt from the item driver is settled by document recency, so
      // the brief must say that rather than name the requested side (GH-974).
      assert.match(md, new RegExp("`" + itemId + "` \\(kept by latest document update\\) — fields: description"));
      assert.match(md, /`description` discarded: Agent A description/);
      assert.match(md, /reconcile with `pm merge reconcile`/);

      // brief --json: compromised flag on the item + a mergeDecisions block.
      const brief = JSON.parse(String(briefJson.output)) as { focus: Array<{ id: string; mergeCompromised?: boolean }>; next: Array<{ id: string; mergeCompromised?: boolean }>; mergeDecisions?: { pendingCount: number; receipts: Array<{ itemPath: string; preferred: string; conflicts: Array<{ field: string; discarded: string }> }> } };
      const compromisedFocus = brief.focus.find((i) => i.id === itemId);
      const compromisedNext = brief.next.find((i) => i.id === itemId);
      assert.ok(compromisedFocus?.mergeCompromised, "focus item must be flagged");
      assert.ok(compromisedNext?.mergeCompromised, "next item must be flagged");
      assert.ok(brief.mergeDecisions, "json brief must carry the mergeDecisions section");
      assert.equal(brief.mergeDecisions!.pendingCount, 1);
      const entry = brief.mergeDecisions!.receipts[0]!;
      assert.equal(entry.itemPath, ".agents/pm/tasks/" + itemId + ".toon");
      assert.equal(entry.preferred, "ours");
      assert.equal(entry.conflicts[0]!.field, "description");
      assert.equal(entry.conflicts[0]!.discarded, "Agent A description");

      // brief diverge (markdown): the section + a recommended reconcile step.
      assert.equal(divergeMd.pmBriefRendered, true);
      const dMd = String(divergeMd.output);
      assert.match(dMd, /## ⚠ Pending Merge Decisions/);
      assert.match(dMd, /pm merge reconcile/);

      // brief diverge --json (no --output): a rendered result wrapping the JSON string.
      assert.equal(divergeJson.pmBriefRendered, true);
      const divergence = JSON.parse(String(divergeJson.output)) as { mergeDecisions?: { pendingCount: number }; recommendedCommands: string[]; items: Array<{ id: string; kind: string }> };
      assert.ok(divergence.mergeDecisions, "divergence json must carry mergeDecisions");
      assert.equal(divergence.mergeDecisions!.pendingCount, 1);
      assert.ok(divergence.recommendedCommands.includes("pm merge reconcile"));
    } finally {
      process.chdir(previousCwd);
      await rm(tmpDir, { recursive: true, force: true });
    }
  });

  test("integration: a long discarded value is truncated so it cannot blow the token budget", async (t) => {
    const pmBin = process.env.PM_BIN ?? INSTALLED_PM_BIN;
    if (!pmOnPath(pmBin)) { t.skip("pm not on PATH"); return; }

    const tmpDir = await mkdtemp(join(tmpdir(), "pm-merge-trunc-"));
    try {
      const longPeerValue = "x".repeat(200);
      await buildConflictingMerge(tmpDir, pmBin, { aDesc: longPeerValue, bDesc: "short B value" });
      const summary = await collectPendingMergeDecisions(join(tmpDir, ".agents", "pm"));
      assert.ok(summary);
      const discarded = summary!.receipts[0]!.conflicts[0]!.discarded;
      assert.equal(discarded.length, 121, "a 200-char discarded value must be capped to 120 + ellipsis");
      assert.ok(discarded.endsWith("\u2026"), "the truncated value must end with an ellipsis");
    } finally {
      await rm(tmpDir, { recursive: true, force: true });
    }
  });

  test("integration: a clean workspace adds no merge-decision noise to `brief`", async (t) => {
    const pmBin = process.env.PM_BIN ?? INSTALLED_PM_BIN;
    if (!pmOnPath(pmBin)) { t.skip("pm not on PATH"); return; }

    const tmpDir = await mkdtemp(join(tmpdir(), "pm-merge-quiet-"));
    const previousCwd = process.cwd();
    try {
      const git = (args: string[]) => { const r = spawnSync("git", args, { cwd: tmpDir, stdio: "pipe", encoding: "utf-8" }); if (r.status !== 0) throw new Error(`git ${args.join(" ")} failed: ${r.stderr}`); return r.stdout.trim(); };
      const pm = (args: string[]) => { const r = spawnSync(pmBin, args, { cwd: tmpDir, stdio: "pipe", encoding: "utf-8" }); if (r.status !== 0) throw new Error(`pm ${args.join(" ")} failed: ${r.stderr}`); return r.stdout.trim(); };
      const pmPath = join(tmpDir, ".agents", "pm");
      git(["init"]); git(["config", "user.email", "t@t.t"]); git(["config", "user.name", "t"]);
      pm(["init", "--pm-path", pmPath]);
      pm(["--pm-path", pmPath, "create", "--title", "Solo item", "--type", "Task", "--author", "agent-a", "--json"]);
      git(["add", "-A"]); git(["commit", "-m", "base"]);

      // No conflicting merge ever happens — collectPendingMergeDecisions stays silent.
      assert.equal(await collectPendingMergeDecisions(pmPath), undefined);

      const { commands } = await activateBrief();
      process.chdir(tmpDir);
      const briefMd = (await runRegisteredCommandForTest(commands, { command: "brief", options: {}, pmRoot: ".agents/pm" })).result as { pmBriefRendered?: boolean; output?: string };
      const md = String(briefMd.output);
      assert.doesNotMatch(md, /Pending Merge Decisions/);
      assert.doesNotMatch(md, /⚠ merge/);
      const briefJson = (await runRegisteredCommandForTest(commands, { command: "brief", options: { json: true }, pmRoot: ".agents/pm" })).result as { pmBriefRendered?: boolean; output?: string };
      const brief = JSON.parse(String(briefJson.output)) as { mergeDecisions?: unknown };
      assert.equal(brief.mergeDecisions, undefined, "the quiet path must add no mergeDecisions section");
    } finally {
      process.chdir(previousCwd);
      await rm(tmpDir, { recursive: true, force: true });
    }
  });

  test("integration: a corrupt receipt store degrades `brief` to no pending decisions instead of failing", async (t) => {
    const pmBin = process.env.PM_BIN ?? INSTALLED_PM_BIN;
    if (!pmOnPath(pmBin)) { t.skip("pm not on PATH"); return; }

    const tmpDir = await mkdtemp(join(tmpdir(), "pm-merge-corrupt-"));
    const previousCwd = process.cwd();
    try {
      const git = (args: string[]) => { const r = spawnSync("git", args, { cwd: tmpDir, stdio: "pipe", encoding: "utf-8" }); if (r.status !== 0) throw new Error(`git ${args.join(" ")} failed: ${r.stderr}`); return r.stdout.trim(); };
      const pm = (args: string[]) => { const r = spawnSync(pmBin, args, { cwd: tmpDir, stdio: "pipe", encoding: "utf-8" }); if (r.status !== 0) throw new Error(`pm ${args.join(" ")} failed: ${r.stderr}`); return r.stdout.trim(); };
      const pmPath = join(tmpDir, ".agents", "pm");
      git(["init"]); git(["config", "user.email", "t@t.t"]); git(["config", "user.name", "t"]);
      pm(["init", "--pm-path", pmPath]);
      pm(["--pm-path", pmPath, "create", "--title", "Solo item", "--type", "Task", "--author", "agent-a", "--json"]);
      git(["add", "-A"]); git(["commit", "-m", "base"]);

      // Two structurally valid but incomplete pending receipts. Two, not one,
      // because of the SDK's ORIGINAL behaviour (<=2026.8.12): it pushed both
      // (version 1 + pending passes its per-file guard), then its final
      // created_at sort dereferenced the missing field and threw — and the
      // comparator is never invoked on a single-element array, so a single
      // receipt could not reach that path at all. Under the pinned 2026.8.30
      // the SDK no longer throws on this fixture; it drops both receipts and
      // returns an empty array (see the note below). The pair is kept because
      // it is the only shape that exercises every handling the SDK has had, so
      // the fixture stays valid whichever one a future version picks.
      const receiptsDir = join(tmpDir, ".git", "pm-merge-receipts");
      await mkdir(receiptsDir, { recursive: true });
      for (const name of ["aaaa-corrupt.json", "bbbb-corrupt.json"]) {
        await writeFile(join(receiptsDir, name), JSON.stringify({ version: 1, state: "pending" }) + "\n");
      }

      // The SDK's handling of an incomplete receipt has now moved three times:
      // it threw (<=2026.8.12), then defaulted the missing fields and returned
      // the receipt (2026.8.13-2026.8.24), and now drops it entirely (2026.8.30
      // returns an empty array for this exact fixture). Reported upstream as
      // pm-cli#1161, because the contract for malformed input is load-bearing
      // here and is not documented anywhere a consumer could assert against.
      //
      // So this guard deliberately does NOT pin which of those three the SDK
      // does. It pins the invariant that survives all of them: whatever comes
      // back, none of it may carry a usable decision. Pinning the SDK's choice
      // is what made this test fail on a routine version bump without any
      // behaviour of ours changing.
      //
      // Non-vacuity is preserved by asserting the fixture is real on disk
      // first. Without that, an empty result would satisfy `every` trivially
      // and the test would pass even if the receipts had never been written.
      const receiptFiles = await readdir(receiptsDir);
      assert.equal(receiptFiles.length, 2, "the corrupt-receipt fixture is on disk");
      const raw = await listMergeReceipts(tmpDir);
      assert.equal(
        raw.every((r) => (r.decisions ?? []).length === 0),
        true,
        "no incomplete receipt may yield a usable decision, however the SDK handles it",
      );

      // The collector must degrade to undefined rather than reject.
      assert.equal(await collectPendingMergeDecisions(pmPath), undefined);

      // The registered `brief` command must still succeed and simply omit the
      // pending-decisions section in every format.
      const { commands } = await activateBrief();
      process.chdir(tmpDir);
      const briefMd = (await runRegisteredCommandForTest(commands, { command: "brief", options: {}, pmRoot: ".agents/pm" })).result as { pmBriefRendered?: boolean; output?: string };
      assert.equal(briefMd.pmBriefRendered, true, "the brief must render despite the broken receipt store");
      const md = String(briefMd.output);
      assert.doesNotMatch(md, /Pending Merge Decisions/);
      assert.doesNotMatch(md, /⚠ merge/);
      const briefJson = (await runRegisteredCommandForTest(commands, { command: "brief", options: { json: true }, pmRoot: ".agents/pm" })).result as { pmBriefRendered?: boolean; output?: string };
      const brief = JSON.parse(String(briefJson.output)) as { mergeDecisions?: unknown };
      assert.equal(brief.mergeDecisions, undefined, "a broken receipt store must add no mergeDecisions section");
    } finally {
      process.chdir(previousCwd);
      await rm(tmpDir, { recursive: true, force: true });
    }
  });
});

// ---------------------------------------------------------------------------
// Regression: `brief` must honour the HOST-OWNED `--json` global.
//
// `--json` is a host-owned global: the CLI consumes it into `ctx.global`, never
// into `ctx.options`. `brief` used to read it from `options`, where it never
// appears, so `pm brief --json` emitted markdown and `pm brief --json | jq .`
// failed with a JSON parse error on `# pm brief`. An explicit `--format` still
// wins, so an author who asks for markdown gets markdown.
// ---------------------------------------------------------------------------

describe("brief output format contract", () => {
  test("the host-owned --json global selects structured output, and an explicit --format still wins", async () => {
    const { commands } = await activateBrief();
    const run = async (options: Record<string, unknown>, global: Record<string, unknown>): Promise<{ pmBriefRendered?: boolean; output?: string }> =>
      (await runRegisteredCommandForTest(commands, { command: "brief", args: [], options, global, pmRoot: ".agents/pm" }))
        .result as { pmBriefRendered?: boolean; output?: string };

    // pm-brief returns BOTH formats through its rendered-string wrapper
    // (`pmBriefRendered: true` + `output`) so it fully controls stdout, so the
    // contract that matters is the CONTENT of `output`: valid JSON under `--json`,
    // the markdown heading otherwise.
    const viaJsonGlobal = await run({}, { json: true });
    assert.doesNotThrow(
      () => JSON.parse(String(viaJsonGlobal.output)),
      "the host-owned --json global must make `brief` emit parseable JSON (pm brief --json | jq . must work)",
    );

    const viaMarkdown = await run({}, { json: false });
    assert.match(String(viaMarkdown.output), /^# pm brief/, "without --json the brief renders markdown");

    // An explicit --format must beat the global in BOTH directions.
    const explicitMarkdown = await run({ format: "markdown" }, { json: true });
    assert.match(String(explicitMarkdown.output), /^# pm brief/, "--format markdown must win over the --json global");
    const explicitJson = await run({ format: "json" }, { json: false });
    assert.doesNotThrow(
      () => JSON.parse(String(explicitJson.output)),
      "--format json must win over a false --json global",
    );
  });
});

describe("registered command acceptance matrix", () => {
  test("all command families render supported formats and persist requested outputs", async () => {
    const { commands } = await activateBrief();
    const outputDir = await mkdtemp(join(tmpdir(), "pm-brief-command-matrix-"));
    const emptyPmPath = join(outputDir, "pm");
    const initialized = spawnSync(INSTALLED_PM_BIN, ["init", "--pm-path", emptyPmPath], { encoding: "utf-8" });
    assert.equal(initialized.status, 0, initialized.stderr);
    const run = async (
      command: string,
      options: Record<string, unknown> = {},
      args: string[] = [],
      global: { json?: boolean } = {},
      pmRoot = ".agents/pm",
    ): Promise<{ pmBriefRendered?: boolean; output?: string; ok?: boolean; format?: string }> =>
      (await runRegisteredCommandForTest(commands, {
        command,
        args,
        options,
        global,
        pmRoot,
      })).result as { pmBriefRendered?: boolean; output?: string; ok?: boolean; format?: string };

    try {
      const brief = await run("brief", { "no-governance": true, format: "slack", "include-history": true });
      assert.equal(brief.pmBriefRendered, true);
      assert.match(brief.output ?? "", /^\*pm brief\*/);

      const briefPath = join(outputDir, "brief.md");
      const persistedBrief = await run("brief", { "no-governance": true, format: "markdown", output: briefPath });
      assert.deepEqual({ ok: persistedBrief.ok, format: persistedBrief.format, output: persistedBrief.output }, { ok: true, format: "markdown", output: briefPath });
      assert.match(await readFile(briefPath, "utf8"), /^# pm brief/);

      const promptPath = join(outputDir, "HANDOFF.md");
      const prompt = await run("brief prompt", { "no-governance": true, output: promptPath });
      assert.deepEqual({ ok: prompt.ok, format: prompt.format, output: prompt.output }, { ok: true, format: "prompt", output: promptPath });
      assert.match(await readFile(promptPath, "utf8"), /Working rules:/);
      const refusedPrompt = join(outputDir, "refused-prompt.md");
      await assert.rejects(run("brief prompt", { threshold: 1, output: refusedPrompt }), {
        code: "unknown_option", message: /Unknown option 'threshold'/,
      });
      await assert.rejects(readFile(refusedPrompt), { code: "ENOENT" });
      const renderedPrompt = await run("brief prompt", { "governance-threshold": 1 });
      assert.equal(renderedPrompt.pmBriefRendered, true);
      assert.match(renderedPrompt.output ?? "", /^You are continuing work in a pm-managed project\./);

      const next = await run("brief next", { explain: true, confidence: true }, [], { json: true });
      assert.equal(next.pmBriefRendered, true);
      assert.ok(Array.isArray((JSON.parse(next.output ?? "{}") as { next?: unknown }).next));

      const stale = await run("brief stale", { days: 0, format: "json" });
      assert.ok(Array.isArray((JSON.parse(stale.output ?? "{}") as { stale?: unknown }).stale));

      const momentum = await run("brief momentum", { days: 3650, format: "json" });
      assert.equal(typeof (JSON.parse(momentum.output ?? "{}") as { momentum?: { closedCount?: unknown } }).momentum?.closedCount, "number");
      assert.match((await run("brief momentum", { days: 1, format: "text" }, [], {}, emptyPmPath)).output ?? "", /^No items closed in the last 1 day\(s\)\./);

      const deltaPath = join(outputDir, "delta.md");
      const since = await run("brief since", { output: deltaPath, format: "markdown", limit: 5000 }, ["3650d"]);
      assert.equal(since.ok, true);
      assert.match(await readFile(deltaPath, "utf8"), /^# Delta since /);

      const deltaJsonPath = join(outputDir, "delta.json");
      const sinceJson = await run("brief since", { output: deltaJsonPath, format: "json", limit: 1 }, ["1d"]);
      assert.equal(sinceJson.ok, true);
      assert.equal(typeof (JSON.parse(await readFile(deltaJsonPath, "utf8")) as { totals?: unknown }).totals, "object");
      assert.equal(typeof (JSON.parse((await run("brief since", { format: "json", limit: 1 }, ["1d"])).output ?? "{}") as { totals?: unknown }).totals, "object");

      const divergence = await run("brief diverge", { base: "HEAD", head: "HEAD", format: "json", "include-clean": true });
      assert.equal(typeof (JSON.parse(divergence.output ?? "{}") as { verdict?: unknown }).verdict, "string");
      const divergencePath = join(outputDir, "divergence.md");
      const persistedDivergence = await run("brief diverge", { base: "HEAD", head: "HEAD", format: "markdown", output: divergencePath });
      assert.equal(persistedDivergence.ok, true);
      assert.match(await readFile(divergencePath, "utf8"), /^# Divergence:/);

      const duplicates = await run("brief duplicates", { format: "markdown", limit: 2, since: "2026-01-01" });
      assert.match(duplicates.output ?? "", /^# pm brief duplicates/m);
      const duplicatesJsonPath = join(outputDir, "duplicates.json");
      const persistedDuplicates = await run("brief duplicates", { format: "json", output: duplicatesJsonPath, limit: 2, since: "2999-01-01" });
      assert.equal(persistedDuplicates.ok, true);
      assert.equal((JSON.parse(await readFile(duplicatesJsonPath, "utf8")) as { count?: number }).count, 0);
      assert.equal((JSON.parse((await run("brief duplicates", { format: "json", limit: 2, since: "2999-01-01" })).output ?? "{}") as { count?: number }).count, 0);
      const duplicatesTextPath = join(outputDir, "duplicates.txt");
      const persistedDuplicateText = await run("brief duplicates", { format: "text", output: duplicatesTextPath, limit: 2, since: "2999-01-01" });
      assert.equal(persistedDuplicateText.ok, true);
      assert.match(await readFile(duplicatesTextPath, "utf8"), /No likely duplicate items found/);

      const governancePath = join(outputDir, "governance.md");
      const governance = await run("brief governance", { format: "markdown", output: governancePath, threshold: 1, "stale-hours": 0 });
      assert.equal(governance.ok, true);
      assert.match(await readFile(governancePath, "utf8"), /^# pm brief governance/m);
      const governanceJsonPath = join(outputDir, "governance.json");
      const governanceJson = await run("brief governance", { format: "json", output: governanceJsonPath, threshold: 1, "stale-hours": 0 });
      assert.equal(governanceJson.ok, true);
      assert.equal(typeof (JSON.parse(await readFile(governanceJsonPath, "utf8")) as { generatedAt?: unknown }).generatedAt, "string");
    } finally {
      await rm(outputDir, { recursive: true, force: true });
    }
  });

  test("text command paths expose human-readable ranking, staleness, momentum, and typed focus", async () => {
    const { commands } = await activateBrief();
    const tmpDir = await mkdtemp(join(tmpdir(), "pm-brief-command-text-"));
    const pmRoot = join(tmpDir, ".agents", "pm");
    const previousCwd = process.cwd();
    const run = async (
      command: string,
      options: Record<string, unknown> = {},
    ): Promise<string> => {
      const result = (await runRegisteredCommandForTest(commands, {
        command,
        options,
        global: { json: false },
        pmRoot: ".agents/pm",
      })).result as { output?: string };
      return String(result.output);
    };

    try {
      const initialized = spawnSync(INSTALLED_PM_BIN, ["init", "--pm-path", pmRoot], { encoding: "utf-8" });
      assert.equal(initialized.status, 0, initialized.stderr);
      const issue = spawnSync(INSTALLED_PM_BIN, ["create", "--pm-path", pmRoot, "--id", "pm-fixture-issue", "--type", "Issue", "--title", "Fixture issue", "--author", "test", "--json"], { encoding: "utf-8" });
      assert.equal(issue.status, 0, issue.stderr);
      const closed = spawnSync(INSTALLED_PM_BIN, ["create", "--pm-path", pmRoot, "--id", "pm-fixture-closed", "--type", "Task", "--title", "Fixture closed", "--status", "closed", "--close-reason", "done", "--author", "test", "--json"], { encoding: "utf-8" });
      assert.equal(closed.status, 0, closed.stderr);
      process.chdir(tmpDir);

      const next = await run("brief next", { explain: true, "dependency-order": true, count: 2 });
      assert.match(next, /^1\. pm-/);
      assert.match(next, /\[score -?\d/);
      assert.match(next, /confidence \d/);
      const conciseNext = await run("brief next", { confidence: true, "dependency-order": true, count: 2 });
      assert.match(conciseNext, /^pm-.* \| score -?\d+ \| confidence \d+/);

      const stale = await run("brief stale", { days: 0 });
      assert.match(stale, /pm-fixture-issue: .* - \d+ day\(s\) stale/);

      const momentum = await run("brief momentum", { days: 3650 });
      assert.match(momentum, /^Closed \d+ item\(s\)/);
      assert.match(momentum, /Throughput:/);

      const typeFocused = JSON.parse(await run("brief", {
        focus: "type:Issue",
        format: "json",
        "no-governance": true,
        "dependency-order": true,
      })) as { focus: Array<{ type: string }> };
      assert.ok(typeFocused.focus.length > 0);
      assert.ok(typeFocused.focus.every((item) => item.type === "Issue"));

      const idFocused = JSON.parse(await run("brief", {
        focus: "pm-fixture-issue",
        format: "json",
        "no-governance": true,
        "dependency-order": true,
      })) as { focus: Array<{ id: string }> };
      assert.ok(idFocused.focus.some((item) => item.id === "pm-fixture-issue"));
    } finally {
      process.chdir(previousCwd);
      await rm(tmpDir, { recursive: true, force: true });
    }
  });

  test("registered commands reject invalid positive and non-negative integer flags", async () => {
    const { commands } = await activateBrief();
    await assert.rejects(
      runRegisteredCommandForTest(commands, {
        command: "brief next",
        options: { count: 0 },
        pmRoot: ".agents/pm",
      }),
      /--count must be a positive integer/,
    );
    await assert.rejects(
      runRegisteredCommandForTest(commands, {
        command: "brief stale",
        options: { days: -1 },
        pmRoot: ".agents/pm",
      }),
      /--days must be zero or a positive integer/,
    );
  });
});

test("detectDefaultBase follows origin HEAD and falls back to local main", async () => {
  const tmpDir = await mkdtemp(join(tmpdir(), "pm-brief-default-base-"));
  try {
    const git = (args: string[]): string => {
      const result = spawnSync("git", args, { cwd: tmpDir, encoding: "utf8" });
      assert.equal(result.status, 0, result.stderr);
      return result.stdout.trim();
    };
    git(["init", "--initial-branch=main"]);
    git(["config", "user.email", "test@example.invalid"]);
    git(["config", "user.name", "pm-brief test"]);
    await writeFile(join(tmpDir, "README.md"), "fixture\n");
    git(["add", "README.md"]);
    git(["commit", "-m", "fixture"]);
    assert.equal(detectDefaultBase(tmpDir), "main");

    git(["branch", "trunk"]);
    git(["remote", "add", "origin", tmpDir]);
    git(["symbolic-ref", "refs/remotes/origin/HEAD", "refs/remotes/origin/trunk"]);
    git(["update-ref", "refs/remotes/origin/trunk", "trunk"]);
    assert.equal(detectDefaultBase(tmpDir), "trunk");
  } finally {
    await rm(tmpDir, { recursive: true, force: true });
  }
});

// ---------------------------------------------------------------------------
// Regression: a CLEAN divergence must still SHOW pending merge decisions in every
// non-JSON renderer.
//
// The builder retained the receipts (asserted above) but all three renderers
// early-returned on `items.length === 0 && totals.itemsChanged === 0`, so the
// pending decision was visible only in `--format json`. That inverts the priority:
// a clean divergence is exactly when a discarded peer value is the ONLY thing
// worth reporting, and markdown is the default output. Caught in review by
// Greptile's T-Rex run against the divergence harness.
// ---------------------------------------------------------------------------

describe("clean divergence still reports pending merge decisions", () => {
  const base = {
    base: "main", head: "feat/x", baseSha: "s1", headSha: "s2", ancestorSha: "s0",
    workspace: ".agents/pm", pmVersion: "test",
    fence: { attributesInstalled: true, driversConfigured: true, ok: true, missing: [] },
  };

  test("markdown, text and slack all surface the discarded value and the reconcile command", () => {
    const withReceipts = buildDivergence([], { ...base, mergeDecisions: mergeSummary() });
    assert.equal(withReceipts.verdict, "clean", "the fixture must be a clean divergence");

    const rendered = {
      markdown: renderMarkdownDivergence(withReceipts),
      text: renderTextDivergence(withReceipts),
      slack: renderSlackDivergence(withReceipts),
    };
    for (const [format, output] of Object.entries(rendered)) {
      assert.match(output, /No pm item divergence/, `${format}: the clean verdict is still stated`);
      assert.match(output, /pm-a/, `${format}: the affected item id must be reported`);
      assert.match(output, /pm merge reconcile/, `${format}: the reconcile command must be recommended`);
      assert.match(output, /⚠/, `${format}: the warning glyph marks the compromised context`);
    }
  });

  test("a clean divergence with NO receipts stays completely quiet in every renderer", () => {
    const clean = buildDivergence([], { ...base, mergeDecisions: mergeSummary({ pendingCount: 0, receipts: [] }) });
    for (const [format, output] of Object.entries({
      markdown: renderMarkdownDivergence(clean),
      text: renderTextDivergence(clean),
      slack: renderSlackDivergence(clean),
    })) {
      assert.doesNotMatch(output, /Pending merge decisions/i, `${format}: no receipts must add no section`);
      assert.doesNotMatch(output, /⚠/, `${format}: no receipts must add no warning glyph`);
    }
  });
});

// ---------------------------------------------------------------------------
// Regression: receipts omitted by the display cap must be NAMED, not silently
// dropped.
//
// `pendingCount` carries the TRUE number of pending receipts while `receipts` is
// capped at MERGE_DECISION_MAX_RECEIPTS (10) for token cost. A renderer that
// iterates `receipts` alone therefore drops the remainder without a word — the
// exact silent loss this whole section exists to surface. Caught in review by
// Greptile after the clean-divergence renderer fix.
// ---------------------------------------------------------------------------

describe("merge-decision display cap is disclosed", () => {
  const base = {
    base: "main", head: "feat/x", baseSha: "s1", headSha: "s2", ancestorSha: "s0",
    workspace: ".agents/pm", pmVersion: "test",
    fence: { attributesInstalled: true, driversConfigured: true, ok: true, missing: [] },
  };
  // 12 pending, only 10 renderable — mirrors what collectPendingMergeDecisions
  // produces when a merge discards more than the cap.
  const overCap = mergeSummary({ pendingCount: 12, receipts: [mergeDecisionEntry()] });

  test("every clean-divergence renderer names the omitted receipts", () => {
    const summary = buildDivergence([], { ...base, mergeDecisions: overCap });
    for (const [format, output] of Object.entries({
      markdown: renderMarkdownDivergence(summary),
      text: renderTextDivergence(summary),
      slack: renderSlackDivergence(summary),
    })) {
      assert.match(output, /11 further pending decision\(s\) not shown/, `${format}: the omitted count must be stated`);
      assert.match(output, /pm merge report/, `${format}: must point at the command that lists them all`);
    }
  });

  test("the brief's markdown and slack sections disclose the omitted count", () => {
    const brief = buildBrief(
      [{ id: "pm-a", type: "Task", status: "open", title: "Shared", priority: 2 } as never],
      { mergeDecisions: overCap, generatedAt: "2026-07-27T12:00:00Z", pmRoot: ".agents/pm", pmVersion: "test" },
    );
    // These two sections already disclosed the remainder as `(+N more)` before this
    // change; the assertion pins that contract rather than the newer wording, since
    // what matters is that the true count is never hidden.
    assert.match(renderMarkdownBrief(brief), /\(\+11 more\)/, "markdown must disclose the 11 omitted receipts");
    assert.match(renderSlackBrief(brief), /\(\+11 more\)/, "slack must disclose the 11 omitted receipts");
    assert.match(renderMarkdownBrief(brief), /12 pending receipt\(s\)/, "the TRUE pending count must be stated");
  });

  test("the agent-prompt section names the omitted receipts", () => {
    const brief = buildBrief(
      [{ id: "pm-a", type: "Task", status: "open", title: "Shared", priority: 2 } as never],
      { mergeDecisions: overCap, generatedAt: "2026-07-27T12:00:00Z", pmRoot: ".agents/pm", pmVersion: "test" },
    );
    // This path (used by `brief prompt` and the clean-divergence markdown) had NO
    // disclosure before this change — it iterated the capped list only.
    assert.match(renderAgentPrompt(brief), /11 further pending decision\(s\) not shown/);
    assert.match(renderAgentPrompt(brief), /pm merge report/);
  });

  test("a NON-clean divergence also names the omitted receipts in every renderer", () => {
    // The prior fix covered the clean-divergence early-return only. When there ARE
    // changed items the renderers take their main path, and the bespoke text block
    // there printed pendingCount then looped the CAPPED list with no omission line.
    // Greptile's T-Rex reproduced it: 12 pending, 10 rendered, 2 unaccounted for.
    // A real field collision, built the same way the divergence tests above do, so
    // buildDivergence classifies it review-required rather than clean.
    const collided = classifyItemDivergence({
      id: "pm-coll",
      ancestor: { events: [divEvent("create", "2026-07-19T00:00:00Z", [{ op: "add", path: "/metadata/status", value: "open" }], { afterHash: "a0" })], itemPresent: true },
      base: { events: [divEvent("create", "2026-07-19T00:00:00Z", [{ op: "add", path: "/metadata/status", value: "open" }], { afterHash: "a0" }), divEvent("update", "2026-07-20T01:00:00Z", [{ op: "replace", path: "/metadata/status", value: "closed" }], { afterHash: "b1" })], itemPresent: true },
      head: { events: [divEvent("create", "2026-07-19T00:00:00Z", [{ op: "add", path: "/metadata/status", value: "open" }], { afterHash: "a0" }), divEvent("update", "2026-07-20T02:00:00Z", [{ op: "replace", path: "/metadata/status", value: "in_progress" }], { afterHash: "h1" })], itemPresent: true },
    });
    const summary = buildDivergence([collided], { ...base, mergeDecisions: overCap });
    assert.notEqual(summary.verdict, "clean", "the fixture must exercise the NON-clean path");
    for (const [format, output] of Object.entries({
      markdown: renderMarkdownDivergence(summary),
      text: renderTextDivergence(summary),
      slack: renderSlackDivergence(summary),
    })) {
      const disclosesCount = /11 further pending decision\(s\) not shown/.test(output) || /\(\+11 more\)/.test(output);
      assert.ok(disclosesCount, `${format}: a non-clean divergence must still disclose the 11 omitted receipts`);
    }
  });

  test("nothing is claimed omitted when the cap is not exceeded", () => {
    const summary = buildDivergence([], { ...base, mergeDecisions: mergeSummary() });
    for (const output of [renderMarkdownDivergence(summary), renderTextDivergence(summary), renderSlackDivergence(summary)]) {
      assert.doesNotMatch(output, /further pending decision/, "an uncapped list must not claim omissions");
    }
  });
});

// ---------------------------------------------------------------------------
// Regression: the receipt DISPLAY cap must never constrain the compromised-id set.
//
// `receipts` is capped at MERGE_DECISION_MAX_RECEIPTS (10) for token cost, but the
// `⚠ merge ` item markers were derived from that ALREADY-CAPPED list — so with
// 11+ pending receipts, an item whose only receipt fell past the cap rendered with
// NO warning marker: presented as trustworthy context while its scalar value had
// in fact been discarded by a merge. Silent false confidence, the exact failure
// this feature exists to prevent — and it only manifests past ten receipts, so it
// could have sat undetected indefinitely. Caught in review by Greptile.
//
// This pins the whole chain on RENDERED output — a real receipt store read by the
// real collector, through buildBrief, into the renderers — because the earlier
// model-only assertions are precisely why this class of bug shipped.
// ---------------------------------------------------------------------------

describe("merge-decision display cap never constrains the compromised-id set", () => {
  test("an item represented ONLY by a receipt past the cap still renders its ⚠ merge marker", async () => {
    const tmpDir = await mkdtemp(join(tmpdir(), "pm-merge-cap-"));
    try {
      // A real (if minimal) git workspace: collectPendingMergeDecisions resolves
      // the receipt store via `git rev-parse` from the pm root, and silently falls
      // back to process.cwd() when the pm root is not inside a worktree — so both
      // the repo and the pm root directory must really exist.
      const git = (args: string[]) => { const r = spawnSync("git", args, { cwd: tmpDir, stdio: "pipe", encoding: "utf-8" }); if (r.status !== 0) throw new Error(`git ${args.join(" ")} failed: ${r.stderr}`); };
      git(["init"]);
      const pmRoot = join(tmpDir, ".agents", "pm");
      await mkdir(pmRoot, { recursive: true });

      // 12 pending receipts for 12 distinct items — two more than the display cap.
      // listMergeReceipts sorts by created_at, so pm-r11/pm-r12 deterministically
      // fall past the cap: pm-r12 is represented ONLY by a receipt the renderers
      // never show.
      const receiptsDir = join(tmpDir, ".git", "pm-merge-receipts");
      await mkdir(receiptsDir, { recursive: true });
      for (let i = 1; i <= 12; i++) {
        const n = String(i).padStart(2, "0");
        const itemId = `pm-r${n}`;
        const receipt = {
          version: 1,
          id: `receipt-${n}`,
          item_path: `.agents/pm/tasks/${itemId}.toon`,
          item_id: itemId,
          preferred: "ours",
          fields_from_theirs: [],
          union_fields: [],
          decisions: [{ field: "description", base: "base", ours: "ours", theirs: `peer value ${n}`, retained: "ours", discarded: `peer value ${n}` }],
          state: "pending",
          created_at: `2026-07-20T00:00:${n}Z`,
        };
        await writeFile(join(receiptsDir, `receipt-${n}.json`), JSON.stringify(receipt) + "\n");
      }

      const summary = await collectPendingMergeDecisions(pmRoot);
      assert.ok(summary, "12 pending receipts must produce a summary");
      assert.equal(summary!.pendingCount, 12, "pendingCount is the TRUE total");
      assert.equal(summary!.receipts.length, 10, "the display cap still caps the rendered receipt list");
      assert.equal(summary!.compromisedItemIds.length, 12, "the compromised-id set is computed from ALL receipts");
      assert.ok(summary!.compromisedItemIds.includes("pm-r12"), "an item past the cap is still in the compromised-id set");

      // pm-r01 is inside the cap; pm-r12 is represented ONLY past it; pm-clean has
      // no receipt at all and must stay unmarked.
      const items: PmItem[] = ["pm-r01", "pm-r12", "pm-clean"].map((id) => ({ id, title: `Task ${id}`, type: "Task", status: "open", created_at: "2026-07-20T00:00:00Z", updated_at: "2026-07-20T00:00:00Z" }));
      const brief = buildBrief(items, { mergeDecisions: summary, generatedAt: "2026-07-27T12:00:00Z", pmRoot: ".agents/pm", pmVersion: "test" });

      // THE regression assertion, on rendered output: the past-cap item must still
      // carry the warning marker on its item lines.
      const md = renderMarkdownBrief(brief);
      assert.match(md, /⚠ merge pm-r12:/, "an item past the receipt cap must still be marked compromised");
      assert.match(md, /⚠ merge pm-r01:/, "an in-cap item must still be marked compromised");
      assert.doesNotMatch(md, /⚠ merge pm-clean:/, "an item with no receipt must not be marked");
      assert.match(renderSlackBrief(brief), /⚠ merge `pm-r12`/, "slack item lines mark the past-cap item too");

      // The display cap itself must not regress: receipts stay capped and the
      // omitted remainder is still disclosed by both disclosure wordings.
      assert.match(md, /12 pending receipt\(s\)/, "the TRUE pending count is still stated");
      assert.match(md, /\(\+2 more\)/, "markdown still discloses the 2 capped receipts");
      const prompt = renderAgentPrompt(brief);
      assert.match(prompt, /2 further pending decision\(s\) not shown/, "agent prompt still names the omitted receipts");
      assert.match(prompt, /pm merge report/);
    } finally {
      await rm(tmpDir, { recursive: true, force: true });
    }
  });
});
