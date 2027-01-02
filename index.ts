import { registerDecisionAlternativesCommand } from "./alternatives.ts";
import { registerDisclosureCommand } from "./disclosure.ts";
import { registerActionPrerequisiteCommand } from "./action.ts";
import { registerDecisionFollowThroughCommands } from "./follow-through.ts";
export { buildDecisionFollowThroughBrief, readFollowThroughObservation, parseFollowThroughDeclaration, parseFollowThroughRequest, validateFollowThroughAccounting, FollowThroughError, FOLLOW_THROUGH_SCHEMA } from "./follow-through.ts";
export type { FollowThroughObservation, FollowThroughOutcome, FollowThroughDeclaration, FollowThroughRequest, FollowThroughOptions, FollowThroughRefusalCode, FollowThroughEvidence, FollowThroughAction, FollowThroughRow, DecisionFollowThroughBrief } from "./follow-through.ts";
export { buildActionPrerequisiteBrief, parseActionPrerequisiteRequest, ActionPrerequisiteError, ACTION_PREREQUISITE_SCHEMA } from "./action.ts";
export type { ActionEvidence, ActionPrerequisiteRequest, ActionPrerequisiteOptions, ActionRefusalCode, ActionPrerequisiteEntry, ActionPrerequisiteBrief } from "./action.ts";
export { buildDisclosureBrief, renderDisclosureBrief, parseDisclosurePolicy, DisclosureError } from "./disclosure.ts";
export type { DisclosureProfile, DisclosureField, DisclosurePolicy, DisclosureValue, DisclosureExclusionReason, DisclosureExclusion, DisclosureResult, DisclosureRenderOptions, DisclosureOptions, DisclosureRefusalCode } from "./disclosure.ts";
export { buildDecisionAlternatives, DecisionAlternativesError } from "./alternatives.ts";
export type { DecisionExcerpt, DecisionAlternative, DecisionAlternativesDigest, DecisionAlternativesOptions, DecisionAlternativesRefusalCode } from "./alternatives.ts";
import { registerHandoffCommands } from "./handoff.ts";
export { inspectHandoffRepair, renewHandoff, parseHandoffRenewal, previewHandoff, createHandoff, acknowledgeHandoff, inspectHandoff, parseHandoffContract, parseHandoffResponse, HandoffError } from "./handoff.ts";
export type { HandoffCoveredEdge, HandoffCoveredEvidence, HandoffDependencySet, HandoffAcknowledgedGroup, HandoffRepair, HandoffRepairGroup, HandoffRepairChange, HandoffRenewal, HandoffRenewalGroup, HandoffContract, HandoffDocument, HandoffEvidence, HandoffOptions, HandoffPacket, HandoffPrompt, HandoffReceipt, HandoffRefusalCode, HandoffResponse, HandoffRevision, HandoffStatus } from "./handoff.ts";
import { spawnSync, type SpawnSyncReturns } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { basename as pathBasename, resolve as pathResolve, relative as pathRelative, sep as pathSep, isAbsolute as pathIsAbsolute } from "node:path";
import { defineExtension } from "@unbrained/pm-cli/sdk/authoring";
import type { ExtensionApi, FlagDefinition, ServiceOverrideContext } from "@unbrained/pm-cli/sdk/authoring";
import type { CommandHandlerContext, SimilarItemMatch, ItemMetadata } from "@unbrained/pm-cli/sdk";
import {
  analyzeDuplicateItems,
  findDuplicateClusters,
  scanStaleInProgressItems,
  scanStorageIntegrity,
  scanMutationSecrets,
} from "@unbrained/pm-cli/sdk/governance";
import type {
  DuplicateCluster,
  SecretGuardFinding,
  StorageIntegrityScanResult,
  StaleInProgressScan,
} from "@unbrained/pm-cli/sdk/governance";
import { listMergeReceipts, findGitWorkspaceRoot } from "@unbrained/pm-cli/sdk/merge";
import type { MergeDecisionReceipt, MergePreferredSide } from "@unbrained/pm-cli/sdk/merge";
import {
  getActiveExtensionRegistrations,
  collectRegisteredItemFieldNames,
  certifyCompleteListResult, findSimilarItems, inspectCompleteListResult,
  readSettings, SETTINGS_DEFAULTS, resolveItemTypeRegistry, resolveRuntimeStatusRegistry,
  statusIsTerminal, normalizeStatusInput, indexBlockedByIds, resolveItemBlockers,
  isExternalDependencyReference, isExternalDependencySourceKind,
  estimatePmOutputTokens, PmClient, type RuntimeStatusRegistry,
} from "@unbrained/pm-cli/sdk";

export type { SimilarItemMatch } from "@unbrained/pm-cli/sdk";
export type {
  DuplicateCluster,
  SecretGuardFinding,
  StorageIntegrityScanResult,
  StaleInProgressScan,
} from "@unbrained/pm-cli/sdk/governance";
export type { MergeDecisionReceipt, MergePreferredSide } from "@unbrained/pm-cli/sdk/merge";

/**
 * The contract a merge receipt used to settle scalar conflicts.
 *
 * Derived from the receipt rather than re-declared as a literal union: the SDK
 * repeats this union inline in several of its own declarations without
 * exporting a name for it, and deriving keeps this in step with the SDK if a
 * third contract is ever added.
 */
export type MergeConflictResolution = MergeDecisionReceipt["conflict_resolution"];

const PM_CLI_ENTRY = fileURLToPath(new URL("./dist/cli.js", import.meta.resolve("@unbrained/pm-cli/package.json")));
const PM_PATH_OPTION = "--pm-path";
const SAFE_PM_ID = /^[a-zA-Z0-9._-]+$/;

/**
 * Process exit codes pm-brief uses, named so a thrown {@link CommandError} can
 * distinguish a usage mistake from any other failure instead of collapsing both
 * to a generic 1.
 *
 * `USAGE` is 2 by the long-standing POSIX shell convention for a usage error,
 * which is what shell scripts wrapping this CLI special-case. It is **not**
 * Node's own value: Node exits **9** for an unrecognised command-line option and
 * leaves 2 unused, so do not read this constant as mirroring the runtime.
 */
export const EXIT_CODE = {
  GENERIC_FAILURE: 1,
  USAGE: 2,
} as const;

/**
 * Error carrying the process exit code its throw site intended, so a command can
 * fail from deep inside its logic and let the single top-level handler translate
 * the caught error into `process.exit(code)` instead of every call site exiting
 * itself.
 *
 * Thrown for recoverable, user-facing failures (a bad flag, a missing git ref, a
 * pm JSON payload that will not parse); programming errors propagate as ordinary
 * exceptions.
 */
export class CommandError extends Error {
  /** {@link EXIT_CODE} value the top-level handler passes to `process.exit`. */
  exitCode: number;
  constructor(message: string, exitCode: number = EXIT_CODE.GENERIC_FAILURE) {
    super(message);
    this.name = "CommandError";
    this.exitCode = exitCode;
  }
}

/**
 * One row from the pm tracker as canonical `pm list --all` returns it,
 * typed loosely on purpose.
 *
 * The tracker is the source of truth for which fields exist, and different pm
 * versions emit both a canonical name and a legacy alias for the same concept
 * (`dependencies`/`deps`, `blockedBy`/`blocked_by`). This interface models that
 * union with every field optional except `id`, and carries an index signature so
 * a field the type does not name flows through unmolested rather than failing
 * the parse; callers that need a specific field read it defensively.
 */
export interface PmItem {
  id: string;
  title?: string;
  type?: string;
  status?: string;
  priority?: number;
  assignee?: string;
  tags?: string[];
  body?: string;
  description?: string;
  parent?: string;
  sprint?: string;
  release?: string;
  deadline?: string;
  created_at?: string;
  updated_at?: string;
  closed_at?: string;
  deps?: unknown;
  dependencies?: unknown;
  blocked_by?: unknown;
  blockedBy?: unknown;
  docs?: unknown;
  files?: unknown;
  [key: string]: unknown;
}

/** Renderings whose complete UTF-8 byte estimate can be budgeted by buildBrief. */
export type BriefFormat = "json" | "markdown" | "prompt" | "slack";

/** Selection and rendering controls for a brief whose output must fit the requested ceiling. */
export interface BriefOptions {
  /** Workspace lifecycle roles; omitted library calls use the SDK core defaults. */
  statusRegistry?: RuntimeStatusRegistry;
  /** Rendering to budget, including whitespace and disclosure (default: json). */
  format?: BriefFormat;
  tokenBudget?: number;
  dependencyOrder?: boolean;
  focusIds?: string[];
  focusTypes?: string[];
  statuses?: string[];
  assignee?: string;
  includeClosed?: boolean;
  includeHistory?: boolean;
  historyLimit?: number;
  staleDays?: number;
  completedDays?: number;
  nextCount?: number;
  generatedAt?: string;
  pmRoot?: string;
  /** Portable workspace label for output, separate from the path used for tracker reads. */
  workspace?: string;
  pmVersion?: string;
  /**
   * Canonical ranked item ids from `pm next` (recommended → ready → blocked).
   * When present, `next`/`brief next` order candidates by this list so both
   * commands agree with `pm next` on the top-ranked item; the local evidence
   * scorer is still computed for `--explain` breakdowns and is used as the
   * deterministic tiebreak for any candidate `pm next` did not rank.
   */
  nextOrder?: string[];
  /** Pre-collected governance findings from sdk/governance scanners; when omitted the brief carries no governance section. */
  governance?: GovernanceSummary;
  /** Pre-collected pending merge-decision receipts; when omitted or empty the brief carries no merge-decisions section. */
  mergeDecisions?: MergeDecisionsSummary;
}

/** One tracker item reduced to what the brief shows. `rankingScore`, `confidence` and
 * `rankingReasons` come from the local evidence scorer, `whyNow` is the one-line reason
 * the item is (or is not) worth starting now, and `tokenCostEstimate` is the budget of
 * the item's compacted context, used to fit the brief into its token budget. */
export interface BriefItem {
  id: string;
  title: string;
  type: string;
  status: string;
  priority?: number;
  assignee?: string;
  tags: string[];
  whyNow: string;
  rankingScore: number;
  confidence: number;
  rankingReasons: string[];
  requiredContext: string[];
  dependencyIds: string[];
  dependentIds: string[];
  tokenCostEstimate: number;
  /**
   * True when this item has a pending merge-decision receipt in this clone — a
   * peer agent's scalar edit was discarded by the field-aware merge driver and
   * is not yet represented in committed history, so the item's context is
   * compromised. Rendered as an inline `\u26a0 merge` marker.
   */
  mergeCompromised?: boolean;
}

/** The contributions that add up to a `rankingScore`, one per signal, so an
 * explanation can show why an item ranked where it did. */
export interface NextItemScoreBreakdown {
  total: number;
  priority: number;
  blocked: number;
  dependencies: number;
  dependents: number;
  active: number;
  stale: number;
  linkedEvidence: number;
  release: number;
  deadline: number;
}

/** One ranked candidate of `brief next --explain`: its position, the item, the breakdown of
 * its score and how many of its dependencies and dependents are active. */
export interface NextItemExplanation {
  rank: number;
  item: BriefItem;
  score: NextItemScoreBreakdown;
  activeDependencies: number;
  activeDependents: number;
}

/** A blocking relationship the brief lists. `title` and `status` belong to the blocking
 * item and are absent when that item is external or was not found in the workspace. */
export interface BriefBlocker {
  itemId: string;
  blockedBy: string;
  kind: string;
  title?: string;
  status?: string;
}

/** A reason an open item may trip up a handoff: a visible dependency, a deadline that
 * passed, a blocked status (with the blocker's own words as `note`) or stale context. The
 * brief lists what may have gone unnoticed first, intentional blocks next, mere age last. */
export interface BriefRisk {
  itemId: string;
  severity: "low" | "medium" | "high";
  reason: string;
  /** Words of a person from the tracker, such as why the item is blocked. Only internal readers get them. */
  note?: string;
}

/** An item whose context has not been updated for `daysStale` days. The brief turns each
 * finding into a suggested `pm append` that refreshes the context. */
export interface StaleContextFinding {
  itemId: string;
  title: string;
  updatedAt?: string;
  daysStale: number;
}

/** One recorded tracker event, shown in the recent-activity section that is read from the
 * item histories only while `--include-history` is set. */
export interface BriefActivity {
  timestamp: string;
  author?: string;
  operation: string;
  itemId?: string;
  message?: string;
}

/** One item closed inside the momentum window, newest first. `cycleDays` is the time from
 * creation to close in days and is absent when the creation time is unknown or later than the
 * close. */
export interface MomentumClose {
  id: string;
  title: string;
  type: string;
  closedAt: string;
  cycleDays?: number;
}

/** Cycle-time statistics in days over the closed items that have a cycle time. The sample size
 * tells how much the median and the 90th percentile are worth. */
export interface MomentumCycleTime {
  sampleSize: number;
  medianDays: number;
  p90Days: number;
}

/** What closed in the last `windowDays`: how many items, split by type, and how many per day.
 * `cycleTime` is present only when at least one closed item has a cycle time, and `recent`
 * holds at most five closes. */
export interface MomentumSummary {
  windowDays: number;
  closedCount: number;
  byType: Record<string, number>;
  throughputPerDay: number;
  cycleTime?: MomentumCycleTime;
  recent: MomentumClose[];
}

/** A pm command the brief suggests for an item: refresh its stale context or inspect a
 * relationship before changing code. Both need a person's own words or judgment, so
 * `safeToAutoApply` is never true. */
export interface RecommendedPmUpdate {
  itemId: string;
  command: string;
  reason: string;
  safeToAutoApply: boolean;
}

/** A one-line observation for the reader: a `warning` when something could mislead them,
 * `info` otherwise, with the action that resolves it when there is one. */
export interface BriefInsight {
  level: "info" | "warning";
  message: string;
  suggestion?: string;
}

/** Counts removed from each selected section, with commands to recover full context. */
export interface BriefOmissions {
  sections: Record<string, number>;
  shortenedFields: boolean;
  retrieve: string;
}

/** The whole brief as the commands return and render it: focus, next, blockers, risks, stale
 * context, momentum, decisions, recent activity when requested, suggested updates and
 * insights. `budget` records whether the content had to be compacted to fit, and
 * `omissions` what that removed. */
export interface AgentBrief {
  /** Present after budget compaction; counts refer to section entries, not unique items. */
  omissions?: BriefOmissions;
  generatedAt: string;
  workspace: {
    root: string;
    pmVersion: string;
    itemCount: number;
  };
  budget: {
    requestedTokens: number;
    estimatedTokens: number;
    truncated: boolean;
  };
  focus: BriefItem[];
  next: BriefItem[];
  blockers: BriefBlocker[];
  risks: BriefRisk[];
  staleContext: StaleContextFinding[];
  momentum: MomentumSummary;
  recentActivity?: BriefActivity[];
  decisionsNeeded: BriefItem[];
  recommendedPmUpdates: RecommendedPmUpdate[];
  insights?: BriefInsight[];
  /** Governance findings from sdk/governance scanners; present when the brief collected them. */
  governance?: GovernanceSummary;
  /** Pending merge-decision receipts; present only when there is at least one pending receipt. */
  mergeDecisions?: MergeDecisionsSummary;
}

// ---------------------------------------------------------------------------
// Merge decisions — pending field-aware merge receipts surfaced in the brief
// ---------------------------------------------------------------------------

/**
 * One scalar conflict recorded by the field-aware merge driver, kept compact for
 * the brief. The discarded value is collapsed to one line and length-capped so a
 * multi-kilobyte description cannot blow the token budget.
 */
export interface MergeDecisionConflict {
  /** Metadata field name (or `body`) that collided between the two branches. */
  field: string;
  /** Value the merge discarded, collapsed to one line and truncated for display. */
  discarded: string;
}

/** One pending merge-decision receipt surfaced in the brief. */
export interface MergeDecisionEntry {
  /** Clone-local receipt identity (opaque). */
  receiptId: string;
  /** Item whose merge produced the receipt. */
  itemId: string;
  /** Item path with one matched layer of surrounding quotes stripped (upstream #771). */
  itemPath: string;
  /**
   * Side the caller requested for scalar conflicts, when a side decided them.
   *
   * Absent when `conflictResolution` is `stable_value_order`: that contract
   * picks a value by a deterministic ordering rather than by branch, so naming
   * a side would misreport how the conflict was settled.
   */
  preferred?: MergePreferredSide;
  /** Contract the driver used to settle scalar conflicts, which decides whether `preferred` is meaningful. */
  conflictResolution: MergeConflictResolution;
  /** Scalar conflicts, each with its discarded value truncated for display. */
  conflicts: MergeDecisionConflict[];
}

/** Pending merge-decision receipts attached to the brief; omitted when there are none. */
export interface MergeDecisionsSummary {
  /** Total pending receipts found in this clone. */
  pendingCount: number;
  /**
   * Ids of EVERY item with a pending receipt, in first-seen receipt order, computed
   * from all pending receipts before any display cap is applied. This is the
   * correctness set behind the `⚠ merge ` item markers: bare ids are token-cheap,
   * so unlike `receipts` this list is NEVER capped — capping it once let items past
   * {@link MERGE_DECISION_MAX_RECEIPTS} render with no warning marker even though a
   * merge had discarded their scalar context.
   */
  compromisedItemIds: string[];
  /**
   * Per-receipt compact entries, capped at {@link MERGE_DECISION_MAX_RECEIPTS} for
   * the token budget. RENDERING ONLY — never derive the compromised-id set from
   * this list; use {@link MergeDecisionsSummary.compromisedItemIds} instead.
   */
  receipts: MergeDecisionEntry[];
}


/** One duplicate cluster found by `findDuplicateClusters`, with an actionable remediation command. */
export interface GovernanceDuplicateCluster {
  /** Stable cluster key from the SDK (derived from the lexically first item id). */
  clusterId: string;
  /** Member items with the fields a brief needs: all of a small cluster, ordered by id, or the oldest ones of a large cluster. */
  items: Array<{ id: string; title: string; status: string; type: string }>;
  /** Number of items in the cluster, when `items` names only a part of them. */
  itemsTotal?: number;
  /** Strongest pair score in the cluster on the 0..1 scale. */
  maxScore: number;
  /** Strongest deterministic match signal (`exact_title`, `issue_code`, or `title_token_jaccard`). */
  reason: "exact_title" | "issue_code" | "title_token_jaccard";
  /** Advisory remediation command string; never executed by the brief. */
  remediation: string;
}

/** One stale unclaimed in-progress item found by `scanStaleInProgressItems`. */
export interface GovernanceStaleItem {
  /** Stable item identifier. */
  id: string;
  /** ISO timestamp of the most recent recorded activity. */
  lastActivityAt: string;
  /** Whole hours elapsed at scan time. */
  ageHours: number;
  /** Advisory remediation command string. */
  remediation: string;
}

/** One storage-integrity finding from `scanStorageIntegrity`, classified by kind. */
export interface GovernanceStorageFinding {
  /** Finding category derived from the SDK scan result. */
  kind:
    | "unreadable_item_file"
    | "duplicate_item_id"
    | "history_conflict_marker"
    | "history_unparseable"
    | "resurrected_item"
    | "unparseable_config";
  /** Item id when the finding is item-scoped; undefined for config findings. */
  id?: string;
  /** Tracker-relative path of the affected file. */
  path: string;
  /** Human-readable detail (conflict marker text, parse failure reason, etc.). */
  detail: string;
  /** Advisory remediation command string. */
  remediation: string;
}

/** One credential-shaped match from `scanMutationSecrets`. The secret value is NEVER included. */
export interface GovernanceSecretFinding {
  /** Item whose text contained the match. */
  itemId: string;
  /** Object path of the match (e.g. `$.description`), mapped to a field name for display. */
  field: string;
  /** Stable detector identifier (`github_token`, `npm_token`, `slack_token`, `private_key`, `aws_access_key`, `high_entropy_assignment`). */
  rule: SecretGuardFinding["rule"];
  /** Advisory remediation command string. */
  remediation: string;
}

/** Token-budgeted governance findings attached to the brief. */
export interface GovernanceSummary {
  /** Duplicate clusters, capped for the budget; see `duplicateClustersTotal` for the real count. */
  duplicateClusters: GovernanceDuplicateCluster[];
  /** Total duplicate clusters found before budget truncation. */
  duplicateClustersTotal: number;
  /** Stale in-progress items, capped for the budget. */
  staleInProgress: GovernanceStaleItem[];
  /** Total stale in-progress items before budget truncation. */
  staleInProgressTotal: number;
  /** Storage-integrity findings, capped for the budget. */
  storageFindings: GovernanceStorageFinding[];
  /** Total storage-integrity findings before budget truncation. */
  storageFindingsTotal: number;
  /** Credential-shaped matches (item id + field + rule only, never the value), capped for the budget. */
  secretFindings: GovernanceSecretFinding[];
  /** Total secret findings before budget truncation. */
  secretFindingsTotal: number;
  /** Effective similarity threshold applied to the duplicate scan. */
  threshold: number;
  /** Effective stale-in-progress threshold in hours. */
  staleThresholdHours: number;
  /** ISO timestamp the governance summary was generated. */
  generatedAt: string;
  /** Checks that did not run or covered only a part, in words. Without them, no finding would look like a clean project. */
  notChecked?: string[];
}

/** One recorded tracker event as the delta reads it: when, by whom and which operation, with
 * the JSON patch it applied when one was recorded and the hashes around it. */
export interface DeltaActivityEntry {
  ts: string;
  author?: string;
  op: string;
  id: string;
  patch?: Array<{
    op: "add" | "replace" | "remove";
    path: string;
    value?: unknown;
  }>;
  before_hash?: string;
  after_hash?: string;
  message?: string;
}

/** What changed on one item inside the delta window, as flags and counts rather than diffs.
 * `changeRank` orders the items for display: created first, then closed or canceled, reopened,
 * a status or priority change, everything else last. */
export interface DeltaItemChange {
  id: string;
  title: string;
  type: string;
  currentStatus?: string;
  currentPriority?: number;
  created: boolean;
  closed: boolean;
  canceled: boolean;
  reopened: boolean;
  closeReason?: string;
  statusTransition?: { from?: string; to: string };
  statusLabel?: string;
  priorityChange?: { from?: string; to: number };
  retitled: boolean;
  reassigned?: { to: string };
  depsAdded: number;
  depsRemoved: number;
  notesAdded: number;
  commentsAdded: number;
  eventCount: number;
  firstTs: string;
  lastTs: string;
  changeRank: number;
}

/** The delta of a workspace between two points in time: totals over all items, the change of
 * each item, and how much was cut when the output did not fit its budget. */
export interface DeltaSummary {
  since: string;
  until?: string;
  author?: string;
  generatedAt: string;
  workspace: string;
  pmVersion: string;
  totals: {
    itemsChanged: number;
    events: number;
    created: number;
    closed: number;
    canceled: number;
    reopened: number;
    statusChanged: number;
    reprioritized: number;
    retitled: number;
    reassigned: number;
    depsAdded: number;
    depsRemoved: number;
    notes: number;
    comments: number;
  };
  items: DeltaItemChange[];
  truncated?: boolean;
  omittedItems?: number;
  budget?: { requestedTokens: number; estimatedTokens: number };
}

interface Relationship {
  from: string;
  to: string;
  kind: string;
  source_kind?: string;
  external?: boolean;
}

interface RankedCandidate {
  item: PmItem;
  rank: RankEvidence;
  score: NextItemScoreBreakdown;
  activeDependencies: number;
  activeDependents: number;
}

interface FocusSelection {
  items: PmItem[];
  missingIds: string[];
  closedExcludedIds: string[];
}

interface RankEvidence {
  score: number;
  confidence: number;
  reasons: string[];
  blocked: boolean;
  activeDependencies: number;
  activeDependents: number;
}

interface RenderedCommandResult {
  pmBriefRendered: true;
  output: string;
}

/** Compare code units so event timestamps and opaque keys have a stable ordering. */
function compareText(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

function text(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

/** Command paths whose pre-rendered documents the output service owns. */
const BRIEF_COMMANDS = ["brief", "brief prompt", "brief next", "brief stale", "brief momentum", "brief since", "brief diverge", "brief duplicates", "brief governance"];

/** Detect canonical controls in either the CLI globals or SDK options. */
function hostReadOutputControlsRequested(
  options: Record<string, unknown>,
  global: CommandHandlerContext["global"],
): boolean {
  return ["outputInclude", "outputLimit", "outputBudget", "outputFormat", "outputSession", "outputCursor", "outputRowContract"]
    .some((key) => options[key] !== undefined || global?.[key as keyof typeof global] !== undefined);
}

/** Return structured rows for host controls, retaining ordinary document output. */
function readOutputAwareResult(
  ctx: CommandHandlerContext,
  structured: object,
  rendered: object,
): object {
  if (hostReadOutputControlsRequested(ctx.options, ctx.global)) return structured;
  if (ctx.options.output !== undefined) {
    const fileResult: Record<string, unknown> = { ...structured, ...rendered };
    // Row collections override compact counts; receipt scalars keep their explicit defaults.
    for (const [key, value] of Object.entries(structured)) {
      if (Array.isArray(value)) fileResult[key] = value;
    }
    return { ...fileResult, pmBriefFileSummary: true, pmBriefFileSummaryData: rendered };
  }
  return { ...structured, ...rendered };
}

/** Reject output controls on the file-writing variant before any file is written. */
function validateReadOnlyOutput(ctx: CommandHandlerContext): void {
  if (ctx.options.output !== undefined && hostReadOutputControlsRequested(ctx.options, ctx.global)) {
    throw new CommandError("Universal output controls cannot be combined with --output; request structured stdout instead.", EXIT_CODE.USAGE);
  }
}

/** Wrap a document whose renderer already supplies the final newline. */
function renderedCommandResult(output: string): RenderedCommandResult {
  return { pmBriefRendered: true, output };
}

/** Determine whether an unknown command result carries valid pre-rendered pm-brief output. */
function isRenderedCommandResult(value: unknown): value is RenderedCommandResult {
  return (
    typeof value === "object" &&
    value !== null &&
    "pmBriefRendered" in value &&
    (value as Partial<RenderedCommandResult>).pmBriefRendered === true &&
    "output" in value &&
    typeof (value as Partial<RenderedCommandResult>).output === "string"
  );
}

/** Preserve owned documents as raw output and decline structured host-controlled results. */
function renderCommandResultService(context: ServiceOverrideContext): string | { handled: false } {
  const payload = context.payload as { result?: unknown; format?: unknown } | undefined;
  const result = payload?.result;
  if (context.command !== undefined && BRIEF_COMMANDS.includes(context.command) && typeof result === "object" && result !== null && "pmBriefFileSummary" in result && result.pmBriefFileSummary === true) {
    const summary = (result as { pmBriefFileSummary: true; pmBriefFileSummaryData: Record<string, unknown> }).pmBriefFileSummaryData;
    return payload?.format === "json" ? `${JSON.stringify(summary, null, 2)}\n`
      : `${Object.entries(summary).map(([key, value]) => `${key}: ${JSON.stringify(value)}`).join("\n")}\n`;
  }
  return context.command !== undefined && BRIEF_COMMANDS.includes(context.command) && isRenderedCommandResult(result)
    ? result.output : { handled: false };
}

function asArray(value: unknown): string[] {
  if (Array.isArray(value)) return value.flatMap(asArray);
  if (typeof value !== "string") return [];
  return value.split(",").map((entry) => entry.trim()).filter(Boolean);
}

/** Separate explicit item IDs from type selectors used by brief focus flags. */
function parseFocus(values: string[]): { focusIds: string[]; focusTypes: string[] } {
  const focusIds: string[] = [];
  const focusTypes: string[] = [];
  for (const value of values) {
    const match = /^type\s*:\s*(.+)$/i.exec(value);
    if (match) {
      focusTypes.push(match[1].trim());
    } else {
      focusIds.push(value);
    }
  }
  return { focusIds, focusTypes };
}

function readBool(options: Record<string, unknown>, ...keys: string[]): boolean {
  return keys.some((key) => options[key] === true || options[key] === "true" || options[key] === "1");
}

/**
 * Resolve the effective output format for a brief command.
 *
 * `--json` is a host-owned global: the CLI consumes it into `ctx.global`, never
 * into `ctx.options`. Reading it from `options` therefore silently never matched,
 * so `pm brief --json` returned markdown and `pm brief --json | jq .` failed on a
 * parse error rather than producing the documented JSON. An explicit `--format`
 * still wins, so `--format markdown --json` stays markdown by the author's
 * intent; `options` is consulted as a fallback for direct handler callers in
 * tests.
 */
function resolveBriefFormat(
  options: Record<string, unknown>,
  global: { json?: boolean } | undefined,
  fallback: string,
): string {
  const explicit = readString(options, "format");
  if (explicit) return explicit.toLowerCase();
  const wantsJson = global?.json === true || readBool(options, "json");
  return wantsJson ? "json" : fallback;
}

/** Validate read-only output controls and return the handler's option bag. */
function readCommandOptions(ctx: CommandHandlerContext): Record<string, unknown> {
  validateReadOnlyOutput(ctx);
  return ctx.options;
}

/** Resolve a host-aware format and preserve the command-specific usage error. */
function readCommandFormat<T extends string>(
  options: Record<string, unknown>, global: CommandHandlerContext["global"] | undefined, fallback: string,
  allowed: readonly T[], usage: string,
): T {
  const format = resolveBriefFormat(options, global, fallback);
  const selected = allowed.find(candidate => candidate === format);
  if (selected === undefined) throw new CommandError(usage, EXIT_CODE.USAGE);
  return selected;
}

/** Preserve the standalone governance reports' local-only JSON flag and format list. */
function readGovernanceFormat(options: Record<string, unknown>): string {
  return readCommandFormat(options, undefined, "text", ["text", "json", "markdown"], "--format must be text, json, or markdown");
}

/** Serialize a document with the indentation and final newline used by brief commands. */
function jsonDocument(payload: object): string {
  return `${JSON.stringify(payload, null, 2)}\n`;
}

/** Read a trimmed nonempty string from the first populated option spelling. */
function readString(options: Record<string, unknown>, ...keys: string[]): string | undefined {
  for (const key of keys) {
    const value = options[key];
    if (typeof value === "string" && value.trim()) return value.trim();
  }
  return undefined;
}

/** Read the first populated integer option, retaining each bound's original usage message. */
function readBoundedInt(options: Record<string, unknown>, keys: string[], fallback: number, minimum: 0 | 1): number {
  for (const key of keys) {
    const value = options[key];
    if (value === undefined || value === null || value === "") continue;
    const parsed = Number.parseInt(String(value), 10);
    if (!Number.isFinite(parsed) || parsed < minimum) {
      const expected = minimum === 0 ? "zero or a positive integer" : "a positive integer";
      throw new CommandError(`--${key} must be ${expected}`, EXIT_CODE.USAGE);
    }
    return parsed;
  }
  return fallback;
}

/** Read a positive integer option. */
function readInt(options: Record<string, unknown>, keys: string[], fallback: number): number {
  return readBoundedInt(options, keys, fallback, 1);
}

/** Read a nonnegative integer option. */
function readNonNegativeInt(options: Record<string, unknown>, keys: string[], fallback: number): number {
  return readBoundedInt(options, keys, fallback, 0);
}

/** Parse the common text-or-JSON format accepted by focused read commands. */
function readCompactFormat(ctx: CommandHandlerContext, options: Record<string, unknown>): string {
  return readCommandFormat(options, ctx.global, "text", ["text", "json"], "--format must be text or json");
}

/** Parse the four formats supported by both history reports. */
function readHistoryFormat(ctx: CommandHandlerContext, options: Record<string, unknown>): string {
  return readCommandFormat(options, ctx.global, "markdown", ["markdown", "text", "json", "slack"], "--format must be markdown, text, json, or slack");
}

/** Read the format and the shared similarity threshold for the governance reports. */
function readGovernanceOptions(ctx: CommandHandlerContext) {
  const options = readCommandOptions(ctx);
  const format = readGovernanceFormat(options);
  const threshold = parseDuplicateThreshold(readString(options, "threshold"), 0.6);
  return { options, format, threshold };
}

function statusOf(item: PmItem): string {
  return text(item.status) || "unknown";
}

function typeOf(item: PmItem): string {
  return text(item.type) || "Item";
}

function titleOf(item: PmItem): string {
  return text(item.title) || "(untitled)";
}

const DEFAULT_STATUS_REGISTRY = resolveRuntimeStatusRegistry(SETTINGS_DEFAULTS.schema);

/** Classify lifecycle state using the workspace registry and SDK alias normalization. */
function isClosed(item: PmItem, registry = DEFAULT_STATUS_REGISTRY): boolean {
  return isClosedStatus(statusOf(item), registry);
}

/** Tell whether the status itself says that work waits, as `pm next` does; dependencies are a separate matter. */
function isBlockedByStatus(item: PmItem, registry = DEFAULT_STATUS_REGISTRY): boolean {
  return registry.blocked_statuses.has(normalizeLifecycleStatus(statusOf(item), registry));
}

/** Apply SDK terminal roles to a status, including configured aliases. */
function isClosedStatus(status: string, registry = DEFAULT_STATUS_REGISTRY): boolean {
  return statusIsTerminal(normalizeLifecycleStatus(status, registry), registry);
}

/** Preserve legacy done only when the workspace has not assigned it its own role. */
function normalizeLifecycleStatus(status: string, registry: RuntimeStatusRegistry): string {
  return normalizeStatusInput(status, registry) ?? (status.trim().toLowerCase() === "done" ? registry.close_status : status);
}

/** Resolve workspace lifecycle roles once at a command boundary. */
async function readStatusRegistry(pmRoot: string): Promise<RuntimeStatusRegistry> {
  return resolveRuntimeStatusRegistry((await readSettings(pmRoot)).schema);
}

/** Normalize string, array, and object relationship values into item IDs. */
function parseRelationshipValue(value: unknown, fallbackKind: string): Array<{ to: string; kind: string; source_kind?: string }> {
  if (!value) return [];
  if (typeof value === "string") return asArray(value).map((to) => ({ to, kind: fallbackKind }));
  if (Array.isArray(value)) return value.flatMap((entry) => parseRelationshipValue(entry, fallbackKind));
  if (typeof value === "object") {
    const record = value as Record<string, unknown>;
    const to = text(record.id) || text(record.to) || text(record.target) || text(record.target_id) || text(record.item_id);
    if (!to) return [];
    return [{ to, kind: text(record.kind) || text(record.type) || fallbackKind, ...(text(record.source_kind) ? { source_kind: text(record.source_kind) } : {}) }];
  }
  return [];
}

/** Collect dependency relationships from item metadata for ranking and blocker summaries. */
export function extractRelationships(item: PmItem): Relationship[] {
  const rels = [
    ...parseRelationshipValue(item.deps, "depends_on"),
    ...parseRelationshipValue(item.dependencies, "depends_on"),
    ...parseRelationshipValue(item.blocked_by, "blocked_by"),
    ...parseRelationshipValue(item.blockedBy, "blocked_by"),
  ].filter((rel) => rel.to && (rel.to !== item.id || isExternalRelationship(rel) || isBlockingRelationship(rel) || rel.kind === "blocks")).map((rel) => ({ from: item.id, ...rel }));
  // pm's `update --blocked-by <id>` denormalizes the edge into BOTH item.dependencies
  // (a blocked_by-kind object) AND item.blocked_by (a string), so the same edge is
  // parsed twice. Include provenance in the identity so an external reference
  // never hides a local edge with the same ID. Only duplicate identities collapse;
  // edges stored once retain their context.
  const seen = new Set<string>();
  return rels.filter((rel) => {
    const key = JSON.stringify([rel.from, rel.to, rel.kind, isExternalRelationship(rel)]);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function estimateTokens(value: unknown): number {
  // Delta/divergence retain the stricter JSON-string bound, including escaping.
  return Math.max(1, estimatePmOutputTokens(Buffer.byteLength(JSON.stringify(value), "utf8")));
}

function itemUpdatedAt(item: PmItem): string {
  return text(item.updated_at) || text(item.created_at);
}

/** Calculate whole elapsed days from a valid timestamp, returning zero for invalid dates. */
function ageDays(item: PmItem, now: Date): number {
  const raw = itemUpdatedAt(item);
  if (!raw) return 0;
  const time = Date.parse(raw);
  if (!Number.isFinite(time)) return 0;
  return Math.max(0, Math.floor((now.getTime() - time) / 86_400_000));
}

/** Extract linked context paths from metadata without inventing absent links. */
function objectLinkPaths(value: unknown): string[] {
  if (!value) return [];
  if (typeof value === "string") return asArray(value);
  if (Array.isArray(value)) return value.flatMap(objectLinkPaths);
  if (typeof value === "object") {
    const record = value as Record<string, unknown>;
    const path = text(record.path) || text(record.url) || text(record.href) || text(record.id);
    return path ? [path] : [];
  }
  return [];
}

function linksFor(item: PmItem): string[] {
  return uniqueStrings([...objectLinkPaths(item.docs), ...objectLinkPaths(item.files)]).slice(0, 6);
}

function uniqueStrings(values: string[]): string[] {
  return [...new Set(values)];
}

function isBlockingRelationship(rel: Pick<Relationship, "kind">): boolean {
  return rel.kind === "blocked_by" || rel.kind === "depends_on";
}

/** Keep external targets distinct from local IDs in every relationship projection. */
function isExternalRelationship(rel: { to: string; source_kind?: string; external?: boolean }): boolean {
  return rel.external === true || isExternalDependencyReference(rel.to) || isExternalDependencySourceKind(rel.source_kind);
}

/** Adapt legacy relationship aliases to the SDK, then retain canonical blocker orientation and unresolved targets. */
function blockerRelationships(items: PmItem[], registry = DEFAULT_STATUS_REGISTRY): Relationship[] {
  const corpus = items.map((item) => ({
    id: item.id, title: titleOf(item), description: "", type: typeOf(item),
    status: normalizeLifecycleStatus(statusOf(item), registry), priority: 2, tags: [], created_at: "", updated_at: itemUpdatedAt(item),
    dependencies: extractRelationships(item).map((rel) => ({
      id: rel.to, kind: rel.kind === "depends_on" ? "blocked_by" : rel.kind, source_kind: rel.source_kind,
    })),
  } satisfies ItemMetadata));
  const byId = new Map(corpus.map((item) => [item.id.trim().toLowerCase(), item]));
  // The pinned SDK reverse index drops provenance. Only local reverse edges
  // belong in that index; direct blockers retain their original metadata below.
  const blockers = indexBlockedByIds(corpus.map((item) => ({ ...item,
    dependencies: item.dependencies.filter((dep) => dep.kind === "blocks" &&
      !isExternalRelationship({ to: dep.id, source_kind: dep.source_kind })),
  })));
  return corpus.flatMap((item) => {
    const dependencies = [...item.dependencies, ...(blockers.get(item.id.trim().toLowerCase()) ?? []).map((id) => ({ id, kind: "blocked_by", source_kind: undefined }))];
    // Resolve namespaces independently: the pinned SDK otherwise marks both
    // local and external references external when they share a target ID.
    return [false, true].flatMap((external) => resolveItemBlockers({ updated_at: item.updated_at,
      dependencies: dependencies.filter((dep) => isExternalRelationship({ to: dep.id, source_kind: dep.source_kind }) === external),
    }, byId, registry).filter((blocker) => !blocker.resolved).map((blocker) => ({
      from: item.id, to: blocker.id, kind: "blocked_by", external: blocker.external,
    })));
  });
}

function activeItemIds(items: PmItem[], registry = DEFAULT_STATUS_REGISTRY): Set<string> {
  return new Set(items.filter((item) => !isClosed(item, registry)).map((item) => item.id));
}

/** Weight approaching deadlines in the next-work ranking against the supplied clock. */
function deadlineScore(item: PmItem, now: Date): { score: number; reason?: string } {
  if (!item.deadline) return { score: 0 };
  const deadlineTime = Date.parse(item.deadline);
  if (!Number.isFinite(deadlineTime)) return { score: 0 };
  const msUntilDeadline = deadlineTime - now.getTime();
  const daysUntilDeadline = msUntilDeadline < 0 ? Math.floor(msUntilDeadline / 86_400_000) : Math.ceil(msUntilDeadline / 86_400_000);
  if (daysUntilDeadline < 0) {
    return { score: 25, reason: `deadline_overdue:${Math.abs(daysUntilDeadline)}d` };
  }
  if (daysUntilDeadline <= 14) {
    return { score: 20 - daysUntilDeadline, reason: `deadline_soon:${daysUntilDeadline}d` };
  }
  return { score: 0 };
}

/** Combine priority, dependency, staleness, and context evidence into a work ranking. */
function rankItem(item: PmItem, rels: Relationship[], activeIds: Set<string>, now: Date): RankEvidence {
  const reasons: string[] = [];
  let score = 0;
  const priority = typeof item.priority === "number" ? item.priority : 5;
  const priorityScore = Math.max(0, 100 - priority * 15);
  score += priorityScore;
  reasons.push(`priority:${priority}`);

  const deps = activeDependencyCount(item, rels);
  const fanout = activeDependentCount(item, rels, activeIds);
  const blocked = deps > 0;
  if (blocked) {
    score -= 80;
    reasons.push(`blocked_by_active_dependency:${deps}`);
  } else {
    score += 45;
    reasons.push("unblocked");
  }
  if (deps > 0) {
    score -= deps * 20;
    reasons.push(`active_dependencies:${deps}`);
  }
  if (fanout > 0) {
    score += fanout * 8;
    reasons.push(`unblocks_dependents:${fanout}`);
  }

  const status = statusOf(item).toLowerCase();
  if (status === "in_progress") {
    score += 20;
    reasons.push("already_in_progress");
  }

  const stale = ageDays(item, now);
  if (stale > 0) {
    score += Math.min(stale, 30) * 1.5;
    reasons.push(`stale_days:${stale}`);
  }

  const links = linksFor(item).length;
  if (links > 0) {
    score += Math.min(links, 4) * 6;
    reasons.push(`linked_evidence:${links}`);
  }

  if (text(item.release)) {
    score += 10;
    reasons.push(`release:${text(item.release)}`);
  }
  const deadline = deadlineScore(item, now);
  if (deadline.reason) {
    score += deadline.score;
    reasons.push(deadline.reason);
  }

  // Baseline 35 means "some pm metadata exists"; reasons, links, and timestamps raise confidence.
  const confidence = Math.max(15, Math.min(100, 35 + reasons.length * 8 + Math.min(links, 4) * 5 + (itemUpdatedAt(item) ? 8 : 0)));
  return { score: Math.round(score), confidence, reasons, blocked, activeDependencies: deps, activeDependents: fanout };
}

/** Project ranked tracker metadata into the compact agent-facing brief item. */
function toBriefItem(item: PmItem, rels: Relationship[], allItems: PmItem[], now: Date, activeIds: Set<string>, rankOverride?: RankEvidence): BriefItem {
  const contextRelationships = [...allItems.flatMap(extractRelationships).map((rel) =>
    rel.kind === "blocks" && !isExternalRelationship(rel) ? { ...rel, from: rel.to, to: rel.from, kind: "blocked_by" } : rel), ...rels];
  const dependencyIds = uniqueStrings(contextRelationships.filter((rel) => rel.from === item.id).map((rel) => rel.to));
  const dependentIds = uniqueStrings(contextRelationships.filter((rel) => rel.to === item.id && !isExternalRelationship(rel)).map((rel) => rel.from));
  const stale = ageDays(item, now);
  const requiredContext = uniqueStrings([
    ...dependencyIds.map((id) => `dependency:${id}`),
    ...dependentIds.map((id) => `dependent:${id}`),
    ...linksFor(item),
  ]).slice(0, 8);
  const priority = typeof item.priority === "number" ? item.priority : undefined;
  const rank = rankOverride ?? rankItem(item, rels, activeIds, now);
  const whyNow = rank.blocked
    ? "blocked: resolve prerequisite before implementation"
    : priority !== undefined
      ? `priority ${priority}`
      : stale > 0
        ? `updated ${stale} day(s) ago`
        : "active open work";
  const compact = {
    id: item.id,
    title: titleOf(item),
    body: text(item.body) || text(item.description),
    deps: dependencyIds,
    dependents: dependentIds,
    context: requiredContext,
    visible: allItems.length,
  };
  return {
    id: item.id,
    title: titleOf(item),
    type: typeOf(item),
    status: statusOf(item),
    priority,
    assignee: text(item.assignee) || undefined,
    tags: Array.isArray(item.tags) ? item.tags.map(String) : [],
    whyNow,
    rankingScore: rank.score,
    confidence: rank.confidence,
    rankingReasons: rank.reasons,
    requiredContext,
    dependencyIds,
    dependentIds,
    tokenCostEstimate: estimateTokens(compact),
  };
}

/** Expose individual ranking contributions so callers can explain a recommendation. */
function scoreBreakdown(item: PmItem, rels: Relationship[], activeIds: Set<string>, now: Date, rank = rankItem(item, rels, activeIds, now)): NextItemScoreBreakdown {
  const priority = typeof item.priority === "number" ? item.priority : 5;
  const priorityScore = Math.max(0, 100 - priority * 15);
  const blockedScore = rank.blocked ? -80 : 45;
  const dependencyScore = rank.activeDependencies > 0 ? rank.activeDependencies * -20 : 0;
  const dependentScore = rank.activeDependents > 0 ? rank.activeDependents * 8 : 0;
  const activeBoost = statusOf(item).toLowerCase() === "in_progress" ? 20 : 0;
  const staleScore = Math.min(ageDays(item, now), 30) * 1.5;
  const linkedEvidenceScore = Math.min(linksFor(item).length, 4) * 6;
  const releaseScore = text(item.release) ? 10 : 0;
  const deadline = deadlineScore(item, now).score;
  return {
    total: rank.score,
    priority: priorityScore,
    blocked: blockedScore,
    dependencies: dependencyScore,
    dependents: dependentScore,
    active: activeBoost,
    stale: staleScore,
    linkedEvidence: linkedEvidenceScore,
    release: releaseScore,
    deadline,
  };
}

function activeDependencyCount(item: PmItem, rels: Relationship[]): number {
  return uniqueStrings(rels.filter((rel) => rel.from === item.id && isBlockingRelationship(rel)).map((rel) => JSON.stringify([rel.to, isExternalRelationship(rel)]))).length;
}

function activeDependentCount(item: PmItem, rels: Relationship[], activeIds: Set<string>): number {
  return uniqueStrings(rels.filter((rel) => rel.to === item.id && !isExternalRelationship(rel) && isBlockingRelationship(rel) && activeIds.has(rel.from)).map((rel) => rel.from)).length;
}

/** Keep active work matching the requested assignee before ranking it. Waiting work counts only when its status is asked for. */
function filterCandidates(items: PmItem[], options: BriefOptions): PmItem[] {
  const registry = options.statusRegistry ?? DEFAULT_STATUS_REGISTRY;
  const wanted = options.statuses?.map((status) => normalizeLifecycleStatus(status, registry));
  return items
    .filter((item) => !isClosed(item, options.statusRegistry))
    .filter((item) => !options.assignee || text(item.assignee) === options.assignee)
    .filter((item) => wanted?.length ? wanted.includes(normalizeLifecycleStatus(statusOf(item), registry)) : !isBlockedByStatus(item, registry));
}

/** Rank eligible work deterministically, respecting explicit dependency ordering. */
function rankCandidates(items: PmItem[], options: BriefOptions, now: Date, rels: Relationship[], activeIds = activeItemIds(items, options.statusRegistry)): RankedCandidate[] {
  const candidates = filterCandidates(items, options);
  // When `pm next` supplied a canonical order, it is the authoritative ranking
  // so `brief next` agrees with `pm next`. Unranked candidates fall after ranked
  // ones and keep the deterministic local-score tiebreak. An explicit
  // `--dependency-order` request is a deliberate override of the default ranking,
  // so it takes precedence over canonical order and prerequisite-first sorting wins.
  const nextOrderRank = !options.dependencyOrder && options.nextOrder?.length
    ? new Map(options.nextOrder.map((id, index) => [id, index]))
    : undefined;
  const canonicalRank = (id: string): number => nextOrderRank?.get(id) ?? Number.POSITIVE_INFINITY;
  return candidates
    .map((item) => {
      const rank = rankItem(item, rels, activeIds, now);
      return {
        item,
        rank,
        score: scoreBreakdown(item, rels, activeIds, now, rank),
        activeDependencies: rank.activeDependencies,
        activeDependents: rank.activeDependents,
      };
    })
    .sort((a, b) => {
      if (nextOrderRank) {
        // Compare ranks directly: subtracting two POSITIVE_INFINITY sentinels
        // (both candidates absent from pm next) would yield NaN — an invalid
        // comparator result. Only diverge when the ranks actually differ.
        const ar = canonicalRank(a.item.id);
        const br = canonicalRank(b.item.id);
        if (ar !== br) return ar - br;
      }
      if (options.dependencyOrder) {
        if (a.activeDependencies !== b.activeDependencies) return a.activeDependencies - b.activeDependencies;
        if (a.activeDependents !== b.activeDependents) return b.activeDependents - a.activeDependents;
      }
      return b.score.total - a.score.total || itemUpdatedAt(b.item).localeCompare(itemUpdatedAt(a.item)) || a.item.id.localeCompare(b.item.id);
    }).filter((candidate) => !candidate.rank.blocked);
}

/** Rank the requested prefix once and retain the evidence for its public projections. */
function nextCandidates(items: PmItem[], options: BriefOptions) {
  const now = new Date(options.generatedAt ?? Date.now());
  const rels = blockerRelationships(items, options.statusRegistry);
  const activeIds = activeItemIds(items, options.statusRegistry);
  return rankCandidates(items, options, now, rels, activeIds)
    .slice(0, options.nextCount ?? 5)
    .map(candidate => ({
      candidate,
      item: toBriefItem(candidate.item, rels, items, now, activeIds, candidate.rank),
    }));
}

/** Select the requested number of ranked work items from the full tracker corpus. */
export function selectNextItems(items: PmItem[], options: BriefOptions = {}): BriefItem[] {
  return nextCandidates(items, options).map(({ item }) => item);
}

/** Pair each selected work item with its ranking evidence and active dependency counts. */
export function explainNextItems(items: PmItem[], options: BriefOptions = {}): NextItemExplanation[] {
  return nextCandidates(items, options).map(({ candidate, item }, index) => ({
    rank: index + 1,
    item,
    score: candidate.score,
    activeDependencies: candidate.activeDependencies,
    activeDependents: candidate.activeDependents,
  }));
}

/** Report open or active items whose last update exceeds the requested age. */
export function detectStaleContext(items: PmItem[], options: BriefOptions = {}): StaleContextFinding[] {
  const now = new Date(options.generatedAt ?? Date.now());
  const staleDays = options.staleDays ?? 7;
  return items
    .filter((item) => !isClosed(item, options.statusRegistry))
    .map((item) => ({ item, days: ageDays(item, now) }))
    .filter(({ days }) => days >= staleDays)
    .sort((a, b) => b.days - a.days || a.item.id.localeCompare(b.item.id))
    .map(({ item, days }) => ({ itemId: item.id, title: titleOf(item), updatedAt: itemUpdatedAt(item) || undefined, daysStale: days }));
}

/** Resolve the item closure timestamp from current metadata and known aliases. */
function itemClosedAt(item: PmItem): string {
  // pm-cli 2026.7.11+ stamps closed_at when an item is closed. Older builds
  // never recorded a dedicated close timestamp, so fall back to updated_at
  // (typically the close operation was the last write for a closed item).
  // Deliberately do NOT fall back to created_at: without a real close signal
  // we cannot place the item in the momentum window, and using created_at
  // would inject a spurious 0-day cycle time. Such items are excluded instead.
  return text(item.closed_at) || text(item.updated_at);
}

/** Compute the middle observation, averaging the two middle values for an even sample. */
function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? (sorted[mid - 1]! + sorted[mid]!) / 2 : sorted[mid]!;
}

/** Select the requested percentile from sorted cycle-time observations. */
function percentile(values: number[], p: number): number {
  const sorted = [...values].sort((a, b) => a - b);
  const rank = Math.ceil((p / 100) * sorted.length);
  return sorted[Math.min(sorted.length - 1, Math.max(0, rank - 1))]!;
}

function round1(value: number): number {
  return Math.round(value * 10) / 10;
}

/** Aggregate recent closures into throughput, type counts, and observed cycle times. */
export function summarizeMomentum(items: PmItem[], options: BriefOptions = {}): MomentumSummary {
  const now = new Date(options.generatedAt ?? Date.now());
  const windowDays = Math.max(0, options.completedDays ?? 7);
  const cutoff = now.getTime() - windowDays * 86_400_000;
  const closed = items
    .filter((item) => isClosed(item, options.statusRegistry))
    .map((item) => {
      const closedRaw = itemClosedAt(item);
      return { item, closedRaw, closedTime: Date.parse(closedRaw) };
    })
    .filter(({ closedTime }) => Number.isFinite(closedTime) && closedTime >= cutoff && closedTime <= now.getTime())
    .sort((a, b) => b.closedTime - a.closedTime || a.item.id.localeCompare(b.item.id));

  // Object.create(null): item types are user-controlled, so a type literally
  // named "toString"/"hasOwnProperty" must not collide with Object.prototype.
  const byType: Record<string, number> = Object.create(null);
  const cycleDaysList: number[] = [];
  const recent: MomentumClose[] = [];
  for (const { item, closedRaw, closedTime } of closed) {
    const type = typeOf(item);
    byType[type] = (byType[type] ?? 0) + 1;
    const createdTime = Date.parse(text(item.created_at));
    let cycleDays: number | undefined;
    if (Number.isFinite(createdTime) && closedTime >= createdTime) {
      cycleDays = round1((closedTime - createdTime) / 86_400_000);
      cycleDaysList.push(cycleDays);
    }
    if (recent.length < 5) {
      recent.push({ id: item.id, title: titleOf(item), type, closedAt: closedRaw, cycleDays });
    }
  }
  const throughputPerDay = windowDays > 0 ? Math.round((closed.length / windowDays) * 100) / 100 : 0;
  // The median and percentile helpers only receive a nonempty sample here.
  const cycleTime: MomentumCycleTime | undefined = cycleDaysList.length > 0
    ? { sampleSize: cycleDaysList.length, medianDays: round1(median(cycleDaysList)), p90Days: round1(percentile(cycleDaysList, 90)) }
    : undefined;
  return { windowDays, closedCount: closed.length, byType, throughputPerDay, cycleTime, recent };
}

/** Identify blocked and poorly documented work that can undermine an agent handoff. */
export function summarizeRisks(items: PmItem[], options: BriefOptions = {}): BriefRisk[] {
  const now = new Date(options.generatedAt ?? Date.now());
  const urgent: BriefRisk[] = [];
  const waiting: BriefRisk[] = [];
  const stale: BriefRisk[] = [];
  const rels = blockerRelationships(items, options.statusRegistry);
  for (const item of items.filter((candidate) => !isClosed(candidate, options.statusRegistry))) {
    if (rels.some((rel) => rel.from === item.id)) {
      urgent.push({ itemId: item.id, severity: "high", reason: "blocked by visible dependency" });
    }
    if (item.deadline && Date.parse(item.deadline) < now.getTime()) {
      urgent.push({ itemId: item.id, severity: "high", reason: `deadline passed: ${item.deadline}` });
    }
    const days = ageDays(item, now);
    if (days >= (options.staleDays ?? 7)) {
      stale.push({ itemId: item.id, severity: "medium", reason: `stale context: ${days} day(s) since update` });
    }
    if (isBlockedByStatus(item, options.statusRegistry)) {
      const note = escapeLine(text(item.blocked_reason));
      waiting.push({ itemId: item.id, severity: "high", reason: "blocked", ...(note ? { note } : {}) });
    }
  }
  // The brief takes only the first rows, so the order is by weight: what nobody may have noticed, what somebody blocked
  // on purpose, and last what is only old.
  return [...urgent, ...waiting, ...stale];
}

/** Resolve explicit focus IDs and type selectors, disclosing absent or excluded items. */
function selectedFocus(items: PmItem[], options: BriefOptions): FocusSelection {
  const requestedIds = Array.from(new Set(options.focusIds ?? []));
  const requestedTypes = Array.from(new Set((options.focusTypes ?? []).map((entry) => entry.toLowerCase())));
  if (requestedIds.length === 0 && requestedTypes.length === 0) {
    const derived = selectNextItems(items, { ...options, nextCount: 3 })
      .map((next) => items.find((item) => item.id === next.id))
      .filter((item): item is PmItem => Boolean(item));
    return {
      items: derived,
      missingIds: [],
      closedExcludedIds: [],
    };
  }
  const byId = new Map(items.map((item) => [item.id, item]));
  const missingIds = requestedIds.filter((id) => !byId.has(id));
  const closedExcludedIds: string[] = [];
  const seenIds = new Set<string>();
  const selected: PmItem[] = [];
  const keep = (item: PmItem, explicitId = false): void => {
    if (seenIds.has(item.id)) return;
    if (options.includeClosed || !isClosed(item, options.statusRegistry)) {
      seenIds.add(item.id);
      selected.push(item);
    } else if (explicitId) {
      closedExcludedIds.push(item.id);
    }
  };
  for (const id of requestedIds) {
    const item = byId.get(id);
    if (item) keep(item, true);
  }
  if (requestedTypes.length > 0) {
    for (const item of items) {
      if (requestedTypes.includes(typeOf(item).toLowerCase())) keep(item);
    }
  }
  return {
    items: selected,
    missingIds,
    closedExcludedIds,
  };
}

function summarizeIds(ids: string[]): string {
  const shown = ids.slice(0, 3);
  const suffix = ids.length > shown.length ? ` (+${ids.length - shown.length} more)` : "";
  return `${shown.join(", ")}${suffix}`;
}

/** Describe applied selection constraints for the brief workspace context. */
function describeFilters(options: BriefOptions): string {
  const parts: string[] = [];
  if (options.assignee) parts.push(`assignee=${options.assignee}`);
  if (options.statuses?.length) parts.push(`status=${options.statuses.join(",")}`);
  return parts.join(", ");
}

/** Generate actionable context insights from the selected work and observed risks. */
function buildInsights(items: PmItem[], options: BriefOptions, focusSelection: FocusSelection, next: BriefItem[]): BriefInsight[] {
  const insights: BriefInsight[] = [];
  if (focusSelection.missingIds.length > 0) {
    insights.push({
      level: "warning",
      message: `requested focus id(s) were not found: ${summarizeIds(focusSelection.missingIds)}`,
      suggestion: SAFE_PM_ID.test(focusSelection.missingIds[0]!) ? `pm get ${focusSelection.missingIds[0]}` : undefined,
    });
  }
  if (focusSelection.closedExcludedIds.length > 0) {
    insights.push({
      level: "info",
      message: `closed focus item(s) were omitted: ${summarizeIds(focusSelection.closedExcludedIds)}`,
      suggestion: "pm brief --include-closed --format markdown",
    });
  }
  const openItems = items.filter((item) => !isClosed(item, options.statusRegistry));
  const candidates = filterCandidates(items, options);
  if (next.length === 0) {
    if (openItems.length === 0) {
      insights.push({
        level: "info",
        message: "no open work items are available in this workspace",
        suggestion: "pm list --status open --limit 20",
      });
    } else if (options.assignee || options.statuses?.length) {
      const activeFilters = describeFilters(options);
      const filterSuffix = activeFilters ? ` (${activeFilters})` : "";
      insights.push({
        level: "warning",
        message: `no open work matched filters${filterSuffix}`,
        suggestion: "pm brief --format markdown",
      });
    }
  } else if (candidates.length < Math.min(options.nextCount ?? 5, openItems.length) && (options.assignee || options.statuses?.length)) {
    const activeFilters = describeFilters(options);
    const filterSuffix = activeFilters ? ` (${activeFilters})` : "";
    insights.push({
      level: "info",
      message: `filters narrowed next-work candidates to ${candidates.length} item(s)${filterSuffix}`,
    });
  }
  return insights;
}

// ---------------------------------------------------------------------------
// Governance collection — sdk/governance scanner wrappers
// ---------------------------------------------------------------------------

/** Default similarity threshold for the brief's duplicate-cluster scan. */
const GOVERNANCE_DUPLICATE_THRESHOLD = 0.6;
/** Default stale-in-progress threshold in hours (mirrors the pm workspace default). */
const GOVERNANCE_STALE_HOURS = 72;
/** Per-section caps applied before budget compaction; the brief never dumps an unbounded list. */
const GOVERNANCE_MAX_CLUSTERS = 3;
/** The most clusters that the SDK returns; without it, 100. It does not say that it left some out. */
const MAX_CLUSTERS = 1000;
/** Members named per duplicate cluster. A project with thousands of items has clusters of 60 and more. */
const GOVERNANCE_MAX_MEMBERS = 5;
const GOVERNANCE_MAX_STALE = 5;
const GOVERNANCE_MAX_STORAGE = 5;
const GOVERNANCE_MAX_SECRETS = 5;
/** Top-level item fields that `pm update` accepts as direct value flags. */
const SECRET_REMEDIABLE_FIELDS = new Set(["title", "description", "body"]);

// ---------------------------------------------------------------------------
// Merge decisions — pending field-aware merge receipt collection
// ---------------------------------------------------------------------------

/** Display length cap for a discarded merge value — keeps the brief token-cheap. */
const MERGE_DECISION_VALUE_MAX = 120;
/** Cap on receipts surfaced before budget compaction; the brief never dumps an unbounded list. */
const MERGE_DECISION_MAX_RECEIPTS = 10;

/**
 * Older merge drivers stored Git's quoting around the item path. The SDK can
 * still return those receipts, so strip a matched pair of outer quotes for display.
 */
function normalizeItemPath(itemPath: string): string {
  const trimmed = itemPath.trim();
  return /^(["'])(.*)\1$/su.exec(trimmed)?.[2] ?? trimmed;
}

/**
 * Collapse a discarded merge value to one line and cap its length, reusing the
 * file's `escapeLine` helper for newline normalization. Long values are truncated
 * with an ellipsis rather than dumped, so a multi-kilobyte description cannot blow
 * the brief's token budget.
 */
function truncateForBrief(value: unknown): string {
  const collapsed = escapeLine(value);
  return collapsed.length > MERGE_DECISION_VALUE_MAX ? `${collapsed.slice(0, MERGE_DECISION_VALUE_MAX)}\u2026` : collapsed;
}

/**
 * Convert a raw SDK `MergeDecisionReceipt` into the brief's budget-friendly shape.
 * Only scalar conflict `decisions` carry a discarded value worth surfacing; clean
 * takes (`fields_from_theirs`) and union collections (`union_fields`) merge
 * without loss and are intentionally not reported here.
 *
 * The SDK receipt reader normalizes the legacy `preferred` field into
 * `requested_preference` before returning the receipt.
 */
function toMergeDecisionEntry(receipt: MergeDecisionReceipt): MergeDecisionEntry {
  return {
    receiptId: receipt.id,
    itemId: receipt.item_id,
    itemPath: normalizeItemPath(receipt.item_path),
    preferred: receipt.requested_preference,
    conflictResolution: receipt.conflict_resolution,
    conflicts: receipt.decisions.map((decision) => ({
      field: decision.field,
      discarded: truncateForBrief(decision.discarded),
    })),
  };
}

/**
 * Collect pending merge-decision receipts from this clone's
 * `.git/pm-merge-receipts` directory. A pending receipt means a peer agent's scalar
 * edit was discarded by the field-aware merge driver and that fact is not yet
 * represented in committed history, so an agent resuming after a merge would
 * otherwise load a context that silently omits the peer's work. Returns a compact
 * summary, or `undefined` when there are no pending receipts (the quiet path that
 * keeps the common case noise-free). Receipt reading is advisory context: any
 * failure also yields `undefined`, so a broken receipt store degrades the brief
 * instead of failing it.
 */
export async function collectPendingMergeDecisions(pmRoot: string): Promise<MergeDecisionsSummary | undefined> {
  // Advisory invariant: receipt reading is context, not gating — any failure here
  // (corrupt receipt, permission error, SDK-side throw) degrades the brief to
  // "no pending merge decisions" and must NEVER fail the command.
  try {
    // `findGitWorkspaceRoot` walks up from the tracker root to the enclosing worktree;
    // outside a git repo it returns null and there can be no receipts to read.
    const workspaceRoot = await findGitWorkspaceRoot(pathResolve(pmRoot));
    const cwd = workspaceRoot ?? process.cwd();
    const receipts = await listMergeReceipts(cwd);
    const pending = receipts.filter((receipt) => receipt.state === "pending");
    if (pending.length === 0) return undefined;
    const entries = pending.map(toMergeDecisionEntry);
    return {
      pendingCount: entries.length,
      // Computed from ALL pending receipts, before the cap below. Bare ids are
      // token-cheap, so this correctness set is never capped.
      compromisedItemIds: [...new Set(entries.map((entry) => entry.itemId))],
      // INVARIANT: MERGE_DECISION_MAX_RECEIPTS is a DISPLAY/token-cost cap only and
      // must never constrain the compromised-id set above — the last two bugs on
      // this branch came from letting a rendering bound reach correctness data.
      receipts: entries.slice(0, MERGE_DECISION_MAX_RECEIPTS),
    };
  } catch {
    return undefined;
  }
}

/** True when the merge-decisions section is absent or has no receipts. */
export function mergeDecisionsIsEmpty(m: MergeDecisionsSummary | undefined): boolean {
  return !m || m.receipts.length === 0;
}

/**
 * Set of item ids that have a pending merge-decision receipt, for cross-referencing
 * against focus/next/decision items. Reads the summary's NEVER-capped id list:
 * deriving this from the display-capped `receipts` list silently dropped the
 * `⚠ merge ` marker for every item past the cap, presenting compromised context as
 * trustworthy — the exact failure this feature exists to prevent.
 */
function compromisedItemIds(m: MergeDecisionsSummary | undefined): Set<string> {
  if (!m) return new Set();
  return new Set(m.compromisedItemIds);
}


/**
 * Map a `scanMutationSecrets` JSON-path (e.g. `$.description`) to a short field
 * name for display. The path is the only location information the SDK returns —
 * the matched secret value is never present, so the field name is the safest
 * identifier we can give an agent.
 */
function secretFieldFromPath(path: string): string {
  // `$.description` → `description`; `$.nested[0].body` → `nested.body`
  return path
    .replace(/^\$\./, "")
    .replace(/\[\d+\]/g, "")
    .trim() || "(unknown field)";
}

/** Order the members of a cluster by age. Members without a date come last, and the id decides a tie. */
function oldestFirst(items: DuplicateCluster["items"], itemsById: ReadonlyMap<string, PmItem>): DuplicateCluster["items"] {
  const created = (id: string): number => {
    const time = Date.parse(itemsById.get(id)?.created_at ?? "");
    return Number.isFinite(time) ? time : Number.MAX_VALUE;
  };
  return [...items].sort((a, b) => created(a.id) - created(b.id) || a.id.localeCompare(b.id));
}

/**
 * Convert a raw SDK `DuplicateCluster` into the brief's budget-friendly shape
 * with an advisory remediation command: it relates every other named member to
 * the oldest one. The command is output only.
 */
function toGovernanceDuplicateCluster(
  cluster: DuplicateCluster,
  itemsById: ReadonlyMap<string, PmItem>,
): GovernanceDuplicateCluster {
  // SDK similarity.js builds each multi-item component from scored matches between unique item IDs.
  const reason = cluster.matches[0]!.reason;
  const [canonical, ...others] = oldestFirst(cluster.items, itemsById).slice(0, GOVERNANCE_MAX_MEMBERS);
  const isPart = cluster.items.length > GOVERNANCE_MAX_MEMBERS;
  return {
    clusterId: cluster.id,
    items: (isPart ? [canonical!, ...others] : cluster.items).map((item) => ({
      id: item.id,
      title: item.title,
      status: item.status,
      type: item.type,
    })),
    ...(isPart ? { itemsTotal: cluster.items.length } : {}),
    maxScore: Math.round(cluster.max_score * 1000) / 1000,
    reason,
    remediation: others.map((other) => `pm update ${other.id} --dep id=${canonical!.id},kind=related`).join(" && "),
  };
}

/** Say how many members of a cluster are not named, or nothing. */
function unnamedMembers(cluster: GovernanceDuplicateCluster): string[] {
  const count = (cluster.itemsTotal ?? cluster.items.length) - cluster.items.length;
  return count > 0 ? [`+${count} more`] : [];
}

/**
 * Convert a raw SDK `StaleInProgressScan` into the brief's governance shape with
 * the remediation command the SDK already provides.
 */
function toGovernanceStaleItems(scan: StaleInProgressScan): GovernanceStaleItem[] {
  return scan.items.map((item) => ({
    id: item.id,
    lastActivityAt: item.last_activity_at,
    ageHours: item.age_hours,
    remediation: `pm update ${item.id} --status open  # or pm claim ${item.id} if still active`,
  }));
}

/**
 * Convert a raw SDK `StorageIntegrityScanResult` into the brief's classified
 * governance findings with actionable remediation commands.
 */
function toGovernanceStorageFindings(scan: StorageIntegrityScanResult): GovernanceStorageFinding[] {
  const findings: GovernanceStorageFinding[] = [];
  for (const row of scan.unreadable_item_files) {
    findings.push({
      kind: "unreadable_item_file",
      id: row.id,
      path: row.path,
      detail: "item file could not be parsed by the standard read path",
      remediation: `pm get ${row.id}  # inspect the parse failure`,
    });
  }
  for (const row of scan.duplicate_item_ids) {
    findings.push({
      kind: "duplicate_item_id",
      id: row.id,
      path: row.paths.join(", "),
      detail: `id ${row.id} claimed by ${row.paths.length} item documents (cross-branch add/add collision)`,
      remediation: `pm get ${row.id}  # resolve the add/add collision, then delete the loser`,
    });
  }
  for (const row of scan.history_conflict_marker_streams) {
    findings.push({
      kind: "history_conflict_marker",
      id: row.id,
      path: row.path,
      detail: `unresolved merge-conflict markers${row.line !== undefined ? ` at line ${row.line}` : ""}`,
      remediation: `pm history-repair ${row.id}`,
    });
  }
  for (const row of scan.history_unparseable_streams) {
    findings.push({
      kind: "history_unparseable",
      id: row.id,
      path: row.path,
      detail: row.detail,
      remediation: `pm history-repair ${row.id}`,
    });
  }
  for (const row of scan.resurrected_items) {
    findings.push({
      kind: "resurrected_item",
      id: row.id,
      path: `history/${row.id}.jsonl`,
      detail: `live item whose newest history operation is a delete (by ${row.deleted_by} at ${row.deleted_at})`,
      remediation: `pm delete ${row.id}  # or remove the stale delete event`,
    });
  }
  for (const row of scan.unparseable_config_files) {
    findings.push({
      kind: "unparseable_config",
      path: row.path,
      detail: row.detail,
      remediation: `pm validate  # config parse failure at ${row.path}`,
    });
  }
  return findings;
}

/**
 * Words in a field name that make the text below it a secret for the SDK scanner.
 * It looks for them at the end of a name, such as `dbPassword` or `api-key`. This
 * is wider on purpose: a name too many costs a little time, a name too few would
 * hide a finding.
 */
const SECRET_NAME = /pass|pwd|secret|token|key/;

/** Whether the SDK scanner may judge the texts below this name by rules of their own. */
function isSecretName(name: string): boolean {
  return SECRET_NAME.test(name.normalize("NFKC").toLowerCase());
}

/**
 * Collect every name, text and number of a value.
 *
 * @returns Whether a name such as `password` is among them. The texts below it
 * have rules of their own, so they need the full scan.
 */
function collectTexts(value: unknown, texts: string[]): boolean {
  if (value === null || typeof value !== "object") {
    texts.push(String(value));
    return false;
  }
  if (Array.isArray(value)) return value.some((entry) => collectTexts(entry, texts));
  return Object.entries(value).some(([name, entry]) => {
    texts.push(name);
    return isSecretName(name) || collectTexts(entry, texts);
  });
}

/**
 * Find the credentials in an item with the shared SDK scanner. The scanner takes
 * about 15 times as long for an object as for the same content in one text, and
 * most items have no finding. So only an item with a finding in its joined texts,
 * or with a field such as `password`, is read field by field.
 */
export function findItemSecrets(item: object): SecretGuardFinding[] {
  const texts: string[] = [];
  const needsFullScan = collectTexts(item, texts) || scanMutationSecrets(texts.join("\n")).length > 0;
  return needsFullScan ? scanMutationSecrets(item) : [];
}

/**
 * Scan every item's text fields for credential-shaped content using the shared
 * `scanMutationSecrets` primitive. Only the item id, the field path, and the
 * detector rule are reported — the matched secret value is NEVER returned by the
 * SDK and is NEVER printed by the brief.
 */
function scanItemSecrets(items: readonly PmItem[]): GovernanceSecretFinding[] {
  const findings: GovernanceSecretFinding[] = [];
  for (const item of items) {
    // Pass the whole item as the payload so the SDK inspects every string leaf
    // (title, description, body, and any custom string field).
    const raw = findItemSecrets(item);
    for (const finding of raw) {
      const field = secretFieldFromPath(finding.path);
      findings.push({
        itemId: item.id,
        field,
        rule: finding.rule,
        remediation: SECRET_REMEDIABLE_FIELDS.has(field)
          ? `pm update ${item.id} --${field} "<redacted: remove the ${finding.rule}>"`
          : `pm get ${item.id}  # inspect and remove the detected secret from its unsupported field`,
      });
    }
  }
  return findings;
}

/**
 * Map a `PmItem` (the brief's loose, all-optional canonical list shape) into
 * the `ItemMetadata` the stale-work scanner requires. The brief reads items via
 * a certified full-projection `pm list --all` request, which includes the
 * `ItemMetadata` required fields, so missing values default to safe empties
 * rather than `any`-casting the array.
 */
function toItemMetadata(item: PmItem): ItemMetadata {
  const priority = item.priority;
  return {
    id: item.id,
    title: text(item.title) || "(untitled)",
    description: text(item.description),
    type: (text(item.type) || "Task") as ItemMetadata["type"],
    status: (text(item.status) || "open") as ItemMetadata["status"],
    priority: (priority === 0 || priority === 1 || priority === 2 || priority === 3 || priority === 4 ? priority : 2) as ItemMetadata["priority"],
    tags: Array.isArray(item.tags) ? item.tags.filter((t): t is string => typeof t === "string") : [],
    created_at: item.created_at ?? new Date(0).toISOString(),
    updated_at: item.updated_at ?? item.created_at ?? new Date(0).toISOString(),
    // The scan leaves out work that somebody holds.
    ...(typeof item.assignee === "string" ? { assignee: item.assignee } : {}),
  };
}

/**
 * Knobs for the advisory duplicate, stale-in-progress, storage and secret scan.
 *
 * Every field is optional and falls back to the scanner default, so the brief
 * can run the governance pass with no explicit tuning and still surface
 * near-duplicate items, stale work, storage-integrity problems and
 * credential-shaped secrets. The similarity cutoff and the stale window are the
 * two values teams most often want to loosen or tighten for their own tracker
 * volume, which is why they are the ones exposed.
 */
export interface GovernanceScanOptions {
  /** Similarity threshold on the 0..1 scale (default 0.6). */
  threshold?: number;
  /** Stale-in-progress threshold in hours (default 72). */
  staleHours?: number;
  /** Timestamp used for the report header; defaults to now. */
  generatedAt?: string;
  /** Explicit pm workspace root. */
  pmRoot?: string;
}

/**
 * Collect governance findings from the sdk/governance scanners: duplicate
 * clusters, stale in-progress items, storage-integrity problems, and
 * credential-shaped secrets in item text. Independent asynchronous scans run
 * concurrently and each scanner degrades to an empty section on failure, so an
 * advisory cannot suppress the core brief. The returned summary is pre-capped
 * per section. The secret value is NEVER returned or printed.
 */
export async function collectGovernanceSignals(
  items: readonly PmItem[],
  options: GovernanceScanOptions = {},
): Promise<GovernanceSummary> {
  return collectGovernance(items, options);
}

/** Reuse certified items for duplicate analysis while retaining independent storage checks. */
async function collectGovernance(
  items: readonly PmItem[],
  options: GovernanceScanOptions,
  duplicateItems?: readonly ItemMetadata[],
): Promise<GovernanceSummary> {
  const pmRoot = options.pmRoot ?? ".agents/pm";
  const threshold = options.threshold ?? GOVERNANCE_DUPLICATE_THRESHOLD;
  const staleHours = options.staleHours ?? GOVERNANCE_STALE_HOURS;
  const generatedAt = options.generatedAt ?? new Date().toISOString();

  const metadata = items.map(toItemMetadata);
  const parsedItemIds = new Set(items.map((item) => item.id));
  const itemsById = new Map(items.map((item) => [item.id, item]));
  const [duplicateResult, staleResult, storageResult] = await Promise.allSettled([
    findClusters(pmRoot, threshold, duplicateItems),
    scanStaleInProgressItems(pmRoot, metadata, {
      threshold_hours: staleHours,
      now: new Date(generatedAt),
    }),
    (async (): Promise<GovernanceStorageFinding[]> => {
      const settings = await readSettings(pmRoot);
      const registrations = getActiveExtensionRegistrations();
      const typeRegistry = resolveItemTypeRegistry(settings, registrations);
      return toGovernanceStorageFindings(
        // The scan reads each file by the schema of the project. Without it, a status or a field of the project's own
        // makes a sound file look unreadable. With the types and fields of a listing, files that its index has read are
        // not decoded again.
        await scanStorageIntegrity(pmRoot, parsedItemIds, typeRegistry.type_to_folder, {
          schema: settings.schema,
          extensionFieldNames: collectRegisteredItemFieldNames(registrations),
        }),
      );
    })(),
  ]);
  const notChecked = [
    ...(duplicateResult.status === "fulfilled" ? duplicateResult.value.leftOut : [`duplicates (${reasonOf(duplicateResult.reason)})`]),
    ...(staleResult.status === "rejected" ? [`stale work (${reasonOf(staleResult.reason)})`] : []),
    ...(storageResult.status === "rejected" ? [`storage integrity (${reasonOf(storageResult.reason)})`] : []),
  ];
  const allClusters = duplicateResult.status === "fulfilled"
    ? duplicateResult.value.clusters
      .map((cluster) => toGovernanceDuplicateCluster(cluster, itemsById))
      .sort((a, b) => b.maxScore - a.maxScore)
    : [];
  const allStale = staleResult.status === "fulfilled"
    ? toGovernanceStaleItems(staleResult.value)
    : [];
  const allStorage = storageResult.status === "fulfilled" ? storageResult.value : [];
  let allSecrets: GovernanceSecretFinding[] = [];
  try {
    allSecrets = scanItemSecrets(items);
  } catch (error) {
    // Secret scanning is advisory; malformed custom data must not suppress the brief.
    notChecked.push(`secrets (${reasonOf(error)})`);
  }

  return {
    duplicateClusters: allClusters.slice(0, GOVERNANCE_MAX_CLUSTERS),
    duplicateClustersTotal: allClusters.length,
    staleInProgress: allStale.slice(0, GOVERNANCE_MAX_STALE),
    staleInProgressTotal: allStale.length,
    storageFindings: allStorage.slice(0, GOVERNANCE_MAX_STORAGE),
    storageFindingsTotal: allStorage.length,
    secretFindings: allSecrets.slice(0, GOVERNANCE_MAX_SECRETS),
    secretFindingsTotal: allSecrets.length,
    threshold,
    staleThresholdHours: staleHours,
    generatedAt,
    ...(notChecked.length > 0 ? { notChecked } : {}),
  };
}

/** Name an error by its code. Its message can hold a path of this machine, and a brief is shared. */
function reasonOf(error: unknown): string {
  const { code, name } = (error ?? {}) as { code?: unknown; name?: unknown };
  return String(code ?? name ?? "unknown error");
}

/**
 * Search the whole project for duplicates, and only its unfinished work when pm
 * refuses that: above a million pairs, which can happen from about 1,400 items on.
 *
 * @returns The clusters, and what was left out.
 */
async function findClusters(
  pmRoot: string,
  threshold: number,
  items?: readonly ItemMetadata[],
): Promise<{ clusters: DuplicateCluster[]; leftOut: string[] }> {
  const leftOut: string[] = [];
  const options = { threshold, limit: MAX_CLUSTERS };
  const own = items === undefined ? undefined : await itemsOfOwnTypes(pmRoot, items);
  /** Run the same SDK analysis against certified metadata or the legacy catalog read. */
  const read = (statuses?: readonly string[]) => {
    if (own === undefined) {
      return findDuplicateClusters({ pmRoot, ...options, ...(statuses === undefined ? {} : { statuses }) });
    }
    const included = statuses === undefined ? undefined : new Set(statuses);
    return analyzeDuplicateItems(included === undefined ? own : own.filter((item) => included.has(item.status)), options);
  };
  let result: Pick<Awaited<ReturnType<typeof findDuplicateClusters>>, "clusters" | "count">;
  try {
    result = await read();
  } catch (error) {
    if (!isTooManyPairs(error)) throw error;
    const registry = resolveRuntimeStatusRegistry((await readSettings(pmRoot)).schema);
    const statuses = registry.definitions.map(({ id }) => id).filter((status) => !statusIsTerminal(status, registry));
    leftOut.push("duplicates of finished items (too many items for one search)");
    result = await read(statuses);
  }
  if (result.count >= MAX_CLUSTERS) leftOut.push(`duplicates after the first ${MAX_CLUSTERS} clusters, if there are more`);
  return { clusters: result.clusters, leftOut };
}

/**
 * Apply per-section budget caps to a governance summary. Called by
 * `compactToBudget` when the brief is over its token budget; the `Total` fields
 * preserve the real finding count so an agent still knows how many were hidden.
 */
function compactGovernance(g: GovernanceSummary, clusters: number, stale: number, storage: number, secrets: number): GovernanceSummary {
  return {
    ...g,
    duplicateClusters: g.duplicateClusters.slice(0, clusters),
    staleInProgress: g.staleInProgress.slice(0, stale),
    storageFindings: g.storageFindings.slice(0, storage),
    secretFindings: g.secretFindings.slice(0, secrets),
  };
}

/** True when every governance section is empty (nothing to surface). */
export function governanceIsEmpty(g: GovernanceSummary | undefined): boolean {
  if (!g) return true;
  return (
    g.duplicateClusters.length === 0 &&
    g.staleInProgress.length === 0 &&
    g.storageFindings.length === 0 &&
    g.secretFindings.length === 0 &&
    !g.notChecked?.length
  );
}

/**
 * Render exactly the bytes emitted by the brief commands, including JSON indentation
 * and the trailing newline. Select the same format when calling buildBrief.
 */
export function renderBrief(brief: AgentBrief, format: BriefFormat): string {
  return renderBriefContent(compactToBudget(brief, format), format);
}

/** Render without re-entering compaction so measurement sees the exact output bytes. */
function renderBriefContent(brief: AgentBrief, format: BriefFormat): string {
  switch (format) {
    case "json": return `${JSON.stringify(brief, null, 2)}\n`;
    case "markdown": return renderMarkdownBriefContent(brief);
    case "prompt": return renderAgentPromptContent(brief);
    case "slack": return renderSlackBriefContent(brief);
  }
}

/**
 * Settle the estimate's own digit count before measuring the complete rendering.
 * Increasing from zero reaches a fixed point after at most the number of digits
 * in the rendered UTF-8 byte count; disclosure can never create a silent overrun.
 */
function measureRenderedBrief(brief: AgentBrief, format: BriefFormat): AgentBrief {
  const measured = { ...brief, budget: { ...brief.budget, estimatedTokens: 0 } };
  let estimate = estimatePmOutputTokens(Buffer.byteLength(renderBriefContent(measured, format), "utf8"));
  while (estimate !== measured.budget.estimatedTokens) {
    measured.budget.estimatedTokens = estimate;
    estimate = estimatePmOutputTokens(Buffer.byteLength(renderBriefContent(measured, format), "utf8"));
  }
  return measured;
}

const BRIEF_DISPLAY_FIELDS = new Set(["title", "whyNow", "reason", "note", "message", "discarded", "detail", "root", "pmVersion", "assignee", "type", "status", "tags", "rankingReasons", "requiredContext"]);

/**
 * Shorten display fields recursively, retaining identifiers, relationship IDs,
 * timestamps and executable commands verbatim. Display labels can shorten. The
 * whitelist avoids turning a truncated command or identity into misleading data.
 */
function shortenBriefFields(value: unknown, cap: number, key = ""): unknown {
  if (typeof value === "string") {
    return BRIEF_DISPLAY_FIELDS.has(key) && value.length > cap ? `${value.slice(0, cap - 1)}…` : value;
  }
  if (Array.isArray(value)) return value.map((entry: unknown) => shortenBriefFields(entry, cap, key));
  if (value !== null && typeof value === "object") {
    return Object.fromEntries(Object.entries(value).map(([field, entry]) => [field, shortenBriefFields(entry, cap, field)]));
  }
  return value;
}

/**
 * Enforce the chosen rendering in bounded steps: cap ancillary sections, shorten
 * display fields, then remove entries from the least urgent sections first.
 * Retained items keep their IDs; merge identity/warning sets remain complete.
 * Each step accounts for its receipt before testing the ceiling. Failure uses
 * the existing usage-error contract, with a minimum that also budgets recovery.
 */
function compactToBudget(brief: AgentBrief, format: BriefFormat): AgentBrief {
  const budget = brief.budget.requestedTokens;
  if (!Number.isSafeInteger(budget) || budget < 1) {
    throw new CommandError("tokenBudget must be a positive safe integer", EXIT_CODE.USAGE);
  }
  let candidate = measureRenderedBrief(brief, format);
  if (candidate.budget.estimatedTokens <= budget) return candidate;

  const sections = ["insights", "recommendedPmUpdates", "recentActivity", "risks", "staleContext", "blockers", "decisionsNeeded", "focus", "next"] as const;
  const counts = Object.fromEntries(sections.map((key) => [key, brief[key]?.length ?? 0]));
  counts.momentum = brief.momentum.recent.length;
  for (const key of Object.keys(counts)) counts[key] += brief.omissions?.sections[key] ?? 0;
  if (brief.governance) {
    counts.duplicateClusters = brief.governance.duplicateClustersTotal;
    counts.staleInProgress = brief.governance.staleInProgressTotal;
    counts.storageFindings = brief.governance.storageFindingsTotal;
    counts.secretFindings = brief.governance.secretFindingsTotal;
  }
  if (brief.mergeDecisions) counts.mergeReceipts = brief.mergeDecisions.pendingCount;
  candidate = { ...candidate, budget: { ...candidate.budget, truncated: true }, omissions: {
    sections: {}, shortenedFields: brief.omissions?.shortenedFields ?? false,
    retrieve: "pm list --all; pm get <id>" + (brief.mergeDecisions ? "; pm merge report" : ""),
  } };

  /** Refresh counts from the original selection and include the receipt in the estimate. */
  const measure = (): AgentBrief => {
    const remaining = Object.fromEntries(sections.map((key) => [key, candidate[key]?.length ?? 0]));
    remaining.momentum = candidate.momentum.recent.length;
    if (candidate.governance) {
      remaining.duplicateClusters = candidate.governance.duplicateClusters.length;
      remaining.staleInProgress = candidate.governance.staleInProgress.length;
      remaining.storageFindings = candidate.governance.storageFindings.length;
      remaining.secretFindings = candidate.governance.secretFindings.length;
    }
    if (candidate.mergeDecisions) remaining.mergeReceipts = candidate.mergeDecisions.receipts.length;
    candidate.omissions!.sections = Object.fromEntries(Object.entries(counts)
      .map(([key, count]) => [key, count - remaining[key]])
      .filter(([, count]) => Number(count) > 0));
    candidate = measureRenderedBrief(candidate, format);
    return candidate;
  };

  for (const cap of [8, 4, 2]) {
    candidate = { ...candidate,
      insights: candidate.insights?.slice(0, cap),
      recommendedPmUpdates: candidate.recommendedPmUpdates.slice(0, cap),
      staleContext: candidate.staleContext.slice(0, cap),
      risks: candidate.risks.slice(0, cap),
      blockers: candidate.blockers.slice(0, cap),
      momentum: { ...candidate.momentum, recent: candidate.momentum.recent.slice(0, cap) },
      recentActivity: candidate.recentActivity?.slice(0, cap),
      governance: candidate.governance ? compactGovernance(candidate.governance, cap, cap, cap, cap) : undefined,
    };
    if (measure().budget.estimatedTokens <= budget) return candidate;
  }
  for (const cap of [160, 80, 40, 20]) {
    const shortened = shortenBriefFields(candidate, cap) as AgentBrief;
    shortened.omissions!.shortenedFields = candidate.omissions!.shortenedFields || JSON.stringify(shortened) !== JSON.stringify(candidate);
    candidate = shortened;
    if (measure().budget.estimatedTokens <= budget) return candidate;
  }

  // Every selected array is now bounded except nextCount supplied by an API
  // caller. Halving it keeps the number of iterations logarithmic in that count.
  const dropOrder = ["insights", "recommendedPmUpdates", "recentActivity", "momentum", "risks", "staleContext", "governance", "mergeDecisions", "blockers", "decisionsNeeded", "focus", "next"] as const;
  for (const section of dropOrder) {
    if (section === "momentum") candidate.momentum = { ...candidate.momentum, recent: [] };
    else if (section === "governance" && candidate.governance) candidate.governance = compactGovernance(candidate.governance, 0, 0, 0, 0);
    else if (section === "mergeDecisions" && candidate.mergeDecisions) candidate.mergeDecisions = { ...candidate.mergeDecisions, receipts: [] };
    else if (section !== "governance" && section !== "mergeDecisions") {
      let entries = candidate[section];
      const keep = section === "next" || (section === "focus" && brief.next.length === 0) ? 1 : 0;
      while (entries && entries.length > keep) {
        entries = entries.slice(0, Math.max(keep, Math.floor(entries.length / 2)));
        Object.assign(candidate, { [section]: entries });
        if (measure().budget.estimatedTokens <= budget) return candidate;
      }
    }
    if (measure().budget.estimatedTokens <= budget) return candidate;
  }

  // Account for the recovery budget's digit count as well as estimatedTokens.
  let minimum = candidate.budget.estimatedTokens;
  do {
    candidate.budget.requestedTokens = minimum;
    minimum = measure().budget.estimatedTokens;
  } while (minimum !== candidate.budget.requestedTokens);
  const recovery = format === "prompt"
    ? `pm brief prompt --max-tokens ${minimum}`
    : `pm brief --format ${format} --max-tokens ${minimum}`;
  throw new CommandError(`Brief cannot fit: minimum budget ${minimum} required; run ${recovery}`, EXIT_CODE.USAGE);
}

/** Build a ranked brief, enforcing the full chosen rendering or throwing a recoverable usage error. */
export function buildBrief(items: PmItem[], options: BriefOptions = {}): AgentBrief {
  const generatedAt = options.generatedAt ?? new Date().toISOString();
  const now = new Date(generatedAt);
  const rels = blockerRelationships(items, options.statusRegistry);
  const activeIds = activeItemIds(items, options.statusRegistry);
  const focusSelection = selectedFocus(items, options);
  const focus = focusSelection.items.map((item) => toBriefItem(item, rels, items, now, activeIds));
  const next = selectNextItems(items, options);
  const insights = buildInsights(items, options, focusSelection, next);
  // Cross-reference: mark any next/focus/decision item that has a pending merge-
  // decision receipt so the agent sees at a glance its context is compromised.
  const compromised = compromisedItemIds(options.mergeDecisions);
  const mark = (items: BriefItem[]): BriefItem[] =>
    compromised.size === 0 ? items : items.map((item) => (compromised.has(item.id) ? { ...item, mergeCompromised: true } : item));
  // blockerRelationships already returns only canonical blocked_by edges.
  const blockers = rels
    .map((rel) => {
      const blocker = rel.external ? undefined : items.find((item) => item.id === rel.to);
      return { itemId: rel.from, blockedBy: rel.to, kind: rel.kind, title: blocker ? titleOf(blocker) : undefined, status: blocker ? statusOf(blocker) : undefined };
    });
  const decisionsNeeded = items
    .filter((item) => !isClosed(item, options.statusRegistry) && typeOf(item).toLowerCase() === "decision")
    .slice(0, 5)
    .map((item) => toBriefItem(item, rels, items, now, activeIds));
  const markedFocus = mark(focus);
  const markedNext = mark(next);
  const markedDecisions = mark(decisionsNeeded);
  const staleContext = detectStaleContext(items, options).slice(0, 10);
  const momentum = summarizeMomentum(items, options);
  const risks = summarizeRisks(items, options).slice(0, 12);
  const recentActivity = options.includeHistory ? readRecentActivity(options.pmRoot ?? ".agents/pm", options.historyLimit ?? 10) : undefined;
  const recommendedPmUpdates: RecommendedPmUpdate[] = [
    ...staleContext.slice(0, 5).map((finding) => ({
      itemId: finding.itemId,
      command: `pm append ${finding.itemId} "Context refreshed: <summary>"`,
      reason: `${finding.daysStale} day(s) since last update`,
      safeToAutoApply: false,
    })),
    ...blockers.slice(0, 5).map((blocker) => ({
      itemId: blocker.itemId,
      command: `pm deps ${blocker.itemId}`,
      reason: `inspect ${blocker.kind} relationship before changing code`,
      safeToAutoApply: false,
    })),
  ];
  return compactToBudget({
    generatedAt,
    workspace: {
      root: options.workspace ?? options.pmRoot ?? ".agents/pm",
      pmVersion: options.pmVersion ?? "unknown",
      itemCount: items.length,
    },
    budget: {
      requestedTokens: options.tokenBudget ?? 4000,
      estimatedTokens: 0,
      truncated: false,
    },
    focus: markedFocus,
    next: markedNext,
    blockers,
    risks,
    staleContext,
    momentum,
    recentActivity,
    decisionsNeeded: markedDecisions,
    recommendedPmUpdates,
    insights,
    governance: governanceIsEmpty(options.governance) ? undefined : options.governance,
    mergeDecisions: mergeDecisionsIsEmpty(options.mergeDecisions) ? undefined : options.mergeDecisions,
  }, options.format ?? "json");
}

function escapeLine(value: unknown): string {
  return String(value ?? "").replace(/\r?\n/g, " ").trim();
}

/** Say why something is a risk, with the words of the person who blocked it when the reader may see them. */
function riskText(risk: BriefRisk): string {
  return risk.note ? `${risk.reason}: ${risk.note}` : risk.reason;
}

/** An empty list of blockers is a fact, unless the budget emptied it. */
function noBlockers(brief: AgentBrief): string {
  return brief.omissions?.sections.blockers ? "_Left out to fit the budget._" : "_No blocking dependencies._";
}

/** Name type, status and the person who has the item, so a reader does not start work that somebody else holds. */
function itemState(item: Pick<BriefItem, "type" | "status" | "assignee">): string {
  return [item.type, item.status, ...(item.assignee ? [`assigned to ${escapeLine(item.assignee)}`] : [])].join(", ");
}

function formatScoreValue(value: number): string {
  return Number.isInteger(value) ? String(value) : value.toFixed(1).replace(/\.0$/, "");
}

function renderNextExplanationLine(entry: NextItemExplanation): string {
  return `${entry.rank}. ${entry.item.id}: ${escapeLine(entry.item.title)} (${itemState(entry.item)}) - ${entry.item.whyNow} [score ${formatScoreValue(entry.item.rankingScore)}; confidence ${entry.item.confidence}; evidence ${entry.item.rankingReasons.join(", ")}; deps ${entry.activeDependencies}, dependents ${entry.activeDependents}]`;
}

/** Render the same momentum facts while keeping each format's empty message and bullets. */
function renderMomentumLines(momentum: MomentumSummary, format: "text" | "markdown" | "slack"): string[] {
  const slack = format === "slack";
  if (momentum.closedCount === 0) {
    const empty = `No items closed in the last ${momentum.windowDays} day(s).`;
    return [format === "text" ? empty : `_${empty}_`];
  }
  const prefix = slack ? "• " : format === "markdown" ? "- " : "";
  const byType = Object.entries(momentum.byType).map(([type, count]) => `${type} ${count}`).join(", ");
  const lines = [
    `${prefix}Closed ${momentum.closedCount} item(s) in the last ${momentum.windowDays} day(s)${byType ? ` (${byType})` : ""}`,
    `${prefix}Throughput: ${String(momentum.throughputPerDay)} item(s)/day`,
  ];
  if (momentum.cycleTime) {
    const { medianDays, p90Days, sampleSize } = momentum.cycleTime;
    lines.push(`${prefix}Cycle time: median ${formatScoreValue(medianDays)}d, p90 ${formatScoreValue(p90Days)}d (n=${sampleSize})`);
  }
  for (const close of momentum.recent) {
    const cycle = close.cycleDays !== undefined ? `${slack ? " — " : " - "}${formatScoreValue(close.cycleDays)}d cycle` : "";
    const label = slack ? `• \`${close.id}\` ` : `  ${prefix}${close.id}: `;
    lines.push(`${label}${escapeLine(close.title)} (${close.type})${cycle}`);
  }
  return lines;
}

/** Format one activity row, using Slack code markup and punctuation only when requested. */
function renderActivityLine(entry: BriefActivity, slack: boolean): string {
  const who = entry.author ? ` by ${entry.author}` : "";
  const itemPart = entry.itemId ? (slack ? ` \`${entry.itemId}\`` : ` ${entry.itemId}`) : "";
  const msg = entry.message ? `${slack ? " — " : " - "}${escapeLine(entry.message)}` : "";
  return `${slack ? "•" : "-"} ${entry.timestamp}${who} ${entry.operation}${itemPart}${msg}`;
}

/** Render the nonempty governance sections with the requested Markdown or Slack layout. */
function renderGovernanceSections(g: GovernanceSummary | undefined, slack: boolean): string[] {
  if (!g || governanceIsEmpty(g)) return [];
  const lines: string[] = [slack ? "*Governance*" : "## Governance", ""];
  const bullet = slack ? "•" : "-";
  const heading = (title: string) => lines.push(...(slack ? [`_${title}_`] : [`### ${title}`, ""]));
  const remediation = (command: string | undefined) => {
    if (command) lines.push(`  ${bullet} → \`${command}\``);
  };
  if (g.duplicateClusters.length > 0) {
    const more = g.duplicateClustersTotal > g.duplicateClusters.length ? ` (+${g.duplicateClustersTotal - g.duplicateClusters.length} more)` : "";
    heading(`Duplicate clusters (threshold ${g.threshold})${more}`);
    for (const cluster of g.duplicateClusters) {
      lines.push(`${bullet} ${slack ? "*" : "**"}${cluster.clusterId}${slack ? "*" : "**"} — score ${cluster.maxScore} (${cluster.reason})`);
      for (const item of cluster.items) lines.push(`  ${bullet} \`${item.id}\` ${escapeLine(item.title)} (${itemState(item)})`);
      for (const more of unnamedMembers(cluster)) lines.push(`  ${bullet} ${more}`);
      remediation(cluster.remediation);
    }
    lines.push("");
  }
  if (g.staleInProgress.length > 0) {
    const more = g.staleInProgressTotal > g.staleInProgress.length ? ` (+${g.staleInProgressTotal - g.staleInProgress.length} more)` : "";
    heading(`Stale in-progress (${g.staleThresholdHours}h${slack ? "" : " threshold"})${more}`);
    for (const item of g.staleInProgress) {
      lines.push(`${bullet} \`${item.id}\` — ${item.ageHours}h since last activity${slack ? "" : ` (${item.lastActivityAt})`}`);
      remediation(item.remediation);
    }
    lines.push("");
  }
  if (g.storageFindings.length > 0) {
    const more = g.storageFindingsTotal > g.storageFindings.length ? ` (+${g.storageFindingsTotal - g.storageFindings.length} more)` : "";
    heading(`Storage integrity${more}`);
    for (const finding of g.storageFindings) {
      const idPart = finding.id ? ` \`${finding.id}\`` : "";
      lines.push(`${bullet} ${finding.kind}${idPart}: ${finding.detail} (${finding.path})`);
      remediation(finding.remediation);
    }
    lines.push("");
  }
  if (g.secretFindings.length > 0) {
    const more = g.secretFindingsTotal > g.secretFindings.length ? ` (+${g.secretFindingsTotal - g.secretFindings.length} more)` : "";
    // ⚠ Secret values are NEVER printed — only the item id, field, and detector rule.
    heading(`⚠ Secrets in item text${more}`);
    for (const finding of g.secretFindings) {
      lines.push(`${bullet} \`${finding.itemId}\` field \`${finding.field}\` — detector: ${finding.rule}`);
      remediation(finding.remediation);
    }
    lines.push("");
  }
  if (g.notChecked?.length) lines.push(`Not checked: ${escapeLine(g.notChecked.join("; "))}`, "");
  return lines;
}

/**
 * Render the governance section as compact agent-prompt lines. Returns an empty
 * array when there is no governance section or every subsection is empty.
 */
function renderGovernanceAgentPrompt(g: GovernanceSummary | undefined): string[] {
  if (!g || governanceIsEmpty(g)) return [];
  const lines: string[] = ["Governance findings (act before starting new work):"];
  for (const cluster of g.duplicateClusters) {
    const members = [...cluster.items.map((i) => `${i.id}:${escapeLine(i.title)}`), ...unnamedMembers(cluster)].join(", ");
    lines.push(`- duplicate cluster ${cluster.clusterId} (score ${cluster.maxScore}, ${cluster.reason}): ${members}`);
    if (cluster.remediation) lines.push(`  - ${cluster.remediation}`);
  }
  if (g.duplicateClustersTotal > g.duplicateClusters.length) {
    lines.push(`- +${g.duplicateClustersTotal - g.duplicateClusters.length} more duplicate cluster(s) not shown`);
  }
  for (const item of g.staleInProgress) {
    lines.push(`- stale in-progress ${item.id}: ${item.ageHours}h since last activity`);
    if (item.remediation) lines.push(`  - ${item.remediation}`);
  }
  if (g.staleInProgressTotal > g.staleInProgress.length) {
    lines.push(`- +${g.staleInProgressTotal - g.staleInProgress.length} more stale in-progress item(s) not shown`);
  }
  for (const finding of g.storageFindings) {
    const idPart = finding.id ? ` ${finding.id}` : "";
    lines.push(`- storage ${finding.kind}${idPart}: ${finding.detail} (${finding.path})`);
    if (finding.remediation) lines.push(`  - ${finding.remediation}`);
  }
  if (g.storageFindingsTotal > g.storageFindings.length) {
    lines.push(`- +${g.storageFindingsTotal - g.storageFindings.length} more storage finding(s) not shown`);
  }
  for (const finding of g.secretFindings) {
    // ⚠ Never print the secret value — only the item id, field, and detector rule.
    lines.push(`- ⚠ secret in ${finding.itemId} field \`${finding.field}\` (detector: ${finding.rule}) — remove before publishing`);
    if (finding.remediation) lines.push(`  - ${finding.remediation}`);
  }
  if (g.secretFindingsTotal > g.secretFindings.length) {
    lines.push(`- +${g.secretFindingsTotal - g.secretFindings.length} more secret finding(s) not shown`);
  }
  for (const check of g.notChecked ?? []) lines.push(`- not checked: ${escapeLine(check)}`);
  return lines;
}

// ---------------------------------------------------------------------------
// Merge decisions — rendering (markdown / slack / agent-prompt / text)
// ---------------------------------------------------------------------------

/**
 * Render the pending merge-decisions section as markdown lines. Returns an empty
 * array when there are no pending receipts, so the common case stays quiet. Each
 * receipt lists its item id, the conflicting field names, and the discarded value
 * (truncated) so an agent resuming after a merge can see a peer's work was dropped.
 */
/**
 * How one receipt settled its scalar conflicts, phrased for a reader.
 *
 * The decision hangs on `conflictResolution`, never on whether a side happens
 * to be recorded. Under `stable_value_order` the driver picks by a
 * deterministic ordering of the values themselves, so no branch won — yet the
 * receipt still carries the side the caller *requested*. Reading that field as
 * the side kept is precisely the contradiction pm-cli fixed in GH-974, where a
 * receipt reported `preferred: ours` while retaining the other branch's value.
 * Reporting the requested side here would reintroduce it one layer up, and tell
 * an agent its peer's edit lost when the opposite may have happened.
 *
 * `latest_document_update` uses document recency and stable tie-breaking, also
 * independently of the requested branch. Both policies must name their rule.
 * A side is only meaningful under `preferred_side`; it is absent there only if
 * a receipt is malformed, which reads as unknown rather than as a branch.
 */
function mergeDecisionKeptPhrase(entry: MergeDecisionEntry): string {
  if (entry.conflictResolution === "stable_value_order") return "kept by stable value order";
  if (entry.conflictResolution === "latest_document_update") return "kept by latest document update";
  return entry.preferred === undefined ? "kept side unrecorded" : `kept ${entry.preferred}`;
}

/** Render pending receipt metadata and discarded values with explicit hidden-receipt totals. */
function renderMergeDecisionsMarkdown(m: MergeDecisionsSummary | undefined): string[] {
  if (mergeDecisionsIsEmpty(m)) return [];
  const lines: string[] = ["## \u26a0 Pending Merge Decisions", ""];
  const more = m!.pendingCount > m!.receipts.length ? ` (+${m!.pendingCount - m!.receipts.length} more)` : "";
  lines.push(`_${m!.pendingCount} pending receipt(s) — a peer agent's scalar edit was discarded by the field-aware merge driver and is not yet in committed history.${more}_`, "");
  for (const entry of m!.receipts) {
    const fields = entry.conflicts.map((c) => c.field).join(", ");
    lines.push(`- \`${entry.itemId}\` (${mergeDecisionKeptPhrase(entry)}) — fields: ${fields}`);
    for (const conflict of entry.conflicts) {
      lines.push(`  - \`${conflict.field}\` discarded: ${conflict.discarded}`);
    }
    lines.push(`  - reconcile with \`pm merge reconcile\``);
  }
  lines.push("");
  return lines;
}

/**
 * Render the pending merge-decisions section as Slack-formatted lines. Returns an
 * empty array when there are no pending receipts.
 */
function renderMergeDecisionsSlack(m: MergeDecisionsSummary | undefined): string[] {
  if (mergeDecisionsIsEmpty(m)) return [];
  const lines: string[] = ["*\u26a0 Pending Merge Decisions*", ""];
  const more = m!.pendingCount > m!.receipts.length ? ` _(+${m!.pendingCount - m!.receipts.length} more)_` : "";
  lines.push(`_${m!.pendingCount} pending receipt(s) — a peer's scalar edit was discarded and is not yet in committed history${more}_`, "");
  for (const entry of m!.receipts) {
    const fields = entry.conflicts.map((c) => c.field).join(", ");
    lines.push(`• \`${entry.itemId}\` (${mergeDecisionKeptPhrase(entry)}) — fields: ${fields}`);
    for (const conflict of entry.conflicts) {
      lines.push(`  • \`${conflict.field}\` discarded: ${conflict.discarded}`);
    }
    lines.push(`  • reconcile with \`pm merge reconcile\``);
  }
  lines.push("");
  return lines;
}

/**
 * Render the pending merge-decisions section as compact agent-prompt lines.
 * Returns an empty array when there are no pending receipts.
 */
/**
 * Trailing notice naming receipts omitted by {@link MERGE_DECISION_MAX_RECEIPTS}.
 *
 * `pendingCount` is the TRUE number of pending receipts while `receipts` is capped
 * for token cost, so a renderer that iterates `receipts` alone silently drops the
 * remainder — the exact silent loss this section exists to surface. Returns an
 * empty array when nothing was omitted.
 */
function mergeDecisionOmittedLines(m: MergeDecisionsSummary): string[] {
  const omitted = m.pendingCount - m.receipts.length;
  if (omitted <= 0) return [];
  return [`- \u26a0 ${omitted} further pending decision(s) not shown — run \`pm merge report\` for the full list`];
}

/** Render actionable merge warnings and retrieval hints for receipts omitted from an agent prompt. */
function renderMergeDecisionsAgentPrompt(m: MergeDecisionsSummary | undefined): string[] {
  if (mergeDecisionsIsEmpty(m)) return [];
  const lines: string[] = ["Pending merge decisions (a peer agent's scalar edit was discarded and is NOT in committed history — your context is compromised):"];
  for (const entry of m!.receipts) {
    const conflicts = entry.conflicts.map((c) => `${c.field}=${c.discarded}`).join(", ");
    lines.push(`- \u26a0 ${entry.itemId} (${mergeDecisionKeptPhrase(entry)}): discarded ${conflicts}`);
    lines.push(`  - run \`pm merge reconcile\` to record the decision in history`);
  }
  lines.push(...mergeDecisionOmittedLines(m!));
  return lines;
}

/** Compact text line for one merge-decision entry, shared by the text diverge renderer. */
function mergeDecisionEntryText(entry: MergeDecisionEntry): string {
  const conflicts = entry.conflicts.map((c) => `${c.field}=${c.discarded}`).join(", ");
  return `${entry.itemId} (${mergeDecisionKeptPhrase(entry)}): ${conflicts}`;
}

/**
 * Inline marker prepended to an item line when the item has a pending merge-decision
 * receipt. Uses the same \u26a0 warning glyph the file already uses for fence and
 * secret warnings, so the annotation convention stays consistent across sections.
 */
function mergeMarker(item: BriefItem): string {
  return item.mergeCompromised ? "\u26a0 merge " : "";
}


/** Render budget omissions consistently without implying dropped sections are complete. */
function renderBriefOmissions(brief: AgentBrief): string[] {
  if (!brief.omissions) return [];
  const counts = Object.entries(brief.omissions.sections).map(([section, count]) => `${section}=${count}`).join(", ");
  return [
    `Omitted section entries: ${counts || "0"}.${brief.omissions.shortenedFields ? " Display fields shortened (…)." : ""}`,
    `Retrieve full context: ${brief.omissions.retrieve}`,
    "",
  ];
}

/** Render the markdown brief, rechecking its ceiling when the format or input changes. */
export function renderMarkdownBrief(brief: AgentBrief): string {
  return renderBrief(brief, "markdown");
}

/** Assemble the markdown sections and disclosure for the budget measurement pass. */
function renderMarkdownBriefContent(brief: AgentBrief): string {
  const lines: string[] = [
    "# pm brief",
    "",
    `Generated: ${brief.generatedAt}`,
    `Workspace: ${brief.workspace.root} | pm ${brief.workspace.pmVersion} | items ${brief.workspace.itemCount}`,
    `Budget: requested ${brief.budget.requestedTokens}, estimated ${brief.budget.estimatedTokens}, truncated ${brief.budget.truncated}`,
    "",
  ];
  if (brief.insights?.length) {
    lines.push("## Brief Insights", "");
    for (const insight of brief.insights) {
      const suggestion = insight.suggestion ? ` | suggestion: \`${insight.suggestion}\`` : "";
      lines.push(`- ${insight.level}: ${escapeLine(insight.message)}${suggestion}`);
    }
    lines.push("");
  }
  lines.push("## Next Work", "");
  if (brief.next.length === 0) lines.push("_No open work matched the filters._");
  for (const item of brief.next) lines.push(`- ${mergeMarker(item)}${item.id}: ${escapeLine(item.title)} (${itemState(item)}) - ${item.whyNow}; score ${item.rankingScore}; confidence ${item.confidence}`);
  lines.push("", "## Focus", "");
  if (brief.focus.length === 0) lines.push("_No focus items._");
  for (const item of brief.focus) {
    lines.push(`- ${mergeMarker(item)}${item.id}: ${escapeLine(item.title)} (${itemState(item)})`);
    if (item.requiredContext.length > 0) lines.push(`  - context: ${item.requiredContext.join(", ")}`);
  }
  lines.push("", "## Blockers", "");
  if (brief.blockers.length === 0) lines.push(noBlockers(brief));
  for (const blocker of brief.blockers) {
    const label = blocker.title ? `${blocker.blockedBy} ${escapeLine(blocker.title)}` : blocker.blockedBy;
    const status = blocker.status ? ` (${blocker.status})` : "";
    lines.push(`- ${blocker.itemId} ${blocker.kind} ${label}${status}`);
  }
  lines.push("", "## Risks", "");
  if (brief.risks.length === 0) lines.push("_No risks detected from visible pm metadata._");
  for (const risk of brief.risks) lines.push(`- ${risk.severity}: ${risk.itemId} - ${riskText(risk)}`);
  lines.push("", "## Stale Context", "");
  if (brief.staleContext.length === 0) lines.push("_No stale open items detected._");
  for (const stale of brief.staleContext) lines.push(`- ${stale.itemId}: ${escapeLine(stale.title)} - ${stale.daysStale} day(s) stale`);
  lines.push("", "## Momentum", "");
  lines.push(...renderMomentumLines(brief.momentum, "markdown"));
  if (brief.recentActivity?.length) {
    lines.push("", "## Recent Activity", "");
    for (const entry of brief.recentActivity) lines.push(renderActivityLine(entry, false));
  }
  lines.push(...renderGovernanceSections(brief.governance, false));
  lines.push(...renderMergeDecisionsMarkdown(brief.mergeDecisions));
  lines.push("", "## Recommended PM Updates", "");
  if (brief.recommendedPmUpdates.length === 0) lines.push("_No update suggestions._");
  for (const update of brief.recommendedPmUpdates) lines.push(`- ${update.itemId}: \`${update.command}\` - ${update.reason}`);
  lines.push("");
  lines.push(...renderBriefOmissions(brief));
  return `${lines.join("\n")}\n`;
}

/** Render the slack brief, rechecking its ceiling when the format or input changes. */
export function renderSlackBrief(brief: AgentBrief): string {
  return renderBrief(brief, "slack");
}

/** Assemble the slack sections and disclosure for the budget measurement pass. */
function renderSlackBriefContent(brief: AgentBrief): string {
  const header = `*pm brief* — ${brief.generatedAt}`;
  const meta = `_${brief.workspace.root} | pm ${brief.workspace.pmVersion} | items ${brief.workspace.itemCount}_ (budget ${brief.budget.requestedTokens} ≈ ${brief.budget.estimatedTokens}${brief.budget.truncated ? ", trimmed" : ""})`;
  const lines: string[] = [header, meta, ""];
  if (brief.insights?.length) {
    lines.push("*Brief Insights*");
    for (const insight of brief.insights) {
      const suggestion = insight.suggestion ? ` — \`${insight.suggestion}\`` : "";
      lines.push(`• ${insight.level}: ${escapeLine(insight.message)}${suggestion}`);
    }
    lines.push("");
  }
  lines.push("*Next Work*");
  if (brief.next.length === 0) lines.push("_No open work matched the filters._");
  for (const item of brief.next) lines.push(`• ${mergeMarker(item)}\`${item.id}\` ${escapeLine(item.title)} (${itemState(item)}) — ${item.whyNow}; score ${item.rankingScore}; confidence ${item.confidence}`);
  lines.push("", "*Focus*");
  if (brief.focus.length === 0) lines.push("_No focus items._");
  for (const item of brief.focus) {
    const context = item.requiredContext.length > 0 ? ` — context: ${item.requiredContext.join(", ")}` : "";
    lines.push(`• ${mergeMarker(item)}\`${item.id}\` ${escapeLine(item.title)} (${itemState(item)})${context}`);
  }
  lines.push("", "*Blockers*");
  if (brief.blockers.length === 0) lines.push(noBlockers(brief));
  for (const blocker of brief.blockers) {
    const label = blocker.title ? ` ${escapeLine(blocker.title)}` : "";
    const status = blocker.status ? ` (${blocker.status})` : "";
    lines.push(`• \`${blocker.itemId}\` ${blocker.kind} \`${blocker.blockedBy}\`${label}${status}`);
  }
  lines.push("", "*Risks*");
  if (brief.risks.length === 0) lines.push("_No risks detected from visible pm metadata._");
  for (const risk of brief.risks) lines.push(`• ${risk.severity}: \`${risk.itemId}\` — ${riskText(risk)}`);
  lines.push("", "*Stale Context*");
  if (brief.staleContext.length === 0) lines.push("_No stale open items detected._");
  for (const stale of brief.staleContext) {
    lines.push(`• \`${stale.itemId}\` ${escapeLine(stale.title)} — ${stale.daysStale} day(s) stale`);
  }
  lines.push("", "*Momentum*");
  lines.push(...renderMomentumLines(brief.momentum, "slack"));
  if (brief.recentActivity?.length) {
    lines.push("", "*Recent Activity*");
    for (const entry of brief.recentActivity) lines.push(renderActivityLine(entry, true));
  }
  lines.push(...renderGovernanceSections(brief.governance, true));
  lines.push(...renderMergeDecisionsSlack(brief.mergeDecisions));
  lines.push("", "*Recommended PM Updates*");
  if (brief.recommendedPmUpdates.length === 0) lines.push("_No update suggestions._");
  for (const update of brief.recommendedPmUpdates) lines.push(`• \`${update.itemId}\` \`${update.command}\` — ${update.reason}`);
  lines.push("");
  lines.push(...renderBriefOmissions(brief));
  return `${lines.join("\n")}\n`;
}

/** Render the prompt brief, rechecking its ceiling when the format or input changes. */
export function renderAgentPrompt(brief: AgentBrief): string {
  return renderBrief(brief, "prompt");
}

/** Assemble the prompt sections and disclosure for the budget measurement pass. */
function renderAgentPromptContent(brief: AgentBrief): string {
  const lines: string[] = [
    "You are continuing work in a pm-managed project.",
    "",
    "Use pm as the source of truth. Before editing, inspect the listed item(s), keep pm history current, and update or close items with concrete evidence after verification.",
    "",
    "Context budget:",
    `- requested=${brief.budget.requestedTokens} estimated=${brief.budget.estimatedTokens} truncated=${brief.budget.truncated}`,
    `- workspace=${brief.workspace.root} pm=${brief.workspace.pmVersion} items=${brief.workspace.itemCount}`,
    "",
    "Next work:",
  ];
  if (brief.next.length === 0) lines.push("- No open work matched the filters.");
  for (const item of brief.next) {
    lines.push(`- ${mergeMarker(item)}${item.id}: ${escapeLine(item.title)} (${itemState(item)}) because ${item.whyNow}; score=${item.rankingScore}; confidence=${item.confidence}`);
  }
  lines.push("", "Focus context:");
  if (brief.focus.length === 0) lines.push("- No explicit focus item.");
  for (const item of brief.focus.slice(0, 5)) {
    const context = item.requiredContext.length > 0 ? ` context=${item.requiredContext.join(",")}` : "";
    lines.push(`- ${mergeMarker(item)}${item.id}: ${escapeLine(item.title)}${context}`);
  }
  lines.push("", "Blockers and risks:");
  if (brief.blockers.length === 0 && brief.risks.length === 0) lines.push("- No visible blockers or metadata risks.");
  for (const blocker of brief.blockers.slice(0, 5)) {
    const label = blocker.title ? `${blocker.blockedBy} ${escapeLine(blocker.title)}` : blocker.blockedBy;
    lines.push(`- blocker: ${blocker.itemId} ${blocker.kind} ${label}`);
  }
  for (const risk of brief.risks.slice(0, 5)) {
    lines.push(`- ${risk.severity} risk: ${risk.itemId} ${riskText(risk)}`);
  }
  const govLines = renderGovernanceAgentPrompt(brief.governance);
  if (govLines.length > 0) {
    lines.push("");
    lines.push(...govLines);
  }
  const mergeLines = renderMergeDecisionsAgentPrompt(brief.mergeDecisions);
  if (mergeLines.length > 0) {
    lines.push("");
    lines.push(...mergeLines);
  }
  lines.push("", "Suggested pm commands:");
  if (brief.recommendedPmUpdates.length === 0) lines.push("- No suggested pm updates.");
  for (const update of brief.recommendedPmUpdates.slice(0, 5)) {
    lines.push(`- ${update.command} # ${update.reason}`);
  }
  if (brief.recentActivity?.length) {
    lines.push("", "Recent activity:");
    for (const entry of brief.recentActivity.slice(0, 5)) lines.push(renderActivityLine(entry, false));
  }
  if (brief.momentum.closedCount > 0) {
    const m = brief.momentum;
    const cycle = m.cycleTime ? `, median cycle ${formatScoreValue(m.cycleTime.medianDays)}d (p90 ${formatScoreValue(m.cycleTime.p90Days)}d)` : "";
    lines.push("", "Recent momentum:");
    lines.push(`- Closed ${m.closedCount} item(s) in the last ${m.windowDays} day(s); throughput ${String(m.throughputPerDay)}/day${cycle}.`);
  }
  lines.push("", "Working rules:");
  lines.push("- Do not assume context outside pm items and linked files.");
  lines.push("- Prefer the highest-ranked unblocked prerequisite before dependent work.");
  lines.push("- Record meaningful decisions, tests, and blockers in pm before handing off.");
  lines.push(...renderBriefOmissions(brief));
  return `${lines.join("\n")}\n`;
}

/**
 * Read every tracker item through the current canonical CLI contract.
 *
 * The command selects every lifecycle status, full metadata plus bodies,
 * strict source reads, no row truncation, and unbounded universal output. The
 * returned JSON is still treated as untrusted: {@link parsePmItemsOutput}
 * requires the SDK certificate and the supplemental receipts tracked in
 * pm-cli#1078 before any row reaches brief generation.
 *
 * The injectable process boundary lets tests prove the exact argv without
 * replacing JSON parsing or completeness certification.
 *
 * @param pmRoot - Tracker storage root passed through the host-owned
 * `--pm-path` option.
 * @param spawn - Process boundary; defaults to the resolved project-local pm
 * CLI and is replaced only by the exact-argv unit test.
 * @returns Every certified full item row, including terminal work.
 * @throws {CommandError} When the CLI fails or its output cannot prove a
 * complete corpus.
 */
export function readPmItems(
  pmRoot: string,
  spawn: (args: string[]) => SpawnSyncReturns<string> = spawnPm,
): PmItem[] {
  const result = spawn([
    PM_PATH_OPTION,
    pmRoot,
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
  if (result.status !== 0) {
    throw pmProcessError(result, "`pm list --all` complete-corpus read failed");
  }
  return parsePmItemsOutput(result.stdout);
}

/**
 * The client of the running pm process. It knows the item types of all packages
 * and does not load them again, as a second pm process would. A client without
 * the packages would leave out every item of such a type.
 */
function hostClient(ctx: CommandHandlerContext): PmClient {
  return ctx.sdk?.client ?? new PmClient({ pmRoot: ctx.pm_root });
}

/** The items that pm's own duplicate search would read: those of types that the tracker defines, not an extension. */
async function itemsOfOwnTypes(pmRoot: string, items: readonly ItemMetadata[]): Promise<ItemMetadata[]> {
  const folders = resolveItemTypeRegistry(await readSettings(pmRoot)).type_to_folder;
  return items.filter((item) => Object.hasOwn(folders, item.type));
}

/** Read every item in this process. The SDK proves that the list is complete. */
async function readWorkspaceItems(ctx: CommandHandlerContext): Promise<ItemMetadata[]> {
  return certifyCompleteListResult(await hostClient(ctx).listAllComplete({ includeBody: true })).items;
}

/** Narrow an `unknown` JSON value to a plain record, so receipt fields can be
 * read without `as` casts sprinkled through the caller. Arrays are excluded on
 * purpose: a JSON array is a legacy bare-rows answer, not a receipt-bearing
 * envelope. */
function asRecord(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

/** Render one receipt value for a refusal signal, preserving missing fields as
 * an explicit marker and every present JSON value in its canonical encoding. */
function describeSignalValue(value: unknown): string {
  return value === undefined ? "<missing>" : JSON.stringify(value);
}

/** Collect current receipt contradictions not yet rejected by the public SDK
 * complete-list certifier.
 *
 * `inspectCompleteListResult` owns source status, filters, pagination,
 * projection, row counts, budget-compaction disclosures, and item identities.
 * pm CLI 2026.8.21 still certifies absent/contradictory omission and read-output
 * receipts and ignores unreadable counters behind `status: complete` (upstream
 * issue #1078). These checks are deliberately limited to that verified delta
 * so the SDK remains the single source of truth for the rest of the contract.
 *
 * @param record - The parsed canonical list envelope.
 * @returns Independently actionable receipt contradictions, empty when the
 * supplemental contract is satisfied. */
function collectSupplementalCompleteListSignals(record: Record<string, unknown>): string[] {
  const signals: string[] = [];
  const completeness = asRecord(record.completeness);
  for (const field of ["unreadable_item_count", "unreadable_directory_count"] as const) {
    const value = completeness?.[field];
    if (!Number.isSafeInteger(value) || value !== 0) {
      signals.push(`completeness.${field}=${describeSignalValue(value)}`);
    }
  }

  const omission = asRecord(record.omission_receipt);
  if (omission === undefined) {
    signals.push("omission_receipt=<missing>");
  } else {
    if (omission.has_omissions !== false) {
      signals.push(`omission_receipt.has_omissions=${describeSignalValue(omission.has_omissions)}`);
    }
    if (!Number.isSafeInteger(omission.omitted_field_group_count) || omission.omitted_field_group_count !== 0) {
      signals.push(`omission_receipt.omitted_field_group_count=${describeSignalValue(omission.omitted_field_group_count)}`);
    }
    if (!Array.isArray(omission.omitted_field_groups) || omission.omitted_field_groups.length !== 0) {
      signals.push(`omission_receipt.omitted_field_groups=${describeSignalValue(omission.omitted_field_groups)}`);
    }
  }

  const readOutput = asRecord(record.read_output);
  if (readOutput === undefined) {
    signals.push("read_output=<missing>");
  } else {
    for (const [field, expected] of [
      ["contract_version", 1],
      ["command", "list"],
      ["within_budget", true],
      ["strings_compacted", false],
      ["rows_compacted", false],
      ["result_omitted", false],
    ] as const) {
      if (readOutput[field] !== expected) {
        signals.push(`read_output.${field}=${describeSignalValue(readOutput[field])}`);
      }
    }
    const dimensions = readOutput.requested_dimensions;
    if (!Array.isArray(dimensions)) {
      signals.push("read_output.requested_dimensions=<missing>");
    } else {
      for (const required of ["include", "amount", "cost"] as const) {
        if (!dimensions.includes(required)) signals.push(`read_output.requested_dimensions missing ${required}`);
      }
    }
  }

  if (record.output_budget_truncation !== undefined) signals.push("output_budget_truncation=<present>");
  if (record.output_budget_exceeded !== undefined) signals.push("output_budget_exceeded=<present>");
  return signals;
}

/** Turn complete-list findings into the error `parsePmItemsOutput`
 * throws. The message names every signal and the `count` vs `total` split so
 * the operator can see how much of the workspace the refused answer carried. */
function refuseIncompleteList(signals: string[], record: Record<string, unknown> | undefined): never {
  const count = record && typeof record.count === "number" ? record.count : "unknown";
  const total = record && typeof record.total === "number" ? record.total : "unknown";
  throw new CommandError(
    `pm list --all complete-corpus answer was refused: ${signals.join("; ")}; count=${count} of total=${total}. `
      + "A brief built from a partial workspace read would silently misrepresent it; retry with canonical full, strict, unbounded output instead of exporting half a workspace.",
  );
}

/**
 * Parse and certify one canonical list JSON envelope.
 *
 * The public SDK inspection owns the shared complete-list policy. A narrow
 * package supplement refuses the 2026.8.21 receipt gaps reproduced in
 * pm-cli#1078; once that SDK issue ships, those checks can be removed without
 * changing callers. Bare arrays and the historical `results` fallback are
 * intentionally rejected because neither carries certifiable full rows.
 *
 * @param output - Raw stdout from the canonical complete-corpus CLI call.
 * @returns Certified full item rows without filtering or projection.
 * @throws {CommandError} When JSON is malformed or any completeness proof is
 * absent, contradictory, bounded, compacted, filtered, or identity-unsafe.
 */
export function parsePmItemsOutput(output: string): PmItem[] {
  const parsed = parsePmJson(output, "item");
  const record = asRecord(parsed);
  if (record === undefined) {
    refuseIncompleteList(
      ["invalid_envelope: answer is a bare JSON array or non-object, so it carries no receipt"],
      undefined,
    );
  }
  const sdkInspection = inspectCompleteListResult(record);
  const signals = [
    ...sdkInspection.findings.map((finding) => `${finding.code}: ${finding.message}`),
    ...collectSupplementalCompleteListSignals(record),
  ];
  if (signals.length > 0) refuseIncompleteList(signals, record);
  return certifyCompleteListResult(record).items;
}

/** The version of the pm that this package runs with. */
function pmVersion(): string {
  return (JSON.parse(readFileSync(new URL(import.meta.resolve("@unbrained/pm-cli/package.json")), "utf8")) as { version: string }).version;
}

/** Mask the user and password of an address of any scheme that a diagnostic quotes. */
function redactDiagnostic(message: string): string {
  return message.replace(/\b([a-z][a-z\d+.-]*:\/\/)[^@/?#\s"<>]+@/giu, "$1[redacted]@");
}

/** Preserve the CLI diagnostic or report why its process could not provide one. */
function pmProcessError(result: SpawnSyncReturns<string>, fallback: string): CommandError {
  return new CommandError(redactDiagnostic(result.stderr?.trim() || result.error?.message || fallback));
}

/**
 * Parse either raw pm JSON stream and say why it failed.
 *
 * The parser quotes a few characters around the error and can cut an address on either side. A visible part of a
 * password still has the `://` before it or the `@` after it, so a quote with one of them is left out as a whole.
 * The reason and every other quote stay.
 */
function parsePmJson(output: string, subject: "item" | "activity"): unknown {
  try {
    return JSON.parse(output);
  } catch (error) {
    const detail = (error as SyntaxError).message.replace(/, (?:\.{3})?"[^]*(?::\/\/|@)[^]*"(?:\.{3})? is not/u, ", the output is not");
    throw new CommandError(`Unable to parse pm ${subject} JSON: ${detail}`);
  }
}

/** Run the project-local pm CLI through Node so Windows never has to execute an npm `.cmd` shim. */
function spawnPm(args: string[]): SpawnSyncReturns<string> {
  return spawnSync(process.execPath, [PM_CLI_ENTRY, ...args], {
    encoding: "utf-8",
    maxBuffer: 64 * 1024 * 1024,
  });
}

/**
 * Ask the CLI's canonical `pm next` scorer for its ranked order so `brief`/`brief
 * next` agree with `pm next` on the top-ranked item (companion gyi1). Returns the
 * recommended item first, then ready work, work that others hold, and blocked work,
 * deduplicated. On any failure it returns an empty list so callers transparently fall back to the local
 * evidence scorer rather than hard-failing.
 */
export function readNextOrderedIds(pmRoot: string, options: { limit?: number; assignee?: string } = {}): string[] {
  const args = [PM_PATH_OPTION, pmRoot, "next", "--json"];
  if (options.limit && Number.isFinite(options.limit)) args.push("--limit", String(Math.max(1, Math.floor(options.limit))));
  if (options.assignee) args.push("--assignee", options.assignee);
  const result = spawnPm(args);
  if (result.status !== 0) return [];
  return parseNextOrderedIdsOutput(result.stdout);
}

/** The same order from the SDK, in this process. A failure leaves the order to the evidence scorer, as above. */
async function readNextOrder(ctx: CommandHandlerContext, options: { limit: number; assignee?: string }): Promise<string[]> {
  try {
    return nextOrderedIds(await hostClient(ctx).next({ limit: String(Math.max(1, options.limit)), ...(options.assignee ? { assignee: options.assignee } : {}) }));
  } catch {
    return [];
  }
}

/** Normalize the canonical `pm next --json` envelope into a stable, deduplicated id order. */
export function parseNextOrderedIdsOutput(output: string): string[] {
  try {
    return nextOrderedIds(JSON.parse(output));
  } catch {
    return [];
  }
}

/** Read the ids of an answer of `pm next` in their order. */
function nextOrderedIds(parsed: unknown): string[] {
  if (!parsed || typeof parsed !== "object") return [];
  const record = parsed as { recommended?: { id?: unknown } | null; ready?: unknown; held_by_others?: unknown; blocked?: unknown };
  const idOf = (entry: unknown): string | undefined => {
    if (!entry || typeof entry !== "object") return undefined;
    const id = (entry as { id?: unknown }).id;
    return typeof id === "string" && id.length > 0 ? id : undefined;
  };
  const ordered: string[] = [];
  const recommendedId = idOf(record.recommended);
  if (recommendedId) ordered.push(recommendedId);
  for (const bucket of [record.ready, record.held_by_others, record.blocked]) {
    if (!Array.isArray(bucket)) continue;
    for (const entry of bucket) {
      const id = idOf(entry);
      if (id) ordered.push(id);
    }
  }
  return uniqueStrings(ordered);
}

/** Read bounded activity from the canonical CLI, degrading unavailable history to an empty section. */
export function readRecentActivity(pmRoot: string, limit = 10): BriefActivity[] {
  const safeLimit = Math.max(1, Math.min(limit, 100));
  const result = spawnPm([PM_PATH_OPTION, pmRoot, "activity", "--json", "--compact", "--limit", String(safeLimit)]);
  if (result.status !== 0) return [];
  return parseRecentActivityOutput(result.stdout, safeLimit);
}

/** Parse compact `pm activity --json` output while dropping malformed advisory rows. */
export function parseRecentActivityOutput(output: string, limit = 10): BriefActivity[] {
  const safeLimit = Math.max(1, Math.min(limit, 100));
  let parsed: unknown;
  try {
    parsed = JSON.parse(output);
  } catch {
    return [];
  }
  const entries = (parsed as { compact_activity?: unknown[] })?.compact_activity ?? (parsed as { activity?: unknown[] })?.activity ?? [];
  if (!Array.isArray(entries)) return [];
  return entries
    .map((entry) => {
      if (!entry || typeof entry !== "object") return null;
      const record = entry as Record<string, unknown>;
      const timestamp = text(record.ts) || text(record.timestamp);
      if (!timestamp) return null;
      return {
        timestamp,
        author: text(record.author) || undefined,
        operation: text(record.op) || text(record.operation) || "activity",
        itemId: text(record.id) || text(record.item_id) || undefined,
        message: text(record.msg) || text(record.message) || undefined,
      } as BriefActivity;
    })
    .filter((entry): entry is BriefActivity => Boolean(entry))
    .slice(0, safeLimit);
}

/**
 * Read full activity entries (with JSON-Patch payloads) since a checkpoint via
 * `pm activity --json --full --from <from> [--to] [--author] --limit <n>`. Mirrors
 * the spawnSync/CommandError idioms of `readRecentActivity` and `readPmItems`.
 * Returns normalized `DeltaActivityEntry[]` sorted ascending by ts so the
 * classifier can walk each item's events chronologically.
 */
export function readActivitySince(
  pmRoot: string,
  options: { from: string; to?: string; author?: string; limit?: number },
): DeltaActivityEntry[] {
  const requested = Math.floor(options.limit ?? 1000);
  const limit = Number.isFinite(requested) ? Math.max(1, Math.min(requested, 5000)) : 1000;
  const args = [PM_PATH_OPTION, pmRoot, "activity", "--json", "--full", "--from", options.from];
  if (options.to) args.push("--to", options.to);
  if (options.author) args.push("--author", options.author);
  args.push("--limit", String(limit));
  const result = spawnPm(args);
  if (result.status !== 0) {
    throw pmProcessError(result, "`pm activity --json --full` failed");
  }
  return parseActivitySinceOutput(result.stdout);
}

/** Parse full activity output into chronological delta entries, failing loudly on malformed JSON. */
export function parseActivitySinceOutput(output: string): DeltaActivityEntry[] {
  const parsed = parsePmJson(output, "activity");
  if (!parsed || typeof parsed !== "object") return [];
  const record = parsed as Record<string, unknown>;
  const entries = record.activity;
  if (!Array.isArray(entries)) return [];
  const normalized: DeltaActivityEntry[] = [];
  for (const entry of entries) {
    if (!entry || typeof entry !== "object") continue;
    const r = entry as Record<string, unknown>;
    const ts = text(r.ts);
    const id = text(r.id);
    if (!ts || !id) continue;
    const patch = Array.isArray(r.patch)
      ? (r.patch as DeltaActivityEntry["patch"])
      : undefined;
    normalized.push({
      ts,
      author: text(r.author) || undefined,
      op: text(r.op) || "activity",
      id,
      patch,
      before_hash: text(r.before_hash) || undefined,
      after_hash: text(r.after_hash) || undefined,
      message: text(r.message) || undefined,
    });
  }
  normalized.sort((a, b) => compareText(a.ts, b.ts));
  return normalized;
}



/** JSON-Patch paths that represent a dependency/relationship edit, across pm
 * versions and extension schemas. Real pm 2026.7.22 uses `/metadata/dependencies`. */
function isDependencyPath(path: string): boolean {
  for (const root of ["/metadata/dependencies", "/metadata/blocked_by", "/metadata/relationships", "/metadata/deps", "/relationships"]) {
    if (path === root || path.startsWith(`${root}/`)) return true;
  }
  return false;
}

/**
 * Pure classifier: groups full activity entries by item id and aggregates all
 * events in the window into one `DeltaItemChange` per changed item, joined with
 * the current state in `itemsById`. Deterministic ordering puts the most
 * decision-relevant changes first, then applies a token/item budget.
 */
export function buildDelta(
  entries: DeltaActivityEntry[],
  itemsById: Map<string, PmItem>,
  options: {
    since: string;
    statusRegistry?: RuntimeStatusRegistry;
    until?: string;
    author?: string;
    generatedAt?: string;
    workspace?: string;
    pmVersion?: string;
    maxItems?: number;
    tokenBudget?: number;
    format?: string;
  } = { since: "" },
): DeltaSummary {
  const generatedAt = options.generatedAt ?? new Date().toISOString();
  const statusRegistry = options.statusRegistry ?? DEFAULT_STATUS_REGISTRY;

  const byId = new Map<string, DeltaActivityEntry[]>();
  for (const entry of entries) {
    let bucket = byId.get(entry.id);
    if (!bucket) {
      bucket = [];
      byId.set(entry.id, bucket);
    }
    bucket.push(entry);
  }

  const items: DeltaItemChange[] = [];
  for (const [id, rawEvents] of byId) {
    const events = [...rawEvents].sort((a, b) => compareText(a.ts, b.ts));
    const item = itemsById.get(id);

    let created = false;
    let closed = false;
    let canceled = false;
    let reopened = false;
    let latestLifecycle: "closed" | "canceled" | "reopened" | undefined;
    let closeReason: string | undefined;
    let retitled = false;
    let reassignedTo: string | undefined;
    let depsAdded = 0;
    let depsRemoved = 0;
    let notesAdded = 0;
    let commentsAdded = 0;
    let titleFromPatch: string | undefined;
    const statusValues: string[] = [];
    const priorityValues: number[] = [];

    for (const e of events) {
      const op = e.op;
      if (op === "create") {
        // Creation establishes the item's baseline, not field-level deltas: its
        // patch sets title/status/priority/assignee for the first time. Counting
        // those as retitled/reprioritized/reassigned/status-changed would flag
        // every new item as if it had been edited. Record only the `created` flag
        // (and a title fallback for items no longer in the workspace), then skip.
        created = true;
        if (e.patch && !titleFromPatch) {
          const titlePatch = e.patch.find((p) => p.path === "/metadata/title" || p.path === "/title");
          if (titlePatch && typeof titlePatch.value === "string") titleFromPatch = titlePatch.value;
        }
        continue;
      }
      if (op === "close") latestLifecycle = "closed";
      if (op === "cancel") latestLifecycle = "canceled";
      if (op === "reopen") latestLifecycle = "reopened";
      const opCountedNote = op === "note_add";
      const opCountedComment = op === "comment_add";
      if (opCountedNote) notesAdded++;
      if (opCountedComment) commentsAdded++;
      if (!e.patch) continue;
      for (const p of e.patch) {
        const path = p.path;
        const pop = p.op;
        if (typeof path !== "string") continue;
        if (path === "/metadata/status") {
          if (typeof p.value === "string") {
            statusValues.push(p.value);
            const status = normalizeLifecycleStatus(p.value, statusRegistry);
            if (isClosedStatus(status, statusRegistry)) latestLifecycle = statusRegistry.terminal_canceled_statuses.has(status) ? "canceled" : "closed";
            else if (statusRegistry.active_statuses.has(status) && (latestLifecycle === "closed" || latestLifecycle === "canceled")) latestLifecycle = "reopened";
          }
        }
        if (path === "/metadata/close_reason" && (pop === "add" || pop === "replace")) {
          if (typeof p.value === "string") closeReason = p.value;
        }
        if (path === "/metadata/priority" && (pop === "add" || pop === "replace")) {
          if (typeof p.value === "number") priorityValues.push(p.value);
        }
        if (path === "/metadata/title" || path === "/title") {
          retitled = true;
          if (typeof p.value === "string" && !titleFromPatch) titleFromPatch = p.value;
        }
        if (path === "/metadata/assignee" && (pop === "add" || pop === "replace")) {
          if (typeof p.value === "string") reassignedTo = p.value;
        }
        // Real pm (2026.7.22) stores all dependency kinds (depends_on/blocks/
        // blocked_by/related) in a single `/metadata/dependencies` array; older
        // shapes and extension schemas may use the other roots. Match them all.
        if (isDependencyPath(path)) {
          if (pop === "add") depsAdded++;
          // A `close`/`cancel` emits `remove /metadata/dependencies` as a
          // side-effect of tearing down edges — that is not a user-driven
          // dependency removal, so it must not surface as "-1 dep".
          else if (pop === "remove" && op !== "close" && op !== "cancel") depsRemoved++;
        }
        if (path === "/metadata/notes" || path.startsWith("/metadata/notes/")) {
          if (pop === "add" && !opCountedNote) notesAdded++;
        }
        if (path === "/metadata/comments" || path.startsWith("/metadata/comments/")) {
          if (pop === "add" && !opCountedComment) commentsAdded++;
        }
      }
    }

    closed = latestLifecycle === "closed";
    canceled = latestLifecycle === "canceled";
    reopened = latestLifecycle === "reopened";

    let statusTransition: { from?: string; to: string } | undefined;
    if (statusValues.length >= 1) {
      const distinct: string[] = [];
      for (const v of statusValues) {
        if (distinct.length === 0 || distinct[distinct.length - 1] !== v) distinct.push(v);
      }
      const to = statusValues[statusValues.length - 1];
      if (distinct.length >= 2) {
        statusTransition = { from: distinct[distinct.length - 2], to };
      } else {
        statusTransition = { to };
      }
    }

    let statusLabel: string | undefined;
    if (statusTransition) {
      const to = statusTransition.to;
      const from = statusTransition.from;
      if (to === "in_progress" && from !== "in_progress") statusLabel = "started";
      if (to === "blocked") statusLabel = "newly blocked";
      if (from === "blocked" && (to === "open" || to === "in_progress")) statusLabel = "unblocked";
    }
    if (reopened) statusLabel = "reopened";

    let priorityChange: { from?: string; to: number } | undefined;
    if (priorityValues.length >= 1) {
      const distinct: number[] = [];
      for (const v of priorityValues) {
        if (distinct.length === 0 || distinct[distinct.length - 1] !== v) distinct.push(v);
      }
      const to = priorityValues[priorityValues.length - 1];
      if (distinct.length >= 2) {
        priorityChange = { from: String(distinct[distinct.length - 2]), to };
      } else {
        priorityChange = { to };
      }
    }

    const title = item ? titleOf(item) : titleFromPatch ?? "(unknown/removed)";
    const type = item ? typeOf(item) : "Item";
    const currentStatus = item ? statusOf(item) : undefined;
    const currentPriority = item && typeof item.priority === "number" ? item.priority : undefined;
    const firstTs = events[0].ts;
    const lastTs = events[events.length - 1].ts;

    let changeRank = 4;
    if (created) changeRank = 0;
    else if (closed || canceled) changeRank = 1;
    else if (reopened) changeRank = 2;
    else if (statusTransition !== undefined || priorityChange !== undefined) changeRank = 3;

    items.push({
      id,
      title,
      type,
      currentStatus,
      currentPriority,
      created,
      closed,
      canceled,
      reopened,
      closeReason,
      statusTransition,
      statusLabel,
      priorityChange,
      retitled,
      reassigned: reassignedTo !== undefined ? { to: reassignedTo } : undefined,
      depsAdded,
      depsRemoved,
      notesAdded,
      commentsAdded,
      eventCount: events.length,
      firstTs,
      lastTs,
      changeRank,
    });
  }

  items.sort((a, b) => {
    if (a.changeRank !== b.changeRank) return a.changeRank - b.changeRank;
    const pa = typeof a.currentPriority === "number" ? a.currentPriority : 99;
    const pb = typeof b.currentPriority === "number" ? b.currentPriority : 99;
    if (pa !== pb) return pa - pb;
    const newestFirst = compareText(b.lastTs, a.lastTs);
    if (newestFirst !== 0) return newestFirst;
    return compareText(a.id, b.id);
  });

  // Lifecycle-category counts mirror primary-section membership so every count
  // equals the number of items rendered under that section (each item lands in
  // exactly one). retitled/reassigned/deps/notes/comments are cross-cutting
  // presence/sum counts surfaced on the same per-item line.
  const primaryCounts: Record<string, number> = {};
  for (const i of items) {
    const key = primaryDeltaSection(i);
    primaryCounts[key] = (primaryCounts[key] ?? 0) + 1;
  }
  const totals = {
    itemsChanged: items.length,
    events: entries.length,
    created: primaryCounts.Created ?? 0,
    closed: primaryCounts.Closed ?? 0,
    canceled: primaryCounts.Canceled ?? 0,
    reopened: primaryCounts.Reopened ?? 0,
    statusChanged: primaryCounts["Status changes"] ?? 0,
    reprioritized: primaryCounts.Reprioritized ?? 0,
    retitled: items.filter((i) => i.retitled).length,
    reassigned: items.filter((i) => i.reassigned !== undefined).length,
    depsAdded: items.reduce((n, i) => n + i.depsAdded, 0),
    depsRemoved: items.reduce((n, i) => n + i.depsRemoved, 0),
    notes: items.reduce((n, i) => n + i.notesAdded, 0),
    comments: items.reduce((n, i) => n + i.commentsAdded, 0),
  };

  const summary: DeltaSummary = {
    since: options.since,
    until: options.until,
    author: options.author,
    generatedAt,
    workspace: options.workspace ?? ".agents/pm",
    pmVersion: options.pmVersion ?? "unknown",
    totals,
    items,
  };

  applyDeltaBudget(summary, options.maxItems ?? 40, options.tokenBudget ?? 4000, options.format);
  return summary;
}

/** Estimate the token cost of a summary rendered in the SAME format the caller
 * will emit, so the budget constrains the actual output (not always markdown). */
function estimateDeltaTokens(summary: DeltaSummary, format?: string): number {
  const rendered =
    format === "json" ? `${JSON.stringify(summary, null, 2)}\n`
    : format === "text" ? renderTextDelta(summary)
    : format === "slack" ? renderSlackDelta(summary)
    : renderMarkdownDelta(summary);
  return estimateTokens(rendered);
}

/** Record the retained prefix and measure its final rendered size after recording omissions. */
function recordReportBudget<T>(
  summary: { items: T[]; truncated?: boolean; omittedItems?: number; budget?: { requestedTokens: number; estimatedTokens: number } },
  working: T[],
  tokenBudget: number,
  probe: (items: T[]) => number,
): void {
  const omitted = summary.items.length - working.length;
  summary.items = working;
  summary.truncated = omitted > 0 ? true : undefined;
  summary.omittedItems = omitted > 0 ? omitted : undefined;
  summary.budget = { requestedTokens: tokenBudget, estimatedTokens: probe(working) };
}

/**
 * Shrink `summary.items` in place until the rendered output fits `tokenBudget`.
 *
 * Keeps at most `maxItems` changes (floored at 1, since a cap of 0 would slice
 * from the end of the array and report nothing), then drops the last item
 * repeatedly until the estimated token count of the rendered summary is within
 * budget — always retaining at least one item so an over-budget request still
 * reports something. Mutates the summary's `items`, `truncated`, `omittedItems`
 * and `budget` fields so the renderer downstream reads the same truncation the
 * budget enforced.
 *
 * @param summary - Delta summary mutated in place to reflect the applied budget.
 * @param maxItems - Hard cap on item count before token fitting. A non-finite value
 *   falls back to 40; any finite value is floored at 1, so a cap of 0 or a negative
 *   cap still reports one item rather than slicing from the end of the array.
 * @param tokenBudget - Upper bound on the estimated tokens of the rendered output.
 * @param format - Output format passed to the token estimator so the probe matches the real render.
 */
function applyDeltaBudget(summary: DeltaSummary, maxItems: number, tokenBudget: number, format?: string): void {
  const full = summary.items;
  // Guard the exported API: maxItems <= 0 must not slice from the end.
  const cap = Math.max(1, Math.floor(Number.isFinite(maxItems) ? maxItems : 40));
  let working = full.slice(0, cap);
  const probe = (items: DeltaItemChange[]) => estimateDeltaTokens({ ...summary, items }, format);
  if (working.length > 1 && probe(working) > tokenBudget) {
    while (working.length > 1 && probe(working) > tokenBudget) {
      working = working.slice(0, -1);
    }
  }
  recordReportBudget(summary, working, tokenBudget, probe);
}

/**
 * Render one item's change set as the human-readable summary line each renderer
 * appends after the id and title.
 *
 * Joins only the transitions the change actually carries — created, closed (with
 * its reason), canceled, reopened, status/priority moves, retitle, reassign,
 * dependency and note/comment counts — so a quiet item still reads as its raw
 * event count rather than an empty parenthetical.
 *
 * @param change - Per-item delta record summarised from the activity event log.
 * @returns Semicolon-joined phrase such as `created; status open → in_progress`.
 */
function describeDeltaItem(change: DeltaItemChange): string {
  const parts: string[] = [];
  if (change.created) parts.push("created");
  if (change.closed) {
    parts.push("closed");
    if (change.closeReason) parts.push(`(${change.closeReason})`);
  }
  if (change.canceled) parts.push("canceled");
  if (change.reopened) parts.push("reopened");
  if (change.statusTransition) {
    const t = change.statusTransition;
    const from = t.from ? `${t.from} → ${t.to}` : `→ ${t.to}`;
    parts.push(`status ${from}`);
  }
  if (change.statusLabel) parts.push(change.statusLabel);
  if (change.priorityChange) {
    const p = change.priorityChange;
    parts.push(p.from ? `priority ${p.from} → ${p.to}` : `priority → ${p.to}`);
  }
  if (change.retitled) parts.push("retitled");
  if (change.reassigned) parts.push(`assigned → ${change.reassigned.to}`);
  if (change.depsAdded > 0) parts.push(`+${change.depsAdded} dep${change.depsAdded === 1 ? "" : "s"}`);
  if (change.depsRemoved > 0) parts.push(`-${change.depsRemoved} dep${change.depsRemoved === 1 ? "" : "s"}`);
  if (change.notesAdded > 0) parts.push(`${change.notesAdded} note${change.notesAdded === 1 ? "" : "s"}`);
  if (change.commentsAdded > 0) parts.push(`${change.commentsAdded} comment${change.commentsAdded === 1 ? "" : "s"}`);
  const detail = parts.length > 0 ? parts.join("; ") : `${change.eventCount} event${change.eventCount === 1 ? "" : "s"}`;
  return detail;
}

/**
 * Quote a word of a command to copy, only when needed. Double quotes mean the same in a POSIX shell, PowerShell and
 * the Windows Command Prompt; single quotes take over for the characters that double quotes do not protect.
 */
function quoteWord(word: string): string {
  if (/^[\w.:+@%/=-]+$/u.test(word)) return word;
  return /["$`\\!]/u.test(word) ? `'${word.replaceAll("'", String.raw`'\''`)}'` : `"${word}"`;
}

/** Build a refresh command that reproduces the delta window and author filter. */
function deltaRefreshCommand(summary: DeltaSummary): string {
  const parts = ["pm", "brief", "since", summary.since];
  if (summary.until) parts.push("--until", summary.until);
  if (summary.author) parts.push("--by", summary.author);
  return parts.map(quoteWord).join(" ");
}

/**
 * Normalize a checkpoint value by trimming surrounding whitespace. Bare relative
 * windows (e.g. "7d", "24h", "2w"), signed relatives ("-7d"), ISO timestamps, and
 * plain dates all pass through unchanged — `pm activity --from` accepts every form
 * directly (fixed in pm-cli 2026.7.29, GH-651).
 */
export function normalizeCheckpoint(value: string): string {
  return value.trim();
}

/** Fixed render order for delta sections; each changed item appears in exactly one. */
const DELTA_SECTION_ORDER = [
  "Created",
  "Closed",
  "Canceled",
  "Reopened",
  "Status changes",
  "Reprioritized",
  "Dependencies",
  "Discussion",
  "Other",
] as const;

/**
 * The single primary section an item belongs to. Each item's rendered line already
 * lists ALL of its changes (see describeDeltaItem), so partitioning by one primary
 * category keeps output deterministic and token-efficient — no item is repeated
 * across sections.
 */
function primaryDeltaSection(i: DeltaItemChange): string {
  if (i.created) return "Created";
  if (i.closed) return "Closed";
  if (i.canceled) return "Canceled";
  if (i.reopened) return "Reopened";
  if (i.statusTransition !== undefined) return "Status changes";
  if (i.priorityChange !== undefined) return "Reprioritized";
  if (i.depsAdded > 0 || i.depsRemoved > 0) return "Dependencies";
  if (i.notesAdded > 0 || i.commentsAdded > 0) return "Discussion";
  return "Other";
}

/** Group already-sorted items into their primary sections, preserving item order. */
function groupDeltaSections(items: DeltaItemChange[]): Array<{ title: string; members: DeltaItemChange[] }> {
  const groups = new Map<string, DeltaItemChange[]>();
  for (const item of items) {
    const key = primaryDeltaSection(item);
    const bucket = groups.get(key);
    if (bucket) bucket.push(item);
    else groups.set(key, [item]);
  }
  return DELTA_SECTION_ORDER.filter((title) => groups.has(title)).map((title) => ({ title, members: groups.get(title)! }));
}

/** Render nonempty delta sections with format-specific headings and item labels. */
function renderGroupedDelta(items: DeltaItemChange[], slack: boolean): string[] {
  const lines: string[] = [];
  for (const { title, members } of groupDeltaSections(items)) {
    if (slack) lines.push(`*${title}*`);
    else lines.push(`## ${title}`, "");
    for (const change of members) {
      const label = slack ? `• \`${change.id}\` ` : `- ${change.id}: `;
      lines.push(`${label}${escapeLine(change.title)} (${change.type}) — ${describeDeltaItem(change)}`);
    }
    lines.push("");
  }
  return lines;
}

/**
 * Render a delta summary as the Markdown the `brief since` command emits by
 * default.
 *
 * Headers an empty change set as "No changes since <checkpoint>" so a quiet
 * window still produces a complete document; otherwise it lays out a header, a
 * one-line totals summary, the changes grouped by section, and a fenced refresh
 * command. Truncation, when {@link applyDeltaBudget} dropped items, is called
 * out inline so the reader knows the list is not exhaustive.
 *
 * @param summary - Delta to render; read only, never mutated.
 * @returns Markdown text terminated with a trailing newline.
 */
export function renderMarkdownDelta(summary: DeltaSummary): string {
  if (summary.items.length === 0) {
    const header = `# Delta since ${summary.since}${summary.until ? ` until ${summary.until}` : ""}${summary.author ? ` by ${summary.author}` : ""}`;
    return `${header}\n\nNo changes since ${summary.since}.\n`;
  }
  const header = `# Delta since ${summary.since}${summary.until ? ` until ${summary.until}` : ""}${summary.author ? ` by ${summary.author}` : ""}`;
  const lines: string[] = [
    header,
    "",
    `${summary.workspace} · pm ${summary.pmVersion} · generated ${summary.generatedAt}`,
    "",
    "## Summary",
    "",
  ];
  const t = summary.totals;
  lines.push(
    `- ${t.itemsChanged} item(s) changed across ${t.events} event(s): ${t.created} created, ${t.closed} closed, ${t.canceled} canceled, ${t.reopened} reopened, ${t.statusChanged} status changed, ${t.reprioritized} reprioritized, ${t.retitled} retitled, ${t.reassigned} reassigned, ${t.depsAdded} deps added, ${t.depsRemoved} deps removed, ${t.notes} notes, ${t.comments} comments.`,
  );
  if (summary.truncated) {
    lines.push(`- _truncated: ${summary.omittedItems ?? 0} lower-ranked item(s) omitted to fit budget_`);
  }
  lines.push("");

  lines.push(...renderGroupedDelta(summary.items, false));

  lines.push("## Refresh", "");
  lines.push("```", deltaRefreshCommand(summary), "```");
  lines.push("");
  return `${lines.join("\n")}\n`;
}

/**
 * Render a delta summary as plain text for terminals and pipes, mirroring
 * {@link renderMarkdownDelta} field-for-field without the Markdown markup.
 *
 * Omits the per-section grouping and the generated-at/workspace meta the
 * Markdown and Slack renderers carry, keeping the text form scannable in a
 * narrow terminal; a quiet window reports a single "No changes" line.
 *
 * @param summary - Delta to render; read only.
 * @returns Plain-text lines terminated with a trailing newline.
 */
export function renderTextDelta(summary: DeltaSummary): string {
  if (summary.items.length === 0) {
    return `No changes since ${summary.since}.\n`;
  }
  const t = summary.totals;
  const lines: string[] = [
    `Delta since ${summary.since}${summary.until ? ` until ${summary.until}` : ""}${summary.author ? ` by ${summary.author}` : ""} (${summary.workspace}, pm ${summary.pmVersion})`,
    `${t.itemsChanged} item(s) changed across ${t.events} event(s)${summary.truncated ? ` (truncated, ${summary.omittedItems ?? 0} omitted)` : ""}`,
    "",
  ];
  for (const change of summary.items) {
    lines.push(`${change.id}: ${escapeLine(change.title)} — ${describeDeltaItem(change)}`);
  }
  lines.push("");
  lines.push(`Refresh: ${deltaRefreshCommand(summary)}`);
  return `${lines.join("\n")}\n`;
}

/**
 * Render a delta summary using Slack's mrkdwn conventions (`*bold*`, `_italic_`,
 * backtick code) so the output pastes cleanly into a Slack message.
 *
 * Structurally the Markdown renderer in Slack dress: header, meta line, totals
 * summary, section-grouped item list, and a backticked refresh command, with
 * truncation noted inline when {@link applyDeltaBudget} shed items.
 *
 * @param summary - Delta to render; read only.
 * @returns Slack-markdown text terminated with a trailing newline.
 */
export function renderSlackDelta(summary: DeltaSummary): string {
  if (summary.items.length === 0) {
    return `No changes since ${summary.since}.\n`;
  }
  const header = `*Delta since ${summary.since}${summary.until ? ` until ${summary.until}` : ""}${summary.author ? ` by ${summary.author}` : ""}*`;
  const meta = `_${summary.workspace} | pm ${summary.pmVersion} | generated ${summary.generatedAt}_`;
  const lines: string[] = [header, meta, ""];
  const t = summary.totals;
  lines.push(`*Summary* — ${t.itemsChanged} item(s) / ${t.events} event(s): ${t.created} created, ${t.closed} closed, ${t.canceled} canceled, ${t.reopened} reopened, ${t.statusChanged} status, ${t.reprioritized} repri, ${t.notes} notes, ${t.comments} comments${summary.truncated ? ` _(${summary.omittedItems ?? 0} omitted)_` : ""}`);
  lines.push("");
  lines.push(...renderGroupedDelta(summary.items, true));
  lines.push(`Refresh: \`${deltaRefreshCommand(summary)}\``);
  return `${lines.join("\n")}\n`;
}

// ---------------------------------------------------------------------------
// brief diverge — pre-merge pm item divergence preview
// ---------------------------------------------------------------------------

/** Fields that change on every write and must never, on their own, cause a collision. */
export const BENIGN_FIELDS = new Set(["/metadata/updated_at", "/metadata/updated", "/updated_at"]);

/**
 * One append-only history entry read from a pm item's `history/<id>.jsonl`,
 * as the three-way divergence scan walks it.
 *
 * The fields mirror the JSONL row directly, including the snake_case hashes,
 * because this is a parsed-not-normalised view: the divergence classifier
 * compares event identity and field paths across the base and head sides, so the
 * raw shape is kept rather than re-cased.
 */
export interface DivergeEvent {
  ts: string;
  author?: string;
  op: string;
  patch?: Array<{ op: "add" | "replace" | "remove" | string; path: string; value?: unknown }>;
  before_hash?: string;
  after_hash?: string;
}

/** The history events of one item on one side of the comparison, with whether the item's
 * `.toon` file exists on that side and how many of its history lines could not be parsed. */
export interface DivergeItemSide {
  events: DivergeEvent[];
  itemPresent: boolean;
  malformedLines?: number;
}

/** An item's three-way verdict. New events on one side only are `head-only` or `base-only`,
 * none is `unchanged`. With new events on both sides the item is a `duplicate-id` (both sides
 * created an item the common ancestor lacks), a `delete-vs-edit` (one side removed it), a
 * `field-collision` (both edited the same field) or `union-safe` (they touched different fields). */
export type DivergeKind =
  | "head-only"
  | "base-only"
  | "unchanged"
  | "duplicate-id"
  | "delete-vs-edit"
  | "field-collision"
  | "union-safe";

/**
 * One item's three-way divergence verdict, the unit the divergence report lists.
 *
 * Carries the classified kind and a coarse severity for ordering, the specific
 * field paths that collide (empty for one-sided or safe kinds), and a base/head
 * pair summarising each side's new events, authors and timestamp span. Built
 * one-per-item by {@link classifyItemDivergence} and aggregated by
 * {@link buildDivergence}.
 */
export interface DivergeItem {
  id: string;
  kind: DivergeKind;
  severity: "low" | "medium" | "high";
  collidingFields: string[];
  base: {
    eventCount: number;
    authors: string[];
    firstTs: string | undefined;
    lastTs: string | undefined;
    fields: string[];
    itemPresent: boolean;
    malformedLines: number;
  };
  head: {
    eventCount: number;
    authors: string[];
    firstTs: string | undefined;
    lastTs: string | undefined;
    fields: string[];
    itemPresent: boolean;
    malformedLines: number;
  };
}

/** Whether the field-aware merge fence is installed: the two `.gitattributes` entries and the
 * two `git config` drivers. `missing` names each absent piece; without the fence even
 * `union-safe` items conflict. */
export interface FenceStatus {
  attributesInstalled: boolean;
  driversConfigured: boolean;
  ok: boolean;
  missing: string[];
}

/** The result of comparing one ref with another: the refs and their common ancestor, the
 * fence state, one verdict per item either side touched, and the overall verdict. */
export interface DivergenceSummary {
  base: string;
  head: string;
  baseSha: string;
  headSha: string;
  ancestorSha: string | undefined;
  /**
   * True when base and head share no common ancestor. Always present so a JSON
   * consumer never has to infer it from an omitted `ancestorSha` (JSON.stringify
   * drops `undefined`). A `clean` verdict here means only "no item was touched by
   * both sides" — an unrelated-histories merge still rewrites the whole tree and
   * needs `--allow-unrelated-histories`, so the flag must be machine-readable.
   */
  unrelatedHistories: boolean;
  workspace: string;
  pmVersion: string;
  generatedAt: string;
  verdict: "clean" | "union-safe" | "review-required";
  totals: {
    itemsChanged: number;
    headOnly: number;
    baseOnly: number;
    unionSafe: number;
    fieldCollision: number;
    duplicateId: number;
    deleteVsEdit: number;
  };
  items: DivergeItem[];
  truncated?: boolean;
  omittedItems?: number;
  budget?: { requestedTokens: number; estimatedTokens: number };
  fence: FenceStatus;
  recommendedCommands: string[];
  /** Pending merge-decision receipts already in this clone; present only when there is at least one. */
  mergeDecisions?: MergeDecisionsSummary;
}

// ---- git readers (spawnSync git, cwd = repo root, maxBuffer 64 MiB) ----------

const GIT_MAX_BUFFER = 64 * 1024 * 1024;

/** Git's answer when it searched this folder and its parents. A stale `GIT_DIR` gives another one that names the path.
 * Older versions write "Not" with a capital letter. */
const NO_REPOSITORY_FOUND = /not a git repository \(or any /i;

/**
 * `git rev-parse --show-toplevel`. Only `pm brief diverge` needs a repository, so without one the error says why this
 * command cannot run and which one answers the question for a tracker that several agents share without Git.
 */
export function resolveRepoRoot(cwd: string): string {
  // The C locale keeps the one diagnostic that is recognized below in English.
  const result = spawnSync("git", ["rev-parse", "--show-toplevel"], { cwd, encoding: "utf-8", maxBuffer: GIT_MAX_BUFFER, env: { ...process.env, LC_ALL: "C" } });
  if (result.status === 0 && result.stdout) return result.stdout.trim();
  const detail = result.stderr?.trim() || result.error?.message || `git gave no answer (exit ${result.status ?? result.signal})`;
  // A missing folder also fails with ENOENT, and then Git may well be installed.
  const missingGit = (result.error as NodeJS.ErrnoException | undefined)?.code === "ENOENT" && existsSync(cwd);
  const reason = missingGit ? "no git program could be started from the PATH" : NO_REPOSITORY_FOUND.test(detail) ? "this folder is not in a Git repository" : undefined;
  if (reason === undefined) throw new CommandError(`Unable to determine git repo root: ${detail}`, EXIT_CODE.USAGE);
  throw new CommandError(
    `pm brief diverge compares the trackers of two Git branches, but ${reason}. The other pm brief commands work without Git. To see what others changed in a shared tracker, run pm brief since with a checkpoint, for example pm brief since 1h.`,
    EXIT_CODE.USAGE,
  );
}

/** `git rev-parse --verify <ref>^{commit}`; throws CommandError naming the unknown ref. */
export function resolveRef(repoRoot: string, ref: string): string {
  const result = spawnSync("git", ["rev-parse", "--verify", `${ref}^{commit}`], { cwd: repoRoot, encoding: "utf-8", maxBuffer: GIT_MAX_BUFFER });
  if (result.status !== 0 || !result.stdout) {
    const detail = result.stderr?.trim() || result.error?.message || "unknown ref";
    throw new CommandError(`Unknown git ref '${ref}': ${detail}`, EXIT_CODE.USAGE);
  }
  return result.stdout.trim();
}

/** Try origin/HEAD, main, master — return the first ref that resolves. Throw if none. */
export function detectDefaultBase(repoRoot: string): string {
  const symResult = spawnSync("git", ["symbolic-ref", "--quiet", "--short", "refs/remotes/origin/HEAD"], { cwd: repoRoot, encoding: "utf-8", maxBuffer: GIT_MAX_BUFFER });
  if (symResult.status === 0 && symResult.stdout) {
    const symbolic = symResult.stdout.trim();
    const stripped = symbolic.startsWith("origin/") ? symbolic.slice("origin/".length) : symbolic;
    if (refResolves(repoRoot, stripped)) return stripped;
  }
  for (const candidate of ["main", "master"] as const) {
    if (refResolves(repoRoot, candidate)) return candidate;
  }
  throw new CommandError("Unable to detect a default base branch (tried origin/HEAD, main, master). Specify --base explicitly.", EXIT_CODE.USAGE);
}

function refResolves(repoRoot: string, ref: string): boolean {
  const result = spawnSync("git", ["rev-parse", "--verify", "--quiet", `${ref}^{commit}`], { cwd: repoRoot, encoding: "utf-8", maxBuffer: GIT_MAX_BUFFER });
  return result.status === 0 && Boolean(result.stdout?.trim());
}

/**
 * Fail loudly when git could not run at all, as opposed to running and reporting
 * an expected negative result.
 *
 * This distinction is the whole safety property of `pm brief diverge`: a spawn
 * error, a killed process, or a `maxBuffer` overflow on a large ledger must never
 * be indistinguishable from "nothing changed" / "file absent", because that
 * renders as a `clean` verdict and an agent merges on the strength of it.
 * Exit *status* is deliberately left to each caller — for `merge-base` a non-zero
 * status is a legitimate answer, for `diff` it is not.
 */
function assertGitRan(result: ReturnType<typeof spawnSync>, what: string): void {
  if (result.error) {
    throw new CommandError(`git ${what} could not run: ${result.error.message}`, EXIT_CODE.USAGE);
  }
  if (result.signal) {
    throw new CommandError(`git ${what} was terminated by signal ${result.signal} (output may have exceeded the ${GIT_MAX_BUFFER} byte buffer)`, EXIT_CODE.USAGE);
  }
}

/**
 * `git merge-base a b`; undefined when the refs share no ancestor (unrelated
 * histories). Exit status 1 is that legitimate "no merge base" answer; any other
 * non-zero status is a real failure and must not be reported as unrelated
 * histories.
 */
export function mergeBase(repoRoot: string, a: string, b: string): string | undefined {
  const result = spawnSync("git", ["merge-base", a, b], { cwd: repoRoot, encoding: "utf-8", maxBuffer: GIT_MAX_BUFFER });
  assertGitRan(result, "merge-base");
  if (result.status === 1) return undefined;
  if (result.status !== 0) {
    throw new CommandError(`git merge-base failed: ${result.stderr?.trim() || `exit ${String(result.status)}`}`, EXIT_CODE.USAGE);
  }
  const sha = result.stdout?.trim();
  return sha || undefined;
}

/** `git diff --name-only --diff-filter=ACMRD <from> <to> -- <pathspec>`, or `git ls-tree` when fromSha is undefined. */
export function listChangedPaths(repoRoot: string, fromSha: string | undefined, toSha: string, pathspec: string): string[] {
  const command = fromSha ? "diff" : "ls-tree";
  const args = fromSha
    ? [command, "--name-only", "--diff-filter=ACMRD", fromSha, toSha, "--", pathspec]
    : [command, "-r", "--name-only", toSha, "--", pathspec];
  const result = spawnSync("git", args, { cwd: repoRoot, encoding: "utf-8", maxBuffer: GIT_MAX_BUFFER });
  assertGitRan(result, command);
  // Neither `diff` nor `ls-tree` has a "negative but fine" exit code here: an
  // empty change set is reported as status 0 with empty stdout.
  if (result.status !== 0) {
    throw new CommandError(`git ${command} failed: ${result.stderr?.trim() || `exit ${String(result.status)}`}`, EXIT_CODE.USAGE);
  }
  return result.stdout.split("\n").map((line) => line.trim()).filter(Boolean);
}

/**
 * `git show <sha>:<path>`; undefined when the path does not exist at that
 * revision — the normal signal for "this item did not exist yet on that side".
 *
 * git reports a missing path with status 128 and a recognizable stderr, which is
 * also the status it uses for genuine errors (bad object, unreadable repo). The
 * stderr shape is therefore matched explicitly so a corrupt object cannot be
 * silently read as an absent item.
 */
export function readBlob(repoRoot: string, sha: string, path: string): string | undefined {
  const result = spawnSync("git", ["show", `${sha}:${path}`], { cwd: repoRoot, encoding: "utf-8", maxBuffer: GIT_MAX_BUFFER });
  assertGitRan(result, "show");
  if (result.status === 0) return result.stdout;
  const stderr = result.stderr?.trim() ?? "";
  if (/(does not exist|exists on disk, but not in|unknown revision or path|no such path)/i.test(stderr)) {
    return undefined;
  }
  throw new CommandError(`git show ${sha}:${path} failed: ${stderr || `exit ${String(result.status)}`}`, EXIT_CODE.USAGE);
}

// ---- path model --------------------------------------------------------------

/** Derive the pm workspace path relative to the repo root, normalized to POSIX separators. */
export function pmRootRelFromCtx(pmRoot: string, repoRoot: string): string {
  const absPmRoot = pathResolve(repoRoot, pmRoot);
  const rel = pathRelative(repoRoot, absPmRoot);
  // Test the parent-directory boundary rather than a bare ".." prefix, so a
  // legitimately named in-repo directory such as `..cache/pm` is not rejected as
  // being outside the repository.
  if (rel === ".." || rel.startsWith(`..${pathSep}`) || pathIsAbsolute(rel)) {
    throw new CommandError(`pm root '${pmRoot}' is outside the git repository root '${repoRoot}'`, EXIT_CODE.USAGE);
  }
  // An empty relative path means the pm root *is* the repository root, which would
  // make every downstream prefix (`${pmRootRel}/history/`) start with a bare "/"
  // and match nothing — the command would silently report no divergence at all.
  // Fail loudly instead.
  if (!rel) {
    throw new CommandError(`pm root '${pmRoot}' resolves to the git repository root '${repoRoot}'; pm brief diverge needs the tracker in a subdirectory so its paths can be matched against git output`, EXIT_CODE.USAGE);
  }
  return rel.split(pathSep).join("/");
}

/**
 * Display the tracker relative to its checkout, or to the invocation directory
 * without Git. For an external non-Git tracker, share only its directory name.
 */
async function portableWorkspaceLabel(pmRoot = ".agents/pm"): Promise<string> {
  const absoluteRoot = pathResolve(pmRoot);
  const base = (await findGitWorkspaceRoot(absoluteRoot)) ?? process.cwd();
  const rel = pathRelative(base, absoluteRoot);
  if (rel === ".." || rel.startsWith(`..${pathSep}`) || pathIsAbsolute(rel)) {
    return pathBasename(absoluteRoot) || ".";
  }
  return rel.split(pathSep).join("/") || ".";
}

// ---- event identity + parsing ------------------------------------------------

/**
 * Single-pass scan of a JSON-Lines history ledger.
 *
 * Returns the usable events *and* the count of unusable non-blank lines from one
 * `JSON.parse` per line. Doing this in one pass is both a correctness and a cost
 * fix: two independent scans previously disagreed about what "malformed" means —
 * a line that parsed as an object but carried no `ts` was dropped from the events
 * yet not counted as malformed, so the report under-stated exactly the data loss a
 * pre-merge check exists to surface. Ledgers can approach the 64 MiB read buffer,
 * so parsing each line twice was also the dominant cost of the command.
 *
 * "Unusable" therefore means any non-blank line that is not parseable JSON, is not
 * an object, or lacks a usable `ts` — the same predicate that decides whether the
 * line contributes an event.
 */
export function scanHistoryJsonl(text: string | undefined): { events: DivergeEvent[]; malformedLines: number } {
  if (!text) return { events: [], malformedLines: 0 };
  const events: DivergeEvent[] = [];
  let malformedLines = 0;
  for (const line of text.split("\n")) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    let parsed: Record<string, unknown> | undefined;
    try {
      const candidate = JSON.parse(trimmed) as unknown;
      if (candidate && typeof candidate === "object" && !Array.isArray(candidate)) {
        parsed = candidate as Record<string, unknown>;
      }
    } catch {
      parsed = undefined;
    }
    const ts = parsed && typeof parsed.ts === "string" ? parsed.ts : "";
    if (!parsed || !ts) {
      malformedLines++;
      continue;
    }
    events.push({
      ts,
      author: typeof parsed.author === "string" ? parsed.author : undefined,
      op: typeof parsed.op === "string" ? parsed.op : "activity",
      patch: Array.isArray(parsed.patch) ? (parsed.patch as DivergeEvent["patch"]) : undefined,
      before_hash: typeof parsed.before_hash === "string" ? parsed.before_hash : undefined,
      after_hash: typeof parsed.after_hash === "string" ? parsed.after_hash : undefined,
    });
  }
  return { events, malformedLines };
}

/** Parse a JSON-Lines history ledger text into DivergeEvent[]; thin wrapper over {@link scanHistoryJsonl}. */
export function parseHistoryJsonl(text: string | undefined): DivergeEvent[] {
  return scanHistoryJsonl(text).events;
}

/** Count unusable (non-blank, non-event) lines in a history ledger text; thin wrapper over {@link scanHistoryJsonl}. */
export function countMalformedLines(text: string | undefined): number {
  return scanHistoryJsonl(text).malformedLines;
}

/** Identity key for an event: after_hash when available, else ts|author|op. */
export function eventKey(e: DivergeEvent): string {
  return e.after_hash && e.after_hash.length > 0 ? e.after_hash : `${e.ts}|${e.author ?? ""}|${e.op ?? ""}`;
}

/** Events on a side whose key is not in the ancestor set. */
export function newEvents(sideEvents: DivergeEvent[], ancestorKeys: Set<string>): DivergeEvent[] {
  return sideEvents.filter((e) => !ancestorKeys.has(eventKey(e)));
}

// ---- field extraction --------------------------------------------------------

/** Extract every patch[].path, normalizing trailing numeric segments so array appends merge. */
export function changedFieldPaths(events: DivergeEvent[]): Set<string> {
  const fields = new Set<string>();
  for (const e of events) {
    if (!e.patch) continue;
    for (const p of e.patch) {
      if (typeof p.path !== "string" || !p.path) continue;
      fields.add(normalizeFieldPath(p.path));
    }
  }
  return fields;
}

/** Normalize trailing numeric array segments: /metadata/tags/3 → /metadata/tags. */
export function normalizeFieldPath(path: string): string {
  const segments = path.split("/");
  // drop trailing numeric segments
  while (segments.length > 1 && /^\d+$/.test(segments[segments.length - 1]!)) {
    segments.pop();
  }
  return segments.join("/");
}

// ---- per-item classification -------------------------------------------------

/**
 * Decide how a single pm item diverged between a base and a head branch.
 *
 * Compares each side's events against their shared ancestor, ignores the
 * timestamp churn that changes on every write, and classifies the result:
 * unchanged, one-sided (head-only/base-only), a safe union of disjoint fields,
 * or a real collision (duplicate id, delete-vs-edit, overlapping field writes).
 * The returned record carries the kind, severity and the specific colliding
 * field paths so the report can name them.
 *
 * @param input - Item id plus the ancestor, base and head event sides to compare.
 * @returns The divergence classification for this one item.
 */
export function classifyItemDivergence(input: {
  id: string;
  ancestor: DivergeItemSide;
  base: DivergeItemSide;
  head: DivergeItemSide;
}): DivergeItem {
  const { id, ancestor, base, head } = input;

  const ancestorKeys = new Set(ancestor.events.map(eventKey));
  const baseNew = newEvents(base.events, ancestorKeys);
  const headNew = newEvents(head.events, ancestorKeys);

  const baseHasNew = baseNew.length > 0;
  const headHasNew = headNew.length > 0;

  const baseFields = [...changedFieldPaths(baseNew)].filter((f) => !BENIGN_FIELDS.has(f)).sort();
  const headFields = [...changedFieldPaths(headNew)].filter((f) => !BENIGN_FIELDS.has(f)).sort();

  const baseSide = summarizeSide(baseNew, base.itemPresent, base.malformedLines ?? 0);
  const headSide = summarizeSide(headNew, head.itemPresent, head.malformedLines ?? 0);

  let kind: DivergeKind;
  let severity: "low" | "medium" | "high";
  let collidingFields: string[] = [];

  if (!baseHasNew && !headHasNew) {
    kind = "unchanged";
    severity = "low";
  } else if (headHasNew && !baseHasNew) {
    kind = "head-only";
    severity = "low";
  } else if (baseHasNew && !headHasNew) {
    kind = "base-only";
    severity = "low";
  } else {
    // both sides have new events
    const ancestorPresent = ancestor.itemPresent;
    const basePresent = base.itemPresent;
    const headPresent = head.itemPresent;

    if (!ancestorPresent && basePresent && headPresent) {
      kind = "duplicate-id";
      severity = "high";
    } else if (basePresent !== headPresent) {
      // .toon absent on exactly one side but that side (or the other) has new events
      kind = "delete-vs-edit";
      severity = "high";
    } else {
      const collision = baseFields.filter((f) => headFields.includes(f));
      if (collision.length > 0) {
        kind = "field-collision";
        severity = "medium";
        collidingFields = [...new Set(collision)].sort();
      } else {
        kind = "union-safe";
        severity = "low";
      }
    }
  }

  return { id, kind, severity, collidingFields, base: baseSide, head: headSide };
}

/**
 * Summarize one side's contribution. Deliberately scoped to the events that are
 * NEW relative to the merge base — `eventCount` is the count of new events, not of
 * the side's whole history, since only new events can collide.
 */
function summarizeSide(newSideEvents: DivergeEvent[], itemPresent: boolean, malformedLines: number): DivergeItem["base"] {
  const sorted = [...newSideEvents].sort((a, b) => compareText(a.ts, b.ts));
  const fields = [...changedFieldPaths(newSideEvents)].filter((f) => !BENIGN_FIELDS.has(f)).sort();
  const authors = [...new Set(sorted.map((e) => e.author ?? "").filter(Boolean))].sort();
  return {
    eventCount: newSideEvents.length,
    authors,
    firstTs: sorted[0]?.ts,
    lastTs: sorted[sorted.length - 1]?.ts,
    fields,
    itemPresent,
    malformedLines,
  };
}

// ---- fence check -------------------------------------------------------------

/**
 * Ask git which merge driver it would actually apply to representative pm paths.
 *
 * `git check-attr` is the authoritative resolver: it honours `.gitattributes` in
 * every parent directory of the target, the untracked `.git/info/attributes`, and
 * the global/system attributes files. Parsing only the repo-root `.gitattributes`
 * misses all of those, so a correctly fenced workspace could be reported as
 * unfenced — a false warning that tells the agent to run `pm merge install` it does
 * not need, and, worse, leaves the reverse case (reporting a fence that git will not
 * apply) equally possible.
 *
 * Returns a map of probe path to resolved `merge` attribute value. Values git
 * reports as `unspecified`, `unset` or `set` carry no driver name and are dropped.
 */
export function checkAttrMerge(repoRoot: string, paths: string[]): Map<string, string> {
  const resolved = new Map<string, string>();
  if (paths.length === 0) return resolved;
  const result = spawnSync("git", ["check-attr", "merge", "--", ...paths], { cwd: repoRoot, encoding: "utf-8", maxBuffer: GIT_MAX_BUFFER });
  assertGitRan(result, "check-attr");
  if (result.status !== 0) {
    throw new CommandError(`git check-attr failed: ${result.stderr?.trim() || `exit ${String(result.status)}`}`, EXIT_CODE.USAGE);
  }
  for (const line of result.stdout.split("\n")) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    // Output shape: "<path>: merge: <value>". A path may itself contain ": ", so
    // split from the right on the known ": merge: " separator.
    const marker = trimmed.lastIndexOf(": merge: ");
    if (marker < 0) continue;
    const path = trimmed.slice(0, marker);
    const value = trimmed.slice(marker + ": merge: ".length).trim();
    if (!value || value === "unspecified" || value === "unset" || value === "set") continue;
    resolved.set(path, value);
  }
  return resolved;
}

/**
 * Build the probe paths whose resolved `merge` attribute decides fence status: one
 * history ledger and one item file. Real paths from the divergence scan are
 * preferred so the probe reflects the directories actually in play; the
 * conventional fallbacks keep the check meaningful when nothing changed.
 */
export function fenceProbePaths(pmRootRel: string, observedItemPath?: string): { historyPath: string; itemPath: string } {
  return {
    historyPath: `${pmRootRel}/history/pm-fence-probe.jsonl`,
    itemPath: observedItemPath ?? `${pmRootRel}/tasks/pm-fence-probe.toon`,
  };
}

/**
 * Report whether the pm field-aware merge driver is fully wired in this clone.
 *
 * The divergence report treats "union-safe" items as mergeable only because the
 * custom merge driver can union disjoint field writes; if the `.gitattributes`
 * attributes or the `git config` drivers are missing, even union-safe items will
 * hard-conflict. This checks both halves — the attribute lines that route
 * `.toon`/history files to the drivers, and the driver commands themselves —
 * and returns the missing-piece list so the renderer can tell the reader exactly
 * what to install.
 *
 * @param input - Resolved `git check-attr` and `git config` values for the item and history merge drivers.
 * @returns Whether the fence is installed and, if not, what is missing.
 */
export function evaluateFence(input: {
  /** Resolved `merge` attribute for an item `.toon` path, from `git check-attr`. */
  itemToonAttr?: string;
  /** Resolved `merge` attribute for a history `.jsonl` path, from `git check-attr`. */
  historyAttr?: string;
  itemToonDriver?: string;
  historyDriver?: string;
}): FenceStatus {
  const missing: string[] = [];

  const hasItemToon = input.itemToonAttr === "pm-item-toon";
  const hasHistory = input.historyAttr === "pm-history";
  const attributesInstalled = hasItemToon && hasHistory;
  if (!attributesInstalled) missing.push(".gitattributes merge=pm-item-toon / merge=pm-history entries");

  const driversConfigured = Boolean(input.itemToonDriver) && Boolean(input.historyDriver);
  if (!driversConfigured) missing.push("git config merge.pm-item-toon.driver / merge.pm-history.driver");

  return { attributesInstalled, driversConfigured, ok: attributesInstalled && driversConfigured, missing };
}

// ---- aggregate ---------------------------------------------------------------

const DIVERGE_SEVERITY_RANK: Record<DivergeKind, number> = {
  "duplicate-id": 0,
  "delete-vs-edit": 1,
  "field-collision": 2,
  "union-safe": 3,
  "head-only": 4,
  "base-only": 5,
  unchanged: 6,
};

/**
 * Fold a list of per-item divergence classifications into one reportable
 * summary.
 *
 * Stamps the summary with the base/head refs and SHAs, the workspace and pm
 * version, counts each divergence kind into a totals block, orders the items by
 * severity (duplicate-id first, unchanged last), and applies the item/token
 * budget through {@link applyDivergenceBudget} so the returned summary is
 * already trimmed to what a renderer should emit.
 *
 * @param items - Pre-classified divergences, one per changed item.
 * @param options - Refs, SHAs, fence status and budget/format knobs for the summary.
 * @returns The divergence summary the format renderers consume.
 */
export function buildDivergence(
  items: DivergeItem[],
  options: {
    base: string;
    head: string;
    baseSha: string;
    headSha: string;
    ancestorSha: string | undefined;
    workspace: string;
    pmVersion: string;
    generatedAt?: string;
    fence: FenceStatus;
    includeClean?: boolean;
    maxItems?: number;
    tokenBudget?: number;
    format?: string;
    ancestorDate?: string;
    mergeDecisions?: MergeDecisionsSummary;
  },
): DivergenceSummary {
  const generatedAt = options.generatedAt ?? new Date().toISOString();
  const includeClean = options.includeClean ?? false;

  // filter out unchanged items always; head-only/base-only only with --include-clean
  const visible = items.filter((item) => {
    if (item.kind === "unchanged") return false;
    if (!includeClean && (item.kind === "head-only" || item.kind === "base-only")) return false;
    return true;
  });

  // deterministic ordering: most decision-relevant first, tie-break by id ascending
  visible.sort((a, b) => {
    const rankDiff = DIVERGE_SEVERITY_RANK[a.kind] - DIVERGE_SEVERITY_RANK[b.kind];
    if (rankDiff !== 0) return rankDiff;
    return compareText(a.id, b.id);
  });

  const totals = {
    itemsChanged: items.filter((i) => i.kind !== "unchanged").length,
    headOnly: items.filter((i) => i.kind === "head-only").length,
    baseOnly: items.filter((i) => i.kind === "base-only").length,
    unionSafe: items.filter((i) => i.kind === "union-safe").length,
    fieldCollision: items.filter((i) => i.kind === "field-collision").length,
    duplicateId: items.filter((i) => i.kind === "duplicate-id").length,
    deleteVsEdit: items.filter((i) => i.kind === "delete-vs-edit").length,
  };

  const hasReview = totals.fieldCollision > 0 || totals.duplicateId > 0 || totals.deleteVsEdit > 0;
  const hasBothSided = totals.unionSafe + totals.fieldCollision + totals.duplicateId + totals.deleteVsEdit > 0;
  const verdict: DivergenceSummary["verdict"] = !hasBothSided ? "clean" : hasReview ? "review-required" : "union-safe";

  // recommended commands (ordered, deduped, only what applies)
  const recommendedCommands: string[] = [];
  const unrelatedHistories = options.ancestorSha === undefined;
  if (!options.fence.ok) recommendedCommands.push("pm merge install");
  // Without a merge base git refuses outright ("fatal: refusing to merge unrelated
  // histories"), so recommending the bare form would hand the agent a command that
  // cannot succeed.
  recommendedCommands.push(
    unrelatedHistories ? `git merge --allow-unrelated-histories ${options.base}` : `git merge ${options.base}`,
  );
  if (hasBothSided) recommendedCommands.push("pm merge reconcile");
  const highSeverity = visible.filter((i) => i.severity === "high").slice(0, 5);
  for (const item of highSeverity) {
    recommendedCommands.push(`pm history ${item.id} --verify`);
  }
  if (options.ancestorSha && options.ancestorDate) {
    recommendedCommands.push(`pm brief since ${options.ancestorDate}`);
  }
  // When pending merge-decision receipts are present they belong in the recommended
  // next steps too — the agent should reconcile them before trusting its context.
  if (!mergeDecisionsIsEmpty(options.mergeDecisions)) {
    recommendedCommands.push("pm merge reconcile");
  }

  // apply maxItems + token budget trimming (same pattern as buildDelta)
  const maxItems = Math.max(1, Math.floor(options.maxItems ?? 40));
  const tokenBudget = options.tokenBudget ?? 4000;

  const summary: DivergenceSummary = {
    base: options.base,
    head: options.head,
    baseSha: options.baseSha,
    headSha: options.headSha,
    ancestorSha: options.ancestorSha,
    unrelatedHistories,
    workspace: options.workspace,
    pmVersion: options.pmVersion,
    generatedAt,
    verdict,
    totals,
    items: visible,
    fence: options.fence,
    recommendedCommands: dedupeStrings(recommendedCommands),
    mergeDecisions: mergeDecisionsIsEmpty(options.mergeDecisions) ? undefined : options.mergeDecisions,
  };

  applyDivergenceBudget(summary, maxItems, tokenBudget, options.format);
  return summary;
}

function dedupeStrings(values: string[]): string[] {
  return [...new Set(values)];
}

/**
 * Estimate the token cost of rendering a divergence summary in a given format.
 *
 * Renders the summary with the matching renderer (or raw JSON for `json`) and
 * runs it through {@link estimateTokens}, so the budget fitter probes the exact
 * bytes a real render would emit rather than an approximation that could let an
 * over-budget report slip through.
 *
 * @param summary - Divergence summary to render and measure.
 * @param format - Output format selecting the renderer; defaults to Markdown.
 * @returns Estimated token count of the rendered output.
 */
function estimateDivergenceTokens(summary: DivergenceSummary, format?: string): number {
  const rendered =
    format === "json" ? `${JSON.stringify(summary, null, 2)}\n`
    : format === "text" ? renderTextDivergence(summary)
    : format === "slack" ? renderSlackDivergence(summary)
    : renderMarkdownDivergence(summary);
  return estimateTokens(rendered);
}

/**
 * Trim `summary.items` in place so the rendered report fits the token budget.
 *
 * Caps the item list at `maxItems`, then, if the rendered form still exceeds
 * `tokenBudget`, binary-searches for the longest prefix that fits — converging
 * in ~log2(n) probes instead of one full re-render per dropped item. Items are
 * pre-ordered most-decision-relevant first, so a prefix is the correct slice to
 * keep, and at least one item is always retained. Mutates the summary's `items`,
 * `truncated`, `omittedItems` and `budget` fields to reflect what was kept.
 *
 * @param summary - Divergence summary mutated in place to reflect the applied budget.
 * @param maxItems - Hard cap on item count before token fitting.
 * @param tokenBudget - Upper bound on the estimated tokens of the rendered output.
 * @param format - Output format forwarded to {@link estimateDivergenceTokens} so the probe matches the real render.
 */
function applyDivergenceBudget(summary: DivergenceSummary, maxItems: number, tokenBudget: number, format?: string): void {
  const full = summary.items;
  const capped = full.slice(0, maxItems);
  const probe = (items: DivergeItem[]) => estimateDivergenceTokens({ ...summary, items }, format);

  // Binary search the longest prefix that fits the budget. Dropping one item per
  // iteration re-rendered the whole summary each time, so a 40-item report cost ~40
  // full renders; this converges in ~log2(n) probes to the identical prefix length.
  // Items are already ordered most-decision-relevant first, so a prefix is the right
  // thing to keep, and at least one item is always retained.
  let working = capped;
  if (capped.length > 1 && probe(capped) > tokenBudget) {
    let fits = 1;                 // length 1 is always kept, fitting or not
    let tooBig = capped.length;   // known not to fit
    while (tooBig - fits > 1) {
      const mid = fits + Math.floor((tooBig - fits) / 2);
      if (probe(capped.slice(0, mid)) > tokenBudget) tooBig = mid;
      else fits = mid;
    }
    working = capped.slice(0, fits);
  }

  recordReportBudget(summary, working, tokenBudget, probe);
}

// ---- renderers ---------------------------------------------------------------

const DIVERGE_KIND_LABELS: Record<DivergeKind, string> = {
  "duplicate-id": "Duplicate ID (high)",
  "delete-vs-edit": "Delete vs Edit (high)",
  "field-collision": "Field Collision (medium)",
  "union-safe": "Union-Safe (low)",
  "head-only": "Head Only",
  "base-only": "Base Only",
  unchanged: "Unchanged",
};

/**
 * Format one divergence item as the single text line the Markdown and text
 * renderers list under each section.
 *
 * Joins the labelled kind, the colliding field paths (when any), and the
 * base/head event counts and authors, so a reader can gauge the collision at a
 * glance without expanding the structured record.
 *
 * @param item - One classified divergence.
 * @returns Hyphen-joined line such as `pm-brief-1: Field Collision (medium) — fields: /title — base(2 ev, alice) head(1 ev, bob)`.
 */
function divergeItemLine(item: DivergeItem): string {
  const parts = [`${item.id}: ${DIVERGE_KIND_LABELS[item.kind]}`];
  if (item.collidingFields.length > 0) parts.push(`fields: ${item.collidingFields.join(", ")}`);
  parts.push(`base(${item.base.eventCount} ev, ${item.base.authors.join(",") || "-"}) head(${item.head.eventCount} ev, ${item.head.authors.join(",") || "-"})`);
  return parts.join(" — ");
}

/**
 * Render a divergence summary as the Markdown the `brief diverge` command emits
 * by default.
 *
 * A clean divergence (no changed items) still surfaces pending merge decisions,
 * because that is precisely when a discarded peer value matters most; otherwise
 * it lays out the verdict, totals, the merge-driver fence warning when the fence
 * is not installed, the items grouped by kind in severity order, and the
 * recommended next-step commands.
 *
 * @param summary - Divergence to render; read only, never mutated.
 * @returns Markdown text terminated with a trailing newline.
 */
export function renderMarkdownDivergence(summary: DivergenceSummary): string {
 const header = `# Divergence: ${summary.base} ← ${summary.head}`;
  if (summary.items.length === 0 && summary.totals.itemsChanged === 0) {
    // A clean divergence is exactly when a pending merge decision matters MOST:
    // nothing else changed, so the only thing worth reporting is that a peer's
    // value was discarded. Returning early here hid it from the DEFAULT output
    // while the JSON payload carried it (caught in review by Greptile's T-Rex run).
    const clean = `${header}\n\nNo pm item divergence between ${summary.base} and ${summary.head}.\n`;
    if (mergeDecisionsIsEmpty(summary.mergeDecisions)) return clean;
    return `${clean}\n${renderMergeDecisionsAgentPrompt(summary.mergeDecisions).join("\n")}\n`;
  }
  const lines: string[] = [
    header,
    "",
    `**Verdict: ${summary.verdict}** · ${summary.workspace} · pm ${summary.pmVersion} · generated ${summary.generatedAt}`,
    "",
  ];

  const t = summary.totals;
  lines.push(`## Totals`, "");
  lines.push(`- ${t.itemsChanged} item(s) changed: ${t.duplicateId} duplicate-id, ${t.deleteVsEdit} delete-vs-edit, ${t.fieldCollision} field-collision, ${t.unionSafe} union-safe, ${t.headOnly} head-only, ${t.baseOnly} base-only.`);
  if (summary.truncated) {
    lines.push(`- _truncated: ${summary.omittedItems ?? 0} lower-ranked item(s) omitted to fit budget_`);
  }
  if (summary.unrelatedHistories) {
    lines.push(`- _unrelated histories: ${summary.base} and ${summary.head} share no common ancestor; every changed item is one-sided._`);
  }
  lines.push("");

  if (!summary.fence.ok) {
    lines.push("## ⚠ Merge Driver Fence Not Installed", "");
    lines.push("The pm field-aware merge driver is NOT fully installed. Even **union-safe** items will hard-conflict on merge.");
    lines.push("Missing: " + summary.fence.missing.join("; "));
    lines.push("Run `pm merge install` before merging.", "");
  }
  lines.push(...renderMergeDecisionsMarkdown(summary.mergeDecisions));

  // group items by kind in severity order
  const grouped = groupDivergeItems(summary.items);
  for (const { title, members } of grouped) {
    lines.push(`## ${title}`, "");
    for (const item of members) {
      lines.push(`- ${divergeItemLine(item)}`);
    }
    lines.push("");
  }

  if (summary.recommendedCommands.length > 0) {
    lines.push("## Recommended next steps", "", "```");
    for (const cmd of summary.recommendedCommands) lines.push(cmd);
    lines.push("```", "");
  }

  return `${lines.join("\n")}\n`;
}

/** Preserve the shared zero-divergence message and each format's pending-receipt layout. */
function renderCleanDivergence(summary: DivergenceSummary, slack: boolean): string | undefined {
  if (summary.items.length !== 0 || summary.totals.itemsChanged !== 0) return undefined;
  const clean = `No pm item divergence between ${summary.base} and ${summary.head}.\n`;
  if (mergeDecisionsIsEmpty(summary.mergeDecisions)) return clean;
  const receipts = summary.mergeDecisions!;
  const bullet = slack ? "•" : "  -";
  const entries = receipts.receipts.map(e => `${bullet} \u26a0 ${mergeDecisionEntryText(e)}`);
  const omitted = mergeDecisionOmittedLines(receipts).map(line => line.replace(/^- /, slack ? "• " : "  "));
  const heading = slack ? "*Pending merge decisions* — run `pm merge reconcile`" : "Pending merge decisions (run `pm merge reconcile`):";
  return `${clean}\n${heading}\n${[...entries, ...omitted].join("\n")}\n`;
}

/**
 * Render a divergence summary as plain text for terminals and pipes, mirroring
 * {@link renderMarkdownDivergence} field-for-field without the Markdown markup.
 *
 * Uses ASCII arrows and a flat item list (no section headings) so the output
 * stays scannable in a narrow terminal, and surfaces the same merge-driver fence
 * warning and pending-decision list the Markdown renderer does.
 *
 * @param summary - Divergence to render; read only.
 * @returns Plain-text lines terminated with a trailing newline.
 */
export function renderTextDivergence(summary: DivergenceSummary): string {
  const clean = renderCleanDivergence(summary, false);
  if (clean !== undefined) return clean;
  const t = summary.totals;
  const lines: string[] = [
    `Divergence: ${summary.base} <- ${summary.head} (verdict: ${summary.verdict})`,
    `${summary.workspace} | pm ${summary.pmVersion} | generated ${summary.generatedAt}`,
    `${t.itemsChanged} item(s) changed: ${t.duplicateId} dup-id, ${t.deleteVsEdit} del-vs-edit, ${t.fieldCollision} collision, ${t.unionSafe} union-safe, ${t.headOnly} head-only, ${t.baseOnly} base-only${summary.truncated ? ` (truncated, ${summary.omittedItems ?? 0} omitted)` : ""}`,
  ];
  if (summary.unrelatedHistories) {
    lines.push("unrelated histories: no common ancestor");
  }
  if (!summary.fence.ok) {
    lines.push(`WARNING: merge driver fence not installed (${summary.fence.missing.join("; ")}). Even union-safe items will hard-conflict. Run 'pm merge install'.`);
  }
  if (!mergeDecisionsIsEmpty(summary.mergeDecisions)) {
    const m = summary.mergeDecisions!;
    lines.push(`\u26a0 ${m.pendingCount} pending merge decision(s):`);
    for (const entry of m.receipts) lines.push(`  ${mergeDecisionEntryText(entry)}`);
    // Stating pendingCount is not enough on its own: receipts is capped, so the
    // omitted entries need naming and a route to the full list, exactly as the
    // clean-divergence path does.
    lines.push(...mergeDecisionOmittedLines(m).map((line) => `  ${line.replace(/^- /, "")}`));
  }
  lines.push("");
  for (const item of summary.items) {
    lines.push(divergeItemLine(item));
  }
  if (summary.recommendedCommands.length > 0) {
    lines.push("", "Recommended next steps:");
    for (const cmd of summary.recommendedCommands) lines.push(`  ${cmd}`);
  }
  return `${lines.join("\n")}\n`;
}

/**
 * Render a divergence summary using Slack's mrkdwn conventions (`*bold*`,
 * `_italic_`, backtick code) so the output pastes cleanly into a Slack message.
 *
 * Structurally the Markdown renderer in Slack dress: verdict and totals, the
 * merge-driver fence warning, section-grouped items, and backticked recommended
 * commands, keeping the pending-decision and truncation callouts the other
 * renderers carry.
 *
 * @param summary - Divergence to render; read only.
 * @returns Slack-markdown text terminated with a trailing newline.
 */
export function renderSlackDivergence(summary: DivergenceSummary): string {
  const clean = renderCleanDivergence(summary, true);
  if (clean !== undefined) return clean;
  const t = summary.totals;
  const lines: string[] = [
    `*Divergence: ${summary.base} <- ${summary.head}*`,
    `_${summary.workspace} | pm ${summary.pmVersion} | generated ${summary.generatedAt}_`,
    `*Verdict: ${summary.verdict}* — ${t.itemsChanged} item(s): ${t.duplicateId} dup-id, ${t.deleteVsEdit} del-vs-edit, ${t.fieldCollision} collision, ${t.unionSafe} union-safe, ${t.headOnly} head-only, ${t.baseOnly} base-only${summary.truncated ? ` _(${summary.omittedItems ?? 0} omitted)_` : ""}`,
  ];
  if (summary.unrelatedHistories) {
    lines.push("_unrelated histories: no common ancestor_");
  }
  lines.push("");
  if (!summary.fence.ok) {
    lines.push(`*⚠ Merge driver fence not installed* — missing: ${summary.fence.missing.join("; ")}. Even union-safe items will hard-conflict. Run \`pm merge install\`.`);
  }
  lines.push(...renderMergeDecisionsSlack(summary.mergeDecisions));
  const grouped = groupDivergeItems(summary.items);
  for (const { title, members } of grouped) {
    lines.push(`*${title}*`);
    for (const item of members) {
      lines.push(`• \`${item.id}\` ${DIVERGE_KIND_LABELS[item.kind]}${item.collidingFields.length > 0 ? ` _fields: ${item.collidingFields.join(", ")}_` : ""} — base(${item.base.eventCount}ev) head(${item.head.eventCount}ev)`);
    }
    lines.push("");
  }
  if (summary.recommendedCommands.length > 0) {
    lines.push("*Recommended next steps*");
    for (const cmd of summary.recommendedCommands) lines.push(`\`${cmd}\``);
  }
  return `${lines.join("\n")}\n`;
}

/**
 * Bucket divergence items by kind, ordered most-severe first, for the section
 * layout the Markdown and Slack renderers emit.
 *
 * Drops `unchanged` from the ordering on purpose so a clean item never earns a
 * section, and kinds with no members are skipped so a section heading never
 * appears above an empty list.
 *
 * @param items - Classified divergences to bucket.
 * @returns Sections in severity order, each titled with its kind label.
 */
function groupDivergeItems(items: DivergeItem[]): Array<{ title: string; members: DivergeItem[] }> {
  const order: DivergeKind[] = ["duplicate-id", "delete-vs-edit", "field-collision", "union-safe", "head-only", "base-only"];
  const groups = new Map<DivergeKind, DivergeItem[]>();
  for (const item of items) {
    const bucket = groups.get(item.kind);
    if (bucket) bucket.push(item);
    else groups.set(item.kind, [item]);
  }
  return order.filter((kind) => groups.has(kind)).map((kind) => ({ title: DIVERGE_KIND_LABELS[kind], members: groups.get(kind)! }));
}

// ---------------------------------------------------------------------------
// brief duplicates — post-merge near-duplicate item sweep
// ---------------------------------------------------------------------------

/** One side of a collapsed duplicate pair, carrying the fields the report needs. */
export interface DuplicatePairItem {
  /** Stable item id from the pm tracker. */
  id: string;
  /** Item title as stored in the tracker. */
  title: string;
  /** Lifecycle status (open, in_progress, closed, ...). */
  status: string;
  /** Item type (Task, Feature, Issue, ...). */
  type: string;
  /** Creation timestamp (ISO) used to pick the canonical item; undefined when missing. */
  createdAt?: string;
}

/** A collapsed, unordered near-duplicate pair keyed by a stable sorted-id pair. */
export interface DuplicatePair {
  /** Stable sorted-id pair key, e.g. "pm-a|pm-b". */
  id: string;
  /** Both members of the pair, sorted by id for stable output. */
  items: [DuplicatePairItem, DuplicatePairItem];
  /** Highest similarity score observed for the pair, rounded to 3 decimals. */
  score: number;
  /** Strongest deterministic match signal from the SDK (`exact_title`, `issue_code`, or `title_token_jaccard`). */
  reason: SimilarItemMatch["reason"];
  /** Advisory remediation command string; never executed by this command. */
  remediation: string;
}

/** Options controlling which items are scanned and how pairs are ranked/truncated. */
export interface DuplicateSweepOptions {
  /** Lifecycle registry used by duplicate remediation. */
  statusRegistry?: RuntimeStatusRegistry;
  /** Inclusive similarity threshold on the 0..1 scale (default 0.6). */
  threshold?: number;
  /** Maximum pairs to report, after ranking (default 20). */
  limit?: number;
  /** Statuses to consider as scan candidates; empty means all statuses. */
  statuses?: string[];
  /** When set, only items whose `created_at` is at or after this ISO timestamp are scanned. */
  since?: string;
  /** Timestamp used for the report header; defaults to now. */
  generatedAt?: string;
  /**
   * Candidates already selected by the caller. Supplying this skips re-running
   * the status/since filter and keeps one source of truth for the candidate set.
   */
  candidates?: readonly PmItem[];
}

/** Result of a post-merge near-duplicate sweep, returned as a bare object for JSON output. */
export interface DuplicateSweepSummary {
  /** Pairs ranked by score descending then pair id, truncated to `limit`. */
  pairs: DuplicatePair[];
  /** Number of pairs in `pairs` (equals `pairs.length`). */
  count: number;
  /** Total ranked pairs found before truncation to `limit`. */
  total: number;
  /** True when `limit` hid pairs, so `count` is not the whole finding. */
  truncated: boolean;
  /** Effective threshold applied to every `findSimilarItems` call. */
  threshold: number;
  /** Number of candidate items actually scanned with `findSimilarItems`. */
  scanned: number;
  /** ISO timestamp the summary was generated. */
  generatedAt: string;
}

/**
 * Select the candidate items that `brief duplicates` will scan with the SDK
 * similarity primitive. Mirrors the `--status` / `--since` filtering of the
 * command line: an empty `statuses` list means all statuses, and `since` keeps
 * only items created at or after the given ISO timestamp (post-merge mode).
 */
export function selectDuplicateCandidates(items: PmItem[], options: DuplicateSweepOptions = {}): PmItem[] {
  const statuses = options.statuses ?? [];
  // An unparseable `since` must FAIL, not silently widen the sweep. `Date.parse`
  // returns NaN for garbage, and `created < NaN` is always false, so a naive guard
  // would let every item through and report a "full sweep" the caller never asked
  // for. The CLI path pre-validates via parseSinceTimestamp, but this function is
  // exported, so direct SDK callers get the same protection here.
  let since = Number.NaN;
  if (options.since !== undefined) {
    since = Date.parse(options.since);
    if (!Number.isFinite(since)) {
      throw new CommandError(
        `since must be an ISO 8601 timestamp (received ${JSON.stringify(options.since)})`,
        EXIT_CODE.USAGE,
      );
    }
  }
  return items.filter((item) => {
    if (statuses.length && !statuses.includes(statusOf(item))) return false;
    if (Number.isFinite(since)) {
      const created = item.created_at ? Date.parse(item.created_at) : Number.NaN;
      if (!Number.isFinite(created) || created < since) return false;
    }
    return true;
  });
}

/**
 * Parse a `--since` value as a strict ISO 8601 timestamp (a bare date such as
 * `2026-07-20` or a full `2026-07-20T00:00:00Z`). Throws a `CommandError` with a
 * usage exit code when the value is not a parseable ISO timestamp, instead of
 * silently returning an empty result (the silent-empty bug filed as pm-cli#651).
 */
export function parseSinceTimestamp(raw: string): string {
  const value = raw.trim();
  const iso = /^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:?\d{2})?)?$/.test(value);
  const parsed = iso ? Date.parse(value) : Number.NaN;
  if (!Number.isFinite(parsed)) {
    throw new CommandError(
      `--since expects an ISO 8601 timestamp such as 2026-07-20 or 2026-07-20T00:00:00Z (got "${raw}")`,
      EXIT_CODE.USAGE,
    );
  }
  return value;
}

/**
 * Parse and validate `--threshold` on the inclusive 0..1 scale. Rejects
 * non-numeric, below-zero, and above-one values with a `CommandError` usage exit.
 */
export function parseDuplicateThreshold(raw: string | undefined, fallback: number): number {
  if (raw === undefined || raw === null || raw === "") return fallback;
  const value = Number(raw);
  if (!Number.isFinite(value) || value < 0 || value > 1) {
    throw new CommandError(`--threshold must be a number between 0 and 1 (got "${raw}")`, EXIT_CODE.USAGE);
  }
  return value;
}

function pairItemId(left: string, right: string): string {
  return left < right ? `${left}|${right}` : `${right}|${left}`;
}

/** Reduce an item to the fields the duplicate report shows for one member of a pair. */
function duplicatePairItem(item: PmItem): DuplicatePairItem {
  return {
    id: item.id,
    title: titleOf(item),
    status: statusOf(item),
    type: typeOf(item),
    createdAt: item.created_at,
  };
}

/**
 * Build the advisory remediation command for a collapsed pair. The command is
 * output only and is never executed by `brief duplicates`:
 * - exactly one member closed → relate the open item to the closed one;
 * - otherwise (both open, both closed, or unknown) → keep the older (by
 *   `created_at`) as canonical and relate the newer to it, falling back to id
 *   ordering when creation timestamps are missing.
 */
export function duplicateRemediationCommand(a: DuplicatePairItem, b: DuplicatePairItem, statusRegistry = DEFAULT_STATUS_REGISTRY): string {
  const aClosed = isClosedStatus(a.status, statusRegistry);
  const bClosed = isClosedStatus(b.status, statusRegistry);
  if (aClosed !== bClosed) {
    const open = aClosed ? b : a;
    const closed = aClosed ? a : b;
    return `pm update ${open.id} --dep id=${closed.id},kind=related`;
  }
  const aTime = a.createdAt ? Date.parse(a.createdAt) : Number.NaN;
  const bTime = b.createdAt ? Date.parse(b.createdAt) : Number.NaN;
  let older: DuplicatePairItem;
  let newer: DuplicatePairItem;
  if (Number.isFinite(aTime) && Number.isFinite(bTime)) {
    if (aTime <= bTime) { older = a; newer = b; } else { older = b; newer = a; }
  } else if (Number.isFinite(aTime)) {
    older = a; newer = b;
  } else if (Number.isFinite(bTime)) {
    older = b; newer = a;
  } else {
    older = a.id <= b.id ? a : b;
    newer = a.id <= b.id ? b : a;
  }
  return `pm update ${newer.id} --dep id=${older.id},kind=related`;
}

/**
 * Collapse raw per-candidate similarity matches into unordered pairs. When A
 * matches B and B matches A, a single pair keyed on the stable sorted-id pair is
 * emitted and keeps the highest score (and that score's reason) seen in either
 * direction. Pairs are ranked by score descending then pair id for stable output.
 */
export function collapseDuplicatePairs(
  candidates: readonly PmItem[],
  matchesByCandidate: ReadonlyMap<string, readonly SimilarItemMatch[]>,
  itemsById: ReadonlyMap<string, PmItem>,
  statusRegistry = DEFAULT_STATUS_REGISTRY,
): DuplicatePair[] {
  const best = new Map<
    string,
    { score: number; reason: SimilarItemMatch["reason"]; leftId: string; rightId: string }
  >();
  for (const candidate of candidates) {
    const matches = matchesByCandidate.get(candidate.id);
    if (!matches || matches.length === 0) continue;
    for (const match of matches) {
      if (match.id === candidate.id) continue;
      const key = pairItemId(candidate.id, match.id);
      const prior = best.get(key);
      if (!prior || match.score > prior.score) {
        best.set(key, { score: match.score, reason: match.reason, leftId: candidate.id, rightId: match.id });
      }
    }
  }
  const pairs: DuplicatePair[] = [];
  for (const [key, entry] of best) {
    // The ids travel in the entry rather than being re-parsed out of the key, so
    // the pair key stays an opaque identifier and nothing depends on ids never
    // containing the separator.
    const leftItem = itemsById.get(entry.leftId);
    const rightItem = itemsById.get(entry.rightId);
    // The matched side always comes from the SDK; the candidate side is a loaded
    // item. Both must resolve so titles/statuses/types/created_at are real.
    if (!leftItem || !rightItem) continue;
    const left = duplicatePairItem(leftItem);
    const right = duplicatePairItem(rightItem);
    const [a, b] = left.id <= right.id ? [left, right] : [right, left];
    pairs.push({
      id: key,
      items: [a, b],
      score: Math.round(entry.score * 1000) / 1000,
      reason: entry.reason,
      remediation: duplicateRemediationCommand(a, b, statusRegistry),
    });
  }
  pairs.sort((x, y) => (y.score - x.score) || compareText(x.id, y.id));
  return pairs;
}

/** Maximum similarity scans in flight at once during a duplicate sweep. */
const DUPLICATE_SCAN_CONCURRENCY = 8;

/**
 * Score every candidate against the tracker with the shared SDK similarity
 * primitive, running at most {@link DUPLICATE_SCAN_CONCURRENCY} scans at a time.
 *
 * Concurrency is safe and order-independent here: each scan is an independent
 * read, and `collapseDuplicatePairs` folds the results into unordered pairs and
 * re-sorts them, so the completion order cannot change the report. The cap exists
 * so a large workspace does not open an unbounded number of concurrent reads.
 *
 * Every scan reads the whole tracker, so this is the way for projects that are too
 * large for one search over all pairs; see {@link findDuplicateMatches}.
 */
export async function scanCandidatesForDuplicates(
  candidates: readonly PmItem[],
  pmRoot: string,
  threshold: number,
): Promise<Map<string, SimilarItemMatch[]>> {
  const matchesByCandidate = new Map<string, SimilarItemMatch[]>();
  let next = 0;
  const workers = Array.from(
    { length: Math.min(DUPLICATE_SCAN_CONCURRENCY, candidates.length) },
    async () => {
      for (;;) {
        const index = next;
        next += 1;
        if (index >= candidates.length) return;
        const candidate = candidates[index];
        const result = await findSimilarItems(
          { title: titleOf(candidate), description: candidate.description, excludeIds: [candidate.id] },
          { pmRoot, threshold, limit: 20 },
        );
        matchesByCandidate.set(candidate.id, result.items);
      }
    },
  );
  await Promise.all(workers);
  return matchesByCandidate;
}

/**
 * Compare all items in one pass and keep the pairs that hold a candidate, so a new
 * item is still compared with every old one. The pairs and scores equal those of
 * one search per candidate, which needs about a hundred times as long and stops at
 * 20 matches. When pm refuses the pass (more than a million pairs), the candidates
 * are searched one by one instead, and when it reaches its limit of clusters, as well.
 */
async function findDuplicateMatches(candidates: readonly PmItem[], pmRoot: string, threshold: number): Promise<Map<string, SimilarItemMatch[]>> {
  if (candidates.length === 0) return new Map();
  try {
    const { clusters, count } = await findDuplicateClusters({ pmRoot, threshold, limit: MAX_CLUSTERS });
    const matches = new Map(candidates.map(({ id }): [string, SimilarItemMatch[]] => [id, []]));
    for (const cluster of clusters) {
      const members = new Map(cluster.items.map((item) => [item.id, item]));
      for (const { left_id, right_id, score, reason } of cluster.matches) {
        matches.get(left_id)?.push({ ...members.get(right_id)!, score, reason });
        matches.get(right_id)?.push({ ...members.get(left_id)!, score, reason });
      }
    }
    if (count >= MAX_CLUSTERS) {
      const found = await scanCandidatesForDuplicates(candidates, pmRoot, threshold);
      for (const [id, more] of found) matches.get(id)!.push(...more);
    }
    return matches;
  } catch (error) {
    if (!isTooManyPairs(error)) throw error;
    return scanCandidatesForDuplicates(candidates, pmRoot, threshold);
  }
}

/** Whether pm refused a duplicate search because of the number of pairs. */
function isTooManyPairs(error: unknown): boolean {
  return (error as { code?: unknown }).code === "duplicate_sweep_cost_limit";
}

/**
 * Build the full duplicate-sweep summary from precomputed per-candidate matches.
 * This is the pure, testable core of `brief duplicates`: it selects candidates
 * (status/since filtering), collapses matches into ranked pairs, truncates to
 * `limit`, and attaches the report metadata. The command handler supplies the
 * `findSimilarItems` results so tests never need a live tracker.
 */
export function buildDuplicateSweep(
  items: PmItem[],
  matchesByCandidate: ReadonlyMap<string, readonly SimilarItemMatch[]>,
  options: DuplicateSweepOptions = {},
): DuplicateSweepSummary {
  const threshold = options.threshold ?? 0.6;
  const limit = options.limit ?? 20;
  const itemsById = new Map<string, PmItem>();
  for (const item of items) itemsById.set(item.id, item);
  // A negative or zero limit is a caller mistake, not "no duplicates". Silently
  // returning an empty report alongside a non-zero `scanned` reads as a clean
  // tracker, which is the most misleading possible answer.
  if (!Number.isInteger(limit) || limit <= 0) {
    throw new CommandError(`limit must be a positive integer (received ${limit})`, EXIT_CODE.USAGE);
  }
  // The caller already had to select candidates in order to scan them, so it can
  // pass that exact list through. Re-deriving it here would run the same filter a
  // second time and leave two places that must agree about what a candidate is.
  const candidates = options.candidates ?? selectDuplicateCandidates(items, options);
  const ranked = collapseDuplicatePairs(candidates, matchesByCandidate, itemsById, options.statusRegistry);
  const pairs = ranked.slice(0, limit);
  return {
    pairs,
    count: pairs.length,
    // `total` and `truncated` let a caller tell "3 pairs found" apart from "3 of
    // 40 shown", matching what `brief since` and `brief diverge` already expose.
    total: ranked.length,
    truncated: ranked.length > pairs.length,
    threshold,
    scanned: candidates.length,
    generatedAt: options.generatedAt ?? new Date().toISOString(),
  };
}

/** Render a duplicate-sweep summary as plain text (the default format). */
export function renderTextDuplicates(summary: DuplicateSweepSummary): string {
  const lines: string[] = [];
  if (summary.pairs.length === 0) {
    lines.push(`No likely duplicate items found (threshold ${summary.threshold}, scanned ${summary.scanned}).`);
    return `${lines.join("\n")}\n`;
  }
  lines.push(`pm brief duplicates — ${summary.pairs.length} likely duplicate pair(s) (threshold ${summary.threshold}, scanned ${summary.scanned})`);
  lines.push("");
  for (const pair of summary.pairs) {
    lines.push(`${pair.id}  score ${pair.score}  ${pair.reason}`);
    for (const item of pair.items) {
      lines.push(`  ${item.id}: ${escapeLine(item.title)} (${itemState(item)})`);
    }
    lines.push(`  → ${pair.remediation}`);
  }
  return `${lines.join("\n")}\n`;
}

/** Render a duplicate-sweep summary as markdown. */
export function renderMarkdownDuplicates(summary: DuplicateSweepSummary): string {
  const lines: string[] = ["# pm brief duplicates", ""];
  lines.push(`Threshold ${summary.threshold} | scanned ${summary.scanned} | pairs ${summary.pairs.length} | generated ${summary.generatedAt}`);
  lines.push("");
  if (summary.pairs.length === 0) {
    lines.push("_No likely duplicate items found._");
    return `${lines.join("\n")}\n`;
  }
  for (const pair of summary.pairs) {
    lines.push(`## ${pair.id} — score ${pair.score} (${pair.reason})`);
    for (const item of pair.items) {
      lines.push(`- \`${item.id}\` ${escapeLine(item.title)} (${itemState(item)})`);
    }
    lines.push("");
    lines.push(`**Suggested:** \`${pair.remediation}\``);
    lines.push("");
  }
  return `${lines.join("\n")}\n`;
}


/** Render a standalone governance summary as plain text (the `brief governance` default format). */
export function renderTextGovernance(g: GovernanceSummary): string {
  const lines: string[] = [`pm brief governance — generated ${g.generatedAt}`, ""];
  let any = false;
  if (g.duplicateClusters.length > 0) {
    any = true;
    const more = g.duplicateClustersTotal > g.duplicateClusters.length ? ` (+${g.duplicateClustersTotal - g.duplicateClusters.length} more)` : "";
    lines.push(`Duplicate clusters (threshold ${g.threshold})${more}:`);
    for (const cluster of g.duplicateClusters) {
      lines.push(`  ${cluster.clusterId}  score ${cluster.maxScore}  ${cluster.reason}`);
      for (const item of cluster.items) lines.push(`    ${item.id}: ${escapeLine(item.title)} (${itemState(item)})`);
      for (const more of unnamedMembers(cluster)) lines.push(`    ${more}`);
      if (cluster.remediation) lines.push(`    \u2192 ${cluster.remediation}`);
    }
    lines.push("");
  }
  if (g.staleInProgress.length > 0) {
    any = true;
    const more = g.staleInProgressTotal > g.staleInProgress.length ? ` (+${g.staleInProgressTotal - g.staleInProgress.length} more)` : "";
    lines.push(`Stale in-progress (${g.staleThresholdHours}h threshold)${more}:`);
    for (const item of g.staleInProgress) {
      lines.push(`  ${item.id}: ${item.ageHours}h since last activity (${item.lastActivityAt})`);
      if (item.remediation) lines.push(`    \u2192 ${item.remediation}`);
    }
    lines.push("");
  }
  if (g.storageFindings.length > 0) {
    any = true;
    const more = g.storageFindingsTotal > g.storageFindings.length ? ` (+${g.storageFindingsTotal - g.storageFindings.length} more)` : "";
    lines.push(`Storage integrity${more}:`);
    for (const finding of g.storageFindings) {
      const idPart = finding.id ? ` ${finding.id}` : "";
      lines.push(`  ${finding.kind}${idPart}: ${finding.detail} (${finding.path})`);
      if (finding.remediation) lines.push(`    \u2192 ${finding.remediation}`);
    }
    lines.push("");
  }
  if (g.secretFindings.length > 0) {
    any = true;
    const more = g.secretFindingsTotal > g.secretFindings.length ? ` (+${g.secretFindingsTotal - g.secretFindings.length} more)` : "";
    // \u26a0 Secret values are NEVER printed \u2014 only item id, field, and detector rule.
    lines.push(`\u26a0 Secrets in item text${more}:`);
    for (const finding of g.secretFindings) {
      lines.push(`  ${finding.itemId} field ${finding.field} \u2014 detector: ${finding.rule}`);
      if (finding.remediation) lines.push(`    \u2192 ${finding.remediation}`);
    }
    lines.push("");
  }
  if (!any) lines.push("No governance findings.");
  for (const check of g.notChecked ?? []) lines.push(`Not checked: ${escapeLine(check)}`);
  return `${lines.join("\n")}\n`;
}

/** Render a standalone governance summary as markdown. */
export function renderMarkdownGovernance(g: GovernanceSummary): string {
  const lines = ["# pm brief governance", "", `Generated: ${g.generatedAt}`, ""];
  const body = renderGovernanceSections(g, false);
  if (body.length === 0) lines.push("_No governance findings._");
  else lines.push(...body);
  return `${lines.join("\n")}\n`;
}

/** Read the token cap using the same flag aliases on every brief command. */
function readCommandTokenBudget(options: Record<string, unknown>, fallback: number): number {
  return readInt(options, ["token-budget", "tokenBudget", "max-tokens", "maxTokens"], fallback);
}

/** Build the workspace brief shared by the main and handoff-prompt commands. */
async function buildCommandBrief(ctx: CommandHandlerContext, options: Record<string, unknown>, format: BriefFormat): Promise<AgentBrief> {
  const { focusIds, focusTypes } = parseFocus(asArray(options.focus));
  const includeHistory = readBool(options, "include-history", "includeHistory");
  const historyLimit = readInt(options, ["history-limit", "historyLimit"], 10);
  const briefDependencyOrder = readBool(options, "dependency-order", "dependencyOrder");
  const skipGovernance = readBool(options, "no-governance", "noGovernance");
  const generatedAt = new Date().toISOString();
  const items = await readWorkspaceItems(ctx);
  // Collect governance findings unless explicitly skipped. The scanners run
  // concurrently with no dependency on the brief's ranking, so they do not
  // block the build — but they are awaited here so the JSON/text output is
  // complete in one pass.
  const governance = skipGovernance ? undefined : await collectGovernance(items, {
    threshold: parseDuplicateThreshold(readString(options, "governance-threshold"), 0.6),
    staleHours: readNonNegativeInt(options, ["stale-hours", "staleHours"], 72),
    generatedAt,
    pmRoot: ctx.pm_root,
  }, items);
  // Pending merge-decision receipts are always surfaced (never skippable): a
  // pending receipt means a peer's edit was silently discarded and the agent's
  // context is compromised, which is never safe to hide. `pm validate` reports
  // ok: true and never mentions receipts (unbraind/pm-cli#770).
  const mergeDecisions = await collectPendingMergeDecisions(ctx.pm_root);
  return buildBrief(items, {
    statusRegistry: await readStatusRegistry(ctx.pm_root),
    format,
    tokenBudget: readCommandTokenBudget(options, format === "prompt" ? 2500 : 4000),
    dependencyOrder: briefDependencyOrder,
    focusIds,
    focusTypes,
    statuses: asArray(options.status),
    assignee: readString(options, "assignee"),
    includeClosed: readBool(options, "include-closed", "includeClosed"),
    includeHistory,
    historyLimit,
    staleDays: readNonNegativeInt(options, ["stale-days", "staleDays"], 7),
    completedDays: readInt(options, ["completed-days", "completedDays"], 7),
    generatedAt,
    pmRoot: ctx.pm_root,
    workspace: await portableWorkspaceLabel(ctx.pm_root),
    pmVersion: pmVersion(),
    governance,
    mergeDecisions,
    // Keep the brief's next-work section aligned with `pm next` (companion gyi1).
    // Skipped under `--dependency-order` so the explicit prerequisite-first sort wins.
    ...(format === "prompt" ? {} : { nextOrder: briefDependencyOrder ? undefined : await readNextOrder(ctx, { limit: 200, assignee: readString(options, "assignee") }) }),
  });
}

/** Dispatch the common history-report formats while keeping separate renderer implementations. */
function renderHistoryDocument<T extends object>(
  summary: T, format: string, renderers: Record<"text" | "slack" | "markdown", (summary: T) => string>,
): string {
  if (format === "json") return jsonDocument(summary);
  return renderers[format === "text" || format === "slack" ? format : "markdown"](summary);
}

/** Select the delta renderers for the history command. */
const DELTA_RENDERERS = { text: renderTextDelta, slack: renderSlackDelta, markdown: renderMarkdownDelta };
/** Select the divergence renderers for the history command. */
const DIVERGENCE_RENDERERS = { text: renderTextDivergence, slack: renderSlackDivergence, markdown: renderMarkdownDivergence };

/** Write and report a document receipt, or hand the document to the host's output service. */
function deliverBriefDocument(
  ctx: CommandHandlerContext, structured: object, rendered: string, format: string,
  outputPath: string | undefined, counts: () => object,
): object {
  if (outputPath) {
    writeFileSync(outputPath, rendered, "utf-8");
    return readOutputAwareResult(ctx, structured, { ok: true, format, output: outputPath, ...counts() });
  }
  return readOutputAwareResult(ctx, structured, renderedCommandResult(rendered));
}

/** Deliver the full and prompt views with their common file-receipt counts. */
function deliverBriefView(
  ctx: CommandHandlerContext, brief: AgentBrief, output: string, format: string, options: Record<string, unknown>,
): object {
  return deliverBriefDocument(ctx, brief, output, format, readString(options, "output"), () => ({
    next: brief.next.length, risks: brief.risks.length, truncated: brief.budget.truncated,
  }));
}

/** The row contract shared by the main and prompt views of the same brief. */
const BRIEF_ROW_KEYS = ["focus", "next", "blockers", "risks", "staleContext", "momentum.recent", "decisionsNeeded", "recommendedPmUpdates"];

/** History-report flags whose help and parsing are identical across delta and divergence. */
const HISTORY_OUTPUT_FLAGS: FlagDefinition[] = [
  { long: "--token-budget", value_name: "n", description: "Approx max output token budget (alias --max-tokens; default 4000)", type: "string" },
  { long: "--max-tokens", value_name: "n", description: "Alias for --token-budget", type: "string" },
  { long: "--format", value_name: "format", description: "Output format: markdown, text, json, or slack (default markdown)", type: "string" },
  { long: "--output", value_name: "file", description: "Write output to a file", type: "string" },
];

/** Output flag shared by the three focused read commands. */
const COMPACT_FORMAT_FLAG: FlagDefinition = {
  long: "--format", value_name: "format", description: "Output format: text or json", type: "string",
};

/** Output flags shared by the standalone governance reports. */
const GOVERNANCE_OUTPUT_FLAGS: FlagDefinition[] = [
  { long: "--format", value_name: "format", description: "Output format: text, json, or markdown (default: text)", type: "string" },
  { long: "--output", value_name: "file", description: "Write output to a file", type: "string" },
];

/**
 * Register every `brief`, `brief prompt`, `brief since` and `brief diverge`
 * command on the pm extension API, sharing one common-flag block.
 *
 * Wires the shared flags (--token-budget, --focus, --format, ...) onto each
 * command and binds each handler to its renderer and budget applier, so the
 * command surface is defined in one place rather than re-declared per command.
 *
 * @param api - Extension API the commands are registered against.
 */
function registerCommands(api: ExtensionApi): void {
  registerHandoffCommands(api);
  registerDecisionAlternativesCommand(api);
  registerDisclosureCommand(api);
  registerActionPrerequisiteCommand(api);
  registerDecisionFollowThroughCommands(api);
  const commonFlags: FlagDefinition[] = [
    { long: "--token-budget", value_name: "n", description: "Approximate maximum output token budget (alias: --max-tokens; default: 4000 for brief, 2500 for prompt)", type: "string" },
    { long: "--max-tokens", value_name: "n", description: "Alias for --token-budget (default: 4000 for brief, 2500 for prompt)", type: "string" },
    { long: "--focus", value_name: "id|type:Type", description: "Focus item id or 'type:Type' to highlight all items of a type (repeatable or comma-separated)", type: "string", repeatable: true },
    { long: "--status", value_name: "status", description: "Statuses to include (comma-separated)", type: "string" },
    { long: "--assignee", value_name: "name", description: "Only include items assigned to this actor", type: "string" },
    { long: "--stale-days", value_name: "n", description: "Days before an open item is stale (default: 7)", type: "string" },
    { long: "--completed-days", value_name: "n", description: "Window in days for the momentum/velocity summary (default: 7)", type: "string" },
    { long: "--dependency-order", description: "Prefer prerequisite work before dependents in next-work ranking", type: "boolean" },
    { long: "--format", value_name: "format", description: "Output format: markdown, json, or slack", type: "string" },
    { long: "--output", value_name: "file", description: "Write output to a file", type: "string" },
    { long: "--include-closed", description: "Allow closed focus items in the brief", type: "boolean" },
    { long: "--include-history", description: "Include recent pm activity in the brief", type: "boolean" },
    { long: "--history-limit", value_name: "n", description: "Number of recent activity entries to include (default: 10)", type: "string" },
    { long: "--no-governance", description: "Skip the sdk/governance scan (duplicate clusters, stale in-progress, storage integrity, secrets) for a faster brief", type: "boolean" },
    { long: "--governance-threshold", value_name: "0..1", description: "Similarity threshold for the governance duplicate-cluster scan (default: 0.6)", type: "string" },
    { long: "--stale-hours", value_name: "n", description: "Stale in-progress threshold in hours for the governance scan (default: 72)", type: "string" },
  ];
  api.registerCommand({
    name: "brief",
    read_output: { row_keys: [...BRIEF_ROW_KEYS] },
    description: "Generate a token-budgeted agent brief from pm items.",
    intent: "turn pm state into compact next-work context for agents",
    examples: ["pm brief", "pm brief --focus pm-1234 --max-tokens 3000", "pm brief --dependency-order --format json"],
    flags: commonFlags,
    async run(ctx: CommandHandlerContext) {
      const options = readCommandOptions(ctx);
      const format = readCommandFormat(options, ctx.global, "markdown", ["markdown", "json", "slack"], "--format must be markdown, json, or slack");
      const brief = await buildCommandBrief(ctx, options, format);
      const output = renderBrief(brief, format);
      return deliverBriefView(ctx, brief, output, format, options);
    },
  });
  api.registerCommand({
    name: "brief prompt",
    read_output: { row_keys: [...BRIEF_ROW_KEYS] },
    description: "Render a compact copy-pasteable agent handoff prompt from pm state.",
    intent: "turn pm state into executable next-turn instructions for coding agents",
    examples: ["pm brief prompt", "pm brief prompt --focus pm-1234 --max-tokens 2000", "pm brief prompt --dependency-order --output HANDOFF.md"],
    flags: commonFlags.filter((flag) => flag.long !== "--format"),
    async run(ctx: CommandHandlerContext) {
      const options = readCommandOptions(ctx);
      const brief = await buildCommandBrief(ctx, options, "prompt");
      const output = renderAgentPrompt(brief);
      return deliverBriefView(ctx, brief, output, "prompt", options);
    },
  });
  api.registerCommand({
    name: "brief next",
    read_output: { row_keys: ["next"] },
    description: "Return ranked next work items from pm state.",
    examples: ["pm brief next --count 5", "pm brief next --dependency-order --format json"],
    flags: [
      { long: "--count", short: "-n", value_name: "n", description: "Number of next items (default: 5)", type: "string" },
      { long: "--assignee", value_name: "name", description: "Only include items assigned to this actor", type: "string" },
      { long: "--status", value_name: "status", description: "Statuses to include, comma-separated (default: all that can start)", type: "string" },
      { long: "--dependency-order", description: "Prefer prerequisite work before dependents", type: "boolean" },
      { long: "--explain", description: "Include compact ranking evidence in text output", type: "boolean" },
      { long: "--confidence", description: "Include ranking confidence in text output", type: "boolean" },
      { ...COMPACT_FORMAT_FLAG },
    ],
    async run(ctx: CommandHandlerContext) {
      const options = readCommandOptions(ctx);
      const format = readCompactFormat(ctx, options);
      const nextCount = readInt(options, ["count"], 5);
      const assignee = readString(options, "assignee");
      const dependencyOrder = readBool(options, "dependency-order", "dependencyOrder");
      const nextOptions: BriefOptions = {
        statusRegistry: await readStatusRegistry(ctx.pm_root),
        nextCount,
        assignee,
        statuses: asArray(options.status),
        dependencyOrder,
        generatedAt: new Date().toISOString(),
        // Delegate ranking to the canonical `pm next` scorer so `brief next`
        // agrees with `pm next` on the top item (companion gyi1). Request a
        // generous window so the shown top-N is ordered from the full ready set.
        // Skipped when `--dependency-order` is requested: that flag deliberately
        // overrides the default ranking, so we avoid both the override and the
        // extra read.
        nextOrder: dependencyOrder ? undefined : await readNextOrder(ctx, { limit: Math.max(nextCount, 200), assignee }),
      };
      const allItems = await readWorkspaceItems(ctx);
      const explain = readBool(options, "explain");
      const confidence = readBool(options, "confidence");
      const explained = explain ? explainNextItems(allItems, nextOptions) : [];
      const next = explain ? explained.map((entry) => entry.item) : selectNextItems(allItems, nextOptions);
      if (format === "json") {
        const payload = explain ? { next, explanations: explained } : { next };
        return readOutputAwareResult(ctx, payload, { ...renderedCommandResult(jsonDocument(payload)), next });
      }
      const textOutput = explain
        ? explained.map((entry) => renderNextExplanationLine(entry)).join("\n")
        : next.map((item) => {
          const parts = [`${item.id}: ${escapeLine(item.title)} - ${item.whyNow}`, `score ${item.rankingScore}`];
          if (confidence) parts.push(`confidence ${item.confidence}`);
          if (item.assignee) parts.push(`assigned to ${escapeLine(item.assignee)}`);
          return parts.join(" | ");
        }).join("\n");
      return readOutputAwareResult(ctx, { next }, { ...renderedCommandResult(`${textOutput || "No open work matched the filters."}\n`), next });
    },
  });
  api.registerCommand({
    name: "brief stale",
    read_output: { row_keys: ["stale"] },
    description: "List stale open or in-progress pm items.",
    examples: ["pm brief stale --days 14", "pm brief stale --format json"],
    flags: [
      { long: "--days", value_name: "n", description: "Days before an item is stale (default: 7)", type: "string" },
      { ...COMPACT_FORMAT_FLAG },
    ],
    async run(ctx: CommandHandlerContext) {
      const options = readCommandOptions(ctx);
      const format = readCompactFormat(ctx, options);
      const staleDays = readNonNegativeInt(options, ["days"], 7);
      const stale = detectStaleContext(await readWorkspaceItems(ctx), {
        statusRegistry: await readStatusRegistry(ctx.pm_root),
        staleDays,
        generatedAt: new Date().toISOString(),
      });
      if (format === "json") {
        return readOutputAwareResult(ctx, { stale }, { ...renderedCommandResult(jsonDocument({ stale })), stale });
      }
      const lines = stale.map((item) => `${item.itemId}: ${escapeLine(item.title)} - ${item.daysStale} day(s) stale`);
      if (lines.length === 0) lines.push(`No open item is older than ${staleDays} day(s) without an update.`);
      return readOutputAwareResult(ctx, { stale }, { ...renderedCommandResult(`${lines.join("\n")}\n`), stale });
    },
  });
  api.registerCommand({
    name: "brief momentum",
    read_output: { row_keys: ["momentum.recent"] },
    description: "Summarize recently closed pm items with throughput and cycle time.",
    intent: "give agents velocity context (what shipped, how fast) for planning decisions",
    examples: ["pm brief momentum", "pm brief momentum --days 14", "pm brief momentum --format json"],
    flags: [
      { long: "--days", value_name: "n", description: "Window in days for closed-item lookback (default: 7)", type: "string" },
      { ...COMPACT_FORMAT_FLAG },
    ],
    async run(ctx: CommandHandlerContext) {
      const options = readCommandOptions(ctx);
      const format = readCompactFormat(ctx, options);
      const momentum = summarizeMomentum(await readWorkspaceItems(ctx), {
        statusRegistry: await readStatusRegistry(ctx.pm_root),
        completedDays: readInt(options, ["days"], 7),
        generatedAt: new Date().toISOString(),
      });
      if (format === "json") {
        return readOutputAwareResult(ctx, { momentum }, renderedCommandResult(jsonDocument({ momentum })));
      }
      const lines = renderMomentumLines(momentum, "text");
      return readOutputAwareResult(ctx, { momentum }, renderedCommandResult(`${lines.join("\n")}\n`));
    },
  });
  api.registerCommand({
    name: "brief since",
    read_output: { row_keys: ["items"] },
    description: "Summarize what changed in the workspace since a checkpoint (delta brief).",
    intent: "give an agent resuming work a precise, token-budgeted delta instead of a full re-read",
    examples: ["pm brief since 7d", "pm brief since 2026-07-20 --format json", "pm brief since 2026-07-20T00:00:00Z --until 2026-07-22 --by alice"],
    arguments: [{ name: "checkpoint", required: true, description: "Lower bound: a bare relative window treated as 'ago' (e.g. 7d, 24h, 2w), a signed relative (-7d), an ISO timestamp, or a date (2026-07-20)" }],
    flags: [
      { long: "--until", value_name: "checkpoint", description: "Upper bound timestamp/relative (pm activity --to)", type: "string" },
      { long: "--by", value_name: "name", description: "Only include changes made by this author", type: "string" },
      { long: "--limit", value_name: "n", description: "Max activity entries to scan (default 1000)", type: "string" },
      { long: "--max-items", value_name: "n", description: "Max changed items to render (default 40)", type: "string" },
      ...HISTORY_OUTPUT_FLAGS.map(flag => ({ ...flag })),
    ],
    async run(ctx: CommandHandlerContext) {
      const options = readCommandOptions(ctx);
      const rawCheckpoint = (ctx.args?.[0] ?? "").trim();
      if (!rawCheckpoint) throw new CommandError("pm brief since requires a <checkpoint> (ISO timestamp or relative window like 7d)", EXIT_CODE.USAGE);
      const checkpoint = normalizeCheckpoint(rawCheckpoint);
      const format = readHistoryFormat(ctx, options);
      const untilRaw = readString(options, "until");
      const until = untilRaw ? normalizeCheckpoint(untilRaw) : undefined;
      // This is a *filter* ("whose changes to show"), which is a different
      // concept from pm's host-owned global `--author` ("override mutation
      // author for this invocation"). The global cannot be reused here: agents
      // routinely run `pm --author <agent-id> …`, which would silently narrow
      // every brief to that agent's own changes. Hence the distinct `--by`.
      const author = readString(options, "by");
      const limit = readInt(options, ["limit"], 1000);
      const maxItems = readInt(options, ["max-items", "maxItems"], 40);
      const tokenBudget = readCommandTokenBudget(options, 4000);
      const workspace = ctx.pm_root;
      const entries = readActivitySince(workspace, { from: checkpoint, to: until, author, limit });
      const items = await readWorkspaceItems(ctx);
      const itemsById = new Map<string, PmItem>();
      for (const item of items) itemsById.set(item.id, item);
      const summary = buildDelta(entries, itemsById, {
        statusRegistry: await readStatusRegistry(ctx.pm_root),
        since: checkpoint,
        until,
        author,
        generatedAt: new Date().toISOString(),
        workspace: await portableWorkspaceLabel(workspace),
        pmVersion: pmVersion(),
        maxItems,
        tokenBudget,
        format,
      });
      const outputPath = readString(options, "output");
      const output = renderHistoryDocument(summary, format, DELTA_RENDERERS);
      return deliverBriefDocument(ctx, summary, output, format, outputPath, () => ({
        itemsChanged: summary.totals.itemsChanged, truncated: summary.truncated ?? false,
      }));
    },
  });
  api.registerCommand({
    name: "brief diverge",
    read_output: { row_keys: ["items"] },
    description: "Preview pm item divergence between two git branches before merging (multi-agent collision check).",
    intent: "let an agent see which items both branches touched, and whether the field-aware merge driver will resolve them cleanly, before running git merge",
    examples: ["pm brief diverge", "pm brief diverge main", "pm brief diverge --base main --head feat/other --format json"],
    arguments: [{ name: "base", required: false, description: "Base ref to compare against (default: origin/HEAD, else main, else master)" }],
    flags: [
      { long: "--base", value_name: "ref", description: "Explicit base ref (wins over positional)", type: "string" },
      { long: "--head", value_name: "ref", description: "Head ref (default: HEAD)", type: "string" },
      { long: "--include-clean", description: "Also list items touched by only one side individually", type: "boolean" },
      { long: "--max-items", value_name: "n", description: "Max items to render (default 40)", type: "string" },
      ...HISTORY_OUTPUT_FLAGS.map(flag => ({ ...flag })),
    ],
    async run(ctx: CommandHandlerContext) {
      const options = readCommandOptions(ctx);
      const positionalBase = (ctx.args?.[0] ?? "").trim() || undefined;
      const explicitBase = readString(options, "base");
      const headRef = readString(options, "head") ?? "HEAD";
      const includeClean = readBool(options, "include-clean", "includeClean");
      const maxItems = readInt(options, ["max-items", "maxItems"], 40);
      const tokenBudget = readCommandTokenBudget(options, 4000);
      const format = readHistoryFormat(ctx, options);

      const workspace = ctx.pm_root;
      const cwd = process.cwd();
      const repoRoot = resolveRepoRoot(cwd);
      const pmRootRel = pmRootRelFromCtx(workspace, repoRoot);

      // resolve refs
      const baseRef = explicitBase ?? positionalBase ?? detectDefaultBase(repoRoot);
      const baseSha = resolveRef(repoRoot, baseRef);
      const headSha = resolveRef(repoRoot, headRef);
      const ancestorSha = mergeBase(repoRoot, baseSha, headSha);

      // ancestor commit date for the 'pm brief since' recommendation
      let ancestorDate: string | undefined;
      if (ancestorSha) {
        const dateResult = spawnSync("git", ["show", "-s", "--format=%cI", ancestorSha], { cwd: repoRoot, encoding: "utf-8", maxBuffer: GIT_MAX_BUFFER });
        if (dateResult.status === 0 && dateResult.stdout?.trim()) ancestorDate = dateResult.stdout.trim();
      }

      // collect changed paths on each side relative to the ancestor
      const basePaths = ancestorSha
        ? listChangedPaths(repoRoot, ancestorSha, baseSha, pmRootRel)
        : listChangedPaths(repoRoot, undefined, baseSha, pmRootRel);
      const headPaths = ancestorSha
        ? listChangedPaths(repoRoot, ancestorSha, headSha, pmRootRel)
        : listChangedPaths(repoRoot, undefined, headSha, pmRootRel);

      // classify each path as history or toon, extract item ids
      const baseHistoryIds = new Set<string>();
      const baseToonIds = new Set<string>();
      classifyPaths(basePaths, pmRootRel, baseHistoryIds, baseToonIds);
      const headHistoryIds = new Set<string>();
      const headToonIds = new Set<string>();
      classifyPaths(headPaths, pmRootRel, headHistoryIds, headToonIds);

      // union of all touched item ids
      const allIds = new Set<string>([...baseHistoryIds, ...headHistoryIds, ...baseToonIds, ...headToonIds]);

      // Fence check: ask git which merge driver it would actually apply, rather than
      // parsing the repo-root .gitattributes — git also honours attributes files in
      // parent directories of the target and the untracked .git/info/attributes.
      // Probe a real observed .toon path when one is available so the answer reflects
      // the directory actually in play.
      const observedToonPath = [...basePaths, ...headPaths].find((p) => p.endsWith(".toon"));
      const probes = fenceProbePaths(pmRootRel, observedToonPath);
      const attrs = checkAttrMerge(repoRoot, [probes.historyPath, probes.itemPath]);
      const fence = evaluateFence({
        historyAttr: attrs.get(probes.historyPath),
        itemToonAttr: attrs.get(probes.itemPath),
        itemToonDriver: gitConfigGet(repoRoot, "merge.pm-item-toon.driver"),
        historyDriver: gitConfigGet(repoRoot, "merge.pm-history.driver"),
      });

      // The set of item ids with a .toon at a revision depends only on the revision,
      // so each of the three trees is listed exactly once here rather than once per
      // item per side (which cost 3N full-tree scans on a single invocation).
      // listChangedPaths is reused so a failed ls-tree raises instead of being read
      // as "the item is absent", which would misclassify items as delete-vs-edit.
      const toonIdsAt = (sha: string): Set<string> => {
        const toonIds = new Set<string>();
        classifyPaths(listChangedPaths(repoRoot, undefined, sha, pmRootRel), pmRootRel, new Set<string>(), toonIds);
        return toonIds;
      };
      const ancestorToonIds = ancestorSha ? toonIdsAt(ancestorSha) : new Set<string>();
      const baseToonIdsPresent = toonIdsAt(baseSha);
      const headToonIdsPresent = toonIdsAt(headSha);

      const items: DivergeItem[] = [];
      for (const itemId of allIds) {
        const historyRel = `${pmRootRel}/history/${itemId}.jsonl`;

        // One scan per ledger: scanHistoryJsonl returns events and the unusable-line
        // count together, so a ledger near the 64 MiB buffer is not JSON-parsed twice.
        const ancestorScan = ancestorSha ? scanHistoryJsonl(readBlob(repoRoot, ancestorSha, historyRel)) : { events: [], malformedLines: 0 };
        const ancestorPresent = ancestorToonIds.has(itemId);
        const baseScan = scanHistoryJsonl(readBlob(repoRoot, baseSha, historyRel));
        const basePresent = baseToonIdsPresent.has(itemId);
        const headScan = scanHistoryJsonl(readBlob(repoRoot, headSha, historyRel));
        const headPresent = headToonIdsPresent.has(itemId);

        items.push(classifyItemDivergence({
          id: itemId,
          ancestor: { events: ancestorScan.events, itemPresent: ancestorPresent },
          base: { events: baseScan.events, itemPresent: basePresent, malformedLines: baseScan.malformedLines },
          head: { events: headScan.events, itemPresent: headPresent, malformedLines: headScan.malformedLines },
        }));
      }

      const summary = buildDivergence(items, {
        base: baseRef,
        head: headRef,
        baseSha,
        headSha,
        ancestorSha,
        ancestorDate,
        workspace: pmRootRel,
        pmVersion: pmVersion(),
        generatedAt: new Date().toISOString(),
        fence,
        includeClean,
        maxItems,
        tokenBudget,
        format,
        mergeDecisions: await collectPendingMergeDecisions(workspace),
      });

      const outputPath = readString(options, "output");
      const output = renderHistoryDocument(summary, format, DIVERGENCE_RENDERERS);
      return deliverBriefDocument(ctx, summary, output, format, outputPath, () => ({
        verdict: summary.verdict, itemsChanged: summary.totals.itemsChanged, truncated: summary.truncated ?? false,
      }));
    },
  });
  api.registerCommand({
    name: "brief duplicates",
    read_output: { row_keys: ["pairs"] },
    description: "Sweep the merged tracker for near-duplicate items the create-time advisory cannot see across branches.",
    intent: "close the loop after merging multiple agent branches: report the duplicate pairs that landed on main and suggest a relate remediation for each",
    examples: ["pm brief duplicates", "pm brief duplicates --threshold 0.5 --since 2026-07-25", "pm brief duplicates --format json --limit 5"],
    flags: [
      { long: "--threshold", value_name: "0..1", description: "Inclusive similarity threshold on the 0..1 scale (default: 0.6)", type: "string" },
      { long: "--limit", value_name: "n", description: "Maximum pairs to report after ranking (default: 20)", type: "string" },
      { long: "--status", value_name: "status", description: "Statuses to consider as scan candidates, comma-separated (default: all)", type: "string" },
      { long: "--since", value_name: "ISO", description: "Post-merge mode: only scan items whose created_at is at or after this ISO 8601 timestamp", type: "string" },
      ...GOVERNANCE_OUTPUT_FLAGS.map(flag => ({ ...flag })),
    ],
    async run(ctx: CommandHandlerContext) {
      const { options, format, threshold } = readGovernanceOptions(ctx);
      const limit = readNonNegativeInt(options, ["limit"], 20);
      if (limit <= 0) throw new CommandError("--limit must be a positive integer", EXIT_CODE.USAGE);
      const statuses = asArray(options.status);
      const sinceRaw = readString(options, "since");
      const since = sinceRaw ? parseSinceTimestamp(sinceRaw) : undefined;

      const workspace = ctx.pm_root;
      const items = await readWorkspaceItems(ctx);
      const candidates = selectDuplicateCandidates(items, { statuses, since });
      // The SDK scores a pair the same way as the advisory of `pm create`, so both agree.
      const matchesByCandidate = await findDuplicateMatches(candidates, workspace, threshold);
      const summary = buildDuplicateSweep(items, matchesByCandidate, {
        statusRegistry: await readStatusRegistry(ctx.pm_root),
        threshold, limit, statuses, since, generatedAt: new Date().toISOString(), candidates,
      });

      const output = format === "json" ? jsonDocument(summary) : format === "markdown" ? renderMarkdownDuplicates(summary) : renderTextDuplicates(summary);
      return deliverBriefDocument(ctx, summary, output, format, readString(options, "output"), () => ({
        count: summary.count, scanned: summary.scanned,
      }));
    },
  });
  api.registerCommand({
    name: "brief governance",
    read_output: { row_keys: ["duplicateClusters", "staleInProgress", "storageFindings", "secretFindings"] },
    description: "Surface governance findings (duplicate clusters, stale in-progress, storage integrity, secrets) from sdk/governance scanners.",
    intent: "give an agent or CI a cheap, token-budgeted view of the things that will waste its time: duplicates, dead in-progress work, storage corruption, and committed secrets",
    examples: ["pm brief governance", "pm brief governance --threshold 0.5 --format json", "pm brief governance --stale-hours 168"],
    flags: [
      { long: "--threshold", value_name: "0..1", description: "Similarity threshold for the duplicate-cluster scan (default: 0.6)", type: "string" },
      { long: "--stale-hours", value_name: "n", description: "Stale in-progress threshold in hours (default: 72)", type: "string" },
      ...GOVERNANCE_OUTPUT_FLAGS.map(flag => ({ ...flag })),
    ],
    async run(ctx: CommandHandlerContext) {
      const { options, format, threshold } = readGovernanceOptions(ctx);
      const staleHours = readNonNegativeInt(options, ["stale-hours", "staleHours"], 72);
      const workspace = ctx.pm_root;
      const items = await readWorkspaceItems(ctx);
      const summary = await collectGovernanceSignals(items, {
        threshold,
        staleHours,
        generatedAt: new Date().toISOString(),
        pmRoot: workspace,
      });
      const output = format === "json" ? jsonDocument(summary) : format === "markdown" ? renderMarkdownGovernance(summary) : renderTextGovernance(summary);
      return deliverBriefDocument(ctx, summary, output, format, readString(options, "output"), () => ({
        duplicates: summary.duplicateClustersTotal, stale: summary.staleInProgressTotal, storage: summary.storageFindingsTotal, secrets: summary.secretFindingsTotal,
      }));
    },
  });
}

/**
 * Read a merge-driver command. The fence treats a missing or blank command
 * uniformly as unconfigured.
 */
function gitConfigGet(repoRoot: string, key: string): string {
  const result = spawnSync("git", ["config", "--get", key], { cwd: repoRoot, encoding: "utf-8", maxBuffer: GIT_MAX_BUFFER });
  return result.status === 0 ? result.stdout.trim() : "";
}

/**
 * Sort changed file paths into the id sets the divergence scan consumes.
 *
 * A path under `<pmRootRel>/history/*.jsonl` contributes its basename as a
 * history id; any other `*.toon` path contributes its basename as an item id.
 * The function mutates the two sets in place so the caller can accumulate across
 * multiple git listings without allocating intermediate arrays.
 *
 * @param paths - Repository-relative file paths reported changed by git.
 * @param pmRootRel - Repository-relative pm root, used to scope history files.
 * @param historyIds - Set mutated by appending each history basename found.
 * @param toonIds - Set mutated by appending each item-toon basename found.
 */
function classifyPaths(paths: string[], pmRootRel: string, historyIds: Set<string>, toonIds: Set<string>): void {
  const historyPrefix = `${pmRootRel}/history/`;
  for (const path of paths) {
    if (path.startsWith(historyPrefix) && path.endsWith(".jsonl")) {
      const basename = path.slice(historyPrefix.length, -".jsonl".length);
      historyIds.add(basename);
    } else if (path.endsWith(".toon")) {
      // The git listing is scoped to the tracker subdirectory.
      const basename = path.slice(path.lastIndexOf("/") + 1, -".toon".length);
      toonIds.add(basename);
    }
  }
}

export default defineExtension({
  name: "pm-brief",
  version: "2027.1.2",
  description: "Token-budgeted agent briefs and next-work plans for pm workspaces",
  activate(api: ExtensionApi) {
    registerCommands(api);
    if (typeof api.registerService === "function") {
      // Pre-rendered documents claim the raw output string through the
      // output_format service so the host's read-output engine never reshapes a
      // document that is already bounded by --token-budget; any other result is
      // declined and flows to the host engine, which is what carries the
      // declared read_output contracts (projection, amount, budget,
      // continuation) when a caller asks for them.
      api.registerService("output_format", renderCommandResultService);
    }
  },
});
