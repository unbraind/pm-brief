# Changelog

## Unreleased

### Added

- A brief of a large tracker checks the item files without decoding each of them again ([pm-brief-storage-check-index](https://github.com/unbraind/pm-brief/blob/main/.agents/pm/features/pm-brief-storage-check-index.toon))

## 2027.1.2 - 2027-01-02

### Fixed

- Reuse certified item metadata for brief governance ([pm-brief-7eoy](https://github.com/unbraind/pm-brief/blob/main/.agents/pm/issues/pm-brief-7eoy.toon))

### Dependencies

- Bump minimatch from 11.0.12 to 11.0.33 ([#348](https://github.com/unbraind/pm-brief/pull/348))

## 2027.1.1 - 2027-01-01

### Fixed

- Resolve the project default author for handoff commands ([pm-brief-project-author](https://github.com/unbraind/pm-brief/blob/main/.agents/pm/issues/pm-brief-project-author.toon))
- Make the npm README runnable end to end ([pm-brief-readme-walk](https://github.com/unbraind/pm-brief/blob/main/.agents/pm/issues/pm-brief-readme-walk.toon))
- Enforce genuine 100/100/100/100 source coverage in the release gate ([pm-brief-gtiy](https://github.com/unbraind/pm-brief/blob/main/.agents/pm/issues/pm-brief-gtiy.toon))

### Dependencies

- Bump jscpd ([#346](https://github.com/unbraind/pm-brief/pull/346))

## 2026.12.31 - 2026-12-31

### Fixed

- Preserve the assignee in governance stale-work scans ([pm-brief-szeh](https://github.com/unbraind/pm-brief/blob/main/.agents/pm/issues/pm-brief-szeh.toon))
- The model test of recorded coverage exceeds its limit with pm 2026.12.30 ([pm-brief-model-test-time](https://github.com/unbraind/pm-brief/blob/main/.agents/pm/issues/pm-brief-model-test-time.toon))

### Dependencies

- Bump the pm-toolchain group with 3 updates ([#337](https://github.com/unbraind/pm-brief/pull/337))

## 2026.12.30 - 2026-12-30

### Fixed

- Items with a status of the project's own are reported as unreadable files ([pm-brief-own-schema-storage-check](https://github.com/unbraind/pm-brief/blob/main/.agents/pm/issues/pm-brief-own-schema-storage-check.toon))

### Dependencies

- Bump the pm-toolchain group with 3 updates ([#335](https://github.com/unbraind/pm-brief/pull/335))

## 2026.12.29 - 2026-12-29

### Fixed

- pm brief is slow in a large project and hides a check that did not run ([pm-brief-large-projects](https://github.com/unbraind/pm-brief/blob/main/.agents/pm/issues/pm-brief-large-projects.toon))

### Other

- Adopt pm-cli 2026.11.24 host-aligned SDK behaviour ([pm-brief-0qj6](https://github.com/unbraind/pm-brief/blob/main/.agents/pm/chores/pm-brief-0qj6.toon)) (recorded late, declared release v2026.11.24)
- Adopt the released reusable Daily Release caller ([pm-brief-release-caller-rollout](https://github.com/unbraind/pm-brief/blob/main/.agents/pm/tasks/pm-brief-release-caller-rollout.toon)) (recorded late, declared release v2026.11.15)
- Close delivered pm items and reserve in progress for active work (2026-10-24) ([pm-brief-mws9](https://github.com/unbraind/pm-brief/blob/main/.agents/pm/chores/pm-brief-mws9.toon)) (recorded late, declared release v2026.10.25)
- Preserve generated changelog bytes on Windows checkouts ([pm-brief-changelog-lf](https://github.com/unbraind/pm-brief/blob/main/.agents/pm/chores/pm-brief-changelog-lf.toon)) (recorded late, declared release v2026.11.24)

### Dependencies

- Bump the pm-toolchain group with 4 updates ([#330](https://github.com/unbraind/pm-brief/pull/330))

## 2026.12.28 - 2026-12-28

### Fixed

- The brief recommends work whose status is blocked ([pm-brief-blocked-status-next](https://github.com/unbraind/pm-brief/blob/main/.agents/pm/issues/pm-brief-blocked-status-next.toon))

### Other

- Describe the declarations that the docstring check did not see ([pm-brief-docstrings-after-interfaces](https://github.com/unbraind/pm-brief/blob/main/.agents/pm/chores/pm-brief-docstrings-after-interfaces.toon))

## 2026.12.27 - 2026-12-27

### Fixed

- pm brief diverge says why it needs Git and what to use without it ([pm-brief-diverge-without-git](https://github.com/unbraind/pm-brief/blob/main/.agents/pm/issues/pm-brief-diverge-without-git.toon))

### Dependencies

- Bump the pm-github-workflows group with 2 updates ([#324](https://github.com/unbraind/pm-brief/pull/324))

## 2026.12.26 - 2026-12-26

### Dependencies

- Bump the pm-toolchain group with 2 updates ([#321](https://github.com/unbraind/pm-brief/pull/321))

## 2026.12.25 - 2026-12-25

### Dependencies

- Bump pm-changelog ([#319](https://github.com/unbraind/pm-brief/pull/319))

## 2026.12.24 - 2026-12-24

### Fixed

- Authenticate CI release lookups and continue merged releases from their tag ([pm-brief-ci-token-continuation](https://github.com/unbraind/pm-brief/blob/main/.agents/pm/issues/pm-brief-ci-token-continuation.toon))

### Dependencies

- Bump the pm-toolchain group with 2 updates ([#317](https://github.com/unbraind/pm-brief/pull/317))
- Bump the dependencies group across 1 directory with 2 updates ([#312](https://github.com/unbraind/pm-brief/pull/312))

## 2026.12.23 - 2026-12-23

### Dependencies

- Bump the pm-toolchain group with 3 updates ([#314](https://github.com/unbraind/pm-brief/pull/314))

## 2026.12.22 - 2026-12-22

### Dependencies

- Bump the pm-toolchain group with 4 updates ([#311](https://github.com/unbraind/pm-brief/pull/311))

## 2026.12.21 - 2026-12-21

### Closed

- Closed: Daily Release workflow is failing ([pm-brief-github-7e06b2eb1b44-307](https://github.com/unbraind/pm-brief/blob/main/.agents/pm/issues/pm-brief-github-7e06b2eb1b44-307.toon))

## 2026.12.20 - 2026-12-20

### Dependencies

- Bump the pm-github-workflows group with 2 updates ([#304](https://github.com/unbraind/pm-brief/pull/304))
- Bump unbraind/pm-ops/.github/workflows/daily-release.yml ([#305](https://github.com/unbraind/pm-brief/pull/305))
- Bump the codeql-action group with 2 updates ([#303](https://github.com/unbraind/pm-brief/pull/303))

## 2026.12.19 - 2026-12-19

### Closed

- Closed: Daily Release workflow is failing ([pm-brief-github-7e06b2eb1b44-297](https://github.com/unbraind/pm-brief/blob/main/.agents/pm/issues/pm-brief-github-7e06b2eb1b44-297.toon))

### Dependencies

- Bump @babel/eslint-parser ([#300](https://github.com/unbraind/pm-brief/pull/300))
- Bump the pm-toolchain group with 2 updates ([#299](https://github.com/unbraind/pm-brief/pull/299))

## 2026.12.18 - 2026-12-18

### Dependencies

- Bump the pm-toolchain group with 3 updates ([#295](https://github.com/unbraind/pm-brief/pull/295))

## 2026.12.17 - 2026-12-17

### Closed

- Closed: Daily Release workflow is failing ([pm-brief-github-7e06b2eb1b44-289](https://github.com/unbraind/pm-brief/blob/main/.agents/pm/issues/pm-brief-github-7e06b2eb1b44-289.toon))

### Dependencies

- Bump the pm-toolchain group with 2 updates ([#292](https://github.com/unbraind/pm-brief/pull/292))

## 2026.12.16 - 2026-12-16

### Other

- Restore the published release changelog sections ([pm-brief-pqf2](https://github.com/unbraind/pm-brief/blob/main/.agents/pm/chores/pm-brief-pqf2.toon))

### Dependencies

- Bump the pm-toolchain group with 3 updates ([#287](https://github.com/unbraind/pm-brief/pull/287))

## 2026.12.15 - 2026-12-15

### Dependencies

- Bump the dependencies group across 1 directory with 3 updates ([#283](https://github.com/unbraind/pm-brief/pull/283))
- Bump pm-github ([#282](https://github.com/unbraind/pm-brief/pull/282))

## 2026.12.14 - 2026-12-14

### Closed

- Closed: Gated issue sync \#224 rewrites the published 2026.11.26 changelog section ([pm-brief-github-7e06b2eb1b44-253](https://github.com/unbraind/pm-brief/blob/main/.agents/pm/issues/pm-brief-github-7e06b2eb1b44-253.toon))

## 2026.12.13 - 2026-12-13

### Dependencies

- Bump the codeql-action group with 2 updates ([#276](https://github.com/unbraind/pm-brief/pull/276))
- Bump the pm-github-workflows group with 2 updates ([#277](https://github.com/unbraind/pm-brief/pull/277))
- Bump unbraind/pm-ops/.github/workflows/daily-release.yml ([#278](https://github.com/unbraind/pm-brief/pull/278))

## 2026.12.12 - 2026-12-12

### Fixed

- Adopt the canonical fleet ESLint and duplication gates ([pm-brief-gh270](https://github.com/unbraind/pm-brief/blob/main/.agents/pm/issues/pm-brief-gh270.toon))
- Keep exported brief workspace paths portable ([pm-brief-gh268](https://github.com/unbraind/pm-brief/blob/main/.agents/pm/issues/pm-brief-gh268.toon))
- Bound seeded handoff repair model runtime ([pm-brief-w3d4](https://github.com/unbraind/pm-brief/blob/main/.agents/pm/issues/pm-brief-w3d4.toon))
- Shared delivery PR \#192 is duplicated as importer identity and blocks gated sync ([pm-brief-github-7e06b2eb1b44-213](https://github.com/unbraind/pm-brief/blob/main/.agents/pm/issues/pm-brief-github-7e06b2eb1b44-213.toon))
- Replace future-date empty-window fixture blocking PM .25 toolchain CI ([pm-brief-github-7e06b2eb1b44-193](https://github.com/unbraind/pm-brief/blob/main/.agents/pm/issues/pm-brief-github-7e06b2eb1b44-193.toon))

### Closed

- Closed: Daily gated issue sync is failing ([pm-brief-github-7e06b2eb1b44-265](https://github.com/unbraind/pm-brief/blob/main/.agents/pm/issues/pm-brief-github-7e06b2eb1b44-265.toon))
- Closed: Daily Release workflow is failing ([pm-brief-github-7e06b2eb1b44-259](https://github.com/unbraind/pm-brief/blob/main/.agents/pm/issues/pm-brief-github-7e06b2eb1b44-259.toon))
- Closed: Daily Release workflow is failing ([pm-brief-github-7e06b2eb1b44-187](https://github.com/unbraind/pm-brief/blob/main/.agents/pm/issues/pm-brief-github-7e06b2eb1b44-187.toon))
- Closed: Point the npm homepage at the package's website and link the author ([pm-brief-github-7e06b2eb1b44-184](https://github.com/unbraind/pm-brief/blob/main/.agents/pm/issues/pm-brief-github-7e06b2eb1b44-184.toon))
- Closed: Daily Release workflow is failing ([pm-brief-github-7e06b2eb1b44-182](https://github.com/unbraind/pm-brief/blob/main/.agents/pm/issues/pm-brief-github-7e06b2eb1b44-182.toon))

## 2026.12.11 - 2026-12-11

### Dependencies

- Bump the pm-toolchain group across 1 directory with 4 updates ([#266](https://github.com/unbraind/pm-brief/pull/266))

## 2026.12.9 - 2026-12-09

No changes.

## 2026.12.8 - 2026-12-08

### Dependencies

- Bump the codeql-action group across 1 directory with 2 updates ([#241](https://github.com/unbraind/pm-brief/pull/241))

## 2026.12.5 - 2026-12-05

### Dependencies

- Bump the pm-github-workflows group with 2 updates ([#262](https://github.com/unbraind/pm-brief/pull/262))
- Bump unbraind/pm-ops/.github/workflows/daily-release.yml ([#263](https://github.com/unbraind/pm-brief/pull/263))
- Bump the pm-toolchain group with 2 updates ([#258](https://github.com/unbraind/pm-brief/pull/258))

## 2026.12.4 - 2026-12-04

### Dependencies

- Bump @unbrained/pm-cli ([#256](https://github.com/unbraind/pm-brief/pull/256))
- Bump the pm-toolchain group with 4 updates ([#255](https://github.com/unbraind/pm-brief/pull/255))

## 2026.11.29 - 2026-11-29

### Dependencies

- Bump @types/node from 26.6.7 to 26.6.11 in the dependencies group ([#252](https://github.com/unbraind/pm-brief/pull/252))
- Bump unbraind/pm-ops/.github/workflows/daily-release.yml from 2026.11.22 to 2026.11.24 ([#247](https://github.com/unbraind/pm-brief/pull/247))

## 2026.11.28 - 2026-11-28

### Dependencies

- Bump @types/node from 26.6.6 to 26.6.7 in the dependencies group ([#245](https://github.com/unbraind/pm-brief/pull/245))

## 2026.11.26 - 2026-11-26

### Dependencies

- Bump unbraind/pm-ops/.github/workflows/daily-release.yml from 2026.11.18 to 2026.11.22 ([#242](https://github.com/unbraind/pm-brief/pull/242))

## 2026.11.24 - 2026-11-24

No changes.

## 2026.11.22 - 2026-11-22

### Dependencies

- Bump unbraind/pm-ops/.github/workflows/daily-release.yml ([#234](https://github.com/unbraind/pm-brief/pull/234))
- Bump unbraind/pm-github/.github/workflows/pm-github-sync.yml ([#233](https://github.com/unbraind/pm-brief/pull/233))
- Bump unbraind/pm-github/.github/workflows/pm-github-closeout.yml ([#235](https://github.com/unbraind/pm-brief/pull/235))

## 2026.11.18 - 2026-11-18

### Dependencies

- Bump pm-changelog ([#229](https://github.com/unbraind/pm-brief/pull/229))

## 2026.11.16 - 2026-11-16

No changes.

## 2026.11.15 - 2026-11-15

### Other

- Adopt pm-cli option contract and current pm-toolchain ([pm-brief-option-contract-1114](https://github.com/unbraind/pm-brief/blob/main/.agents/pm/chores/pm-brief-option-contract-1114.toon))

### Dependencies

- Bump unbraind/pm-github/.github/workflows/pm-github-sync.yml ([#219](https://github.com/unbraind/pm-brief/pull/219))
- Bump unbraind/pm-github/.github/workflows/pm-github-closeout.yml ([#220](https://github.com/unbraind/pm-brief/pull/220))

## 2026.11.11 - 2026-11-11

### Other

- Adapt brief host contracts to the November 4 toolchain ([pm-brief-toolchain-1104](https://github.com/unbraind/pm-brief/blob/main/.agents/pm/chores/pm-brief-toolchain-1104.toon))

### Dependencies

- Bump the pm-toolchain group with 2 updates ([#214](https://github.com/unbraind/pm-brief/pull/214))
- Bump the pm-toolchain group with 3 updates ([#212](https://github.com/unbraind/pm-brief/pull/212))
- Bump unbraind/pm-github/.github/workflows/pm-github-sync.yml ([#210](https://github.com/unbraind/pm-brief/pull/210))
- Bump unbraind/pm-github/.github/workflows/pm-github-closeout.yml ([#211](https://github.com/unbraind/pm-brief/pull/211))
- Bump the codeql-action group with 2 updates ([#209](https://github.com/unbraind/pm-brief/pull/209))

## 2026.11.4 - 2026-11-04

### Fixed

- Replace the future-date empty-window fixture that blocks the PM 2026.10.25 toolchain CI ([pm-brief-yanp](https://github.com/unbraind/pm-brief/blob/main/.agents/pm/issues/pm-brief-yanp.toon))

### Other

- Adapt native admission fixtures to the pm-toolchain SDK contract ([pm-brief-3y2c](https://github.com/unbraind/pm-brief/blob/main/.agents/pm/chores/pm-brief-3y2c.toon))

### Dependencies

- Bump the pm-toolchain group across 1 directory with 3 updates ([#192](https://github.com/unbraind/pm-brief/pull/192))
- Bump @types/node ([#202](https://github.com/unbraind/pm-brief/pull/202))

## 2026.11.1 - 2026-11-01

### Dependencies

- Bump unbraind/pm-github/.github/workflows/pm-github-sync.yml ([#199](https://github.com/unbraind/pm-brief/pull/199))
- Bump unbraind/pm-github/.github/workflows/pm-github-closeout.yml ([#198](https://github.com/unbraind/pm-brief/pull/198))

## 2026.10.31 - 2026-10-31

No changes.

## 2026.10.29 - 2026-10-29

### Added

- Track declared outcomes after an adopted Decision ([pm-brief-decision-follow-through](https://github.com/unbraind/pm-brief/blob/main/.agents/pm/features/pm-brief-decision-follow-through.toon))

## 2026.10.28 - 2026-10-28

### Added

- Compose a compact prerequisite brief for one intended native action ([pm-brief-action-prerequisites](https://github.com/unbraind/pm-brief/blob/main/.agents/pm/features/pm-brief-action-prerequisites.toon))

### Dependencies

- Bump the pm-toolchain group with 3 updates ([#190](https://github.com/unbraind/pm-brief/pull/190))
- Bump the pm-toolchain group with 3 updates ([#188](https://github.com/unbraind/pm-brief/pull/188))

## 2026.10.26 - 2026-10-26

### Added

- Renew only affected handoff obligations after source revisions change ([pm-brief-03r3](https://github.com/unbraind/pm-brief/blob/main/.agents/pm/features/pm-brief-03r3.toon))

### Other

- Point the npm homepage at the package catalog and link the author ([pm-brief-kgt1](https://github.com/unbraind/pm-brief/blob/main/.agents/pm/chores/pm-brief-kgt1.toon))

## 2026.10.25 - 2026-10-25

### Added

- Render stakeholder briefs through explicit disclosure profiles ([pm-brief-nsks](https://github.com/unbraind/pm-brief/blob/main/.agents/pm/features/pm-brief-nsks.toon))

### Fixed

- Honor SDK blockers, lifecycle roles and UTF-8 brief budgets ([pm-brief-agze](https://github.com/unbraind/pm-brief/blob/main/.agents/pm/tasks/pm-brief-agze.toon))

### Other

- Reconcile stale in-progress tracker records (2026-10-23) ([pm-brief-reconcile-1023](https://github.com/unbraind/pm-brief/blob/main/.agents/pm/chores/pm-brief-reconcile-1023.toon))

### Dependencies

- Bump the codeql-action group across 1 directory with 2 updates ([#175](https://github.com/unbraind/pm-brief/pull/175))
- Bump unbraind/pm-github/.github/workflows/pm-github-closeout.yml ([#177](https://github.com/unbraind/pm-brief/pull/177))
- Bump unbraind/pm-github/.github/workflows/pm-github-sync.yml ([#176](https://github.com/unbraind/pm-brief/pull/176))

## 2026.10.24 - 2026-10-24

### Added

- Record acknowledged handoff contracts against item revisions ([pm-brief-cjxn](https://github.com/unbraind/pm-brief/blob/main/.agents/pm/features/pm-brief-cjxn.toon))
- Compare recorded decision alternatives with cited evidence ([pm-brief-ktjl](https://github.com/unbraind/pm-brief/blob/main/.agents/pm/features/pm-brief-ktjl.toon))

### Other

- Verify evidence for tracker reconciliation review ([pm-brief-review165](https://github.com/unbraind/pm-brief/blob/main/.agents/pm/chores/pm-brief-review165.toon))

### Closed

- Closed: Daily Release workflow is failing ([pm-brief-github-7e06b2eb1b44-170](https://github.com/unbraind/pm-brief/blob/main/.agents/pm/issues/pm-brief-github-7e06b2eb1b44-170.toon))

### Dependencies

- Bump the pm-toolchain group across 1 directory with 3 updates ([#167](https://github.com/unbraind/pm-brief/pull/167))

## 2026.10.23 - 2026-10-23

### Changed

- Enable the gated GitHub issue sync ([pm-brief-gp5o](https://github.com/unbraind/pm-brief/blob/main/.agents/pm/chores/pm-brief-gp5o.toon))
- Adopt pm-github 2026.10.16: default-branch-safe gated sync and daily gated closeout PRs ([pm-brief-b7dy](https://github.com/unbraind/pm-brief/blob/main/.agents/pm/chores/pm-brief-b7dy.toon))

### Fixed

- The publish-attestation gate misses a publish routed through an unquoted shell variable ([pm-brief-tai3](https://github.com/unbraind/pm-brief/blob/main/.agents/pm/issues/pm-brief-tai3.toon))
- The release job authenticated with a stored npm token that expired, so publishing stopped while every other gate stayed green ([pm-brief-s83v](https://github.com/unbraind/pm-brief/blob/main/.agents/pm/issues/pm-brief-s83v.toon))
- A release run bumped and committed a new version every night while publishing was impossible, because the only externally-failable step runs last ([pm-brief-4ohy](https://github.com/unbraind/pm-brief/blob/main/.agents/pm/issues/pm-brief-4ohy.toon))

### Other

- Enable GitHub CodeQL code scanning ([pm-brief-1p5o](https://github.com/unbraind/pm-brief/blob/main/.agents/pm/chores/pm-brief-1p5o.toon))

## 2026.10.21 - 2026-10-21

### Dependencies

- Bump the pm-toolchain group with 2 updates ([#163](https://github.com/unbraind/pm-brief/pull/163))

## 2026.10.20 - 2026-10-20

### Dependencies

- Bump the pm-toolchain group with 3 updates ([#161](https://github.com/unbraind/pm-brief/pull/161))

## 2026.10.18 - 2026-10-18

### Dependencies

- Bump the codeql-action group with 2 updates ([#159](https://github.com/unbraind/pm-brief/pull/159))

## 2026.10.17 - 2026-10-17

### Dependencies

- Bump the pm-toolchain group with 2 updates ([#157](https://github.com/unbraind/pm-brief/pull/157))

## 2026.10.16 - 2026-10-16

### Dependencies

- Bump the pm-toolchain group with 2 updates ([#153](https://github.com/unbraind/pm-brief/pull/153))

## 2026.10.14 - 2026-10-14

### Added

- Adopt the pm SDK 2026.10.13 read_output contract on every pm-brief read command ([pm-brief-ccwo](https://github.com/unbraind/pm-brief/blob/main/.agents/pm/features/pm-brief-ccwo.toon))

### Dependencies

- Bump @types/node ([#150](https://github.com/unbraind/pm-brief/pull/150))

## 2026.10.12 - 2026-10-12

### Other

- Repair SDK installation metadata contract for automated dependency upgrades ([pm-brief-m8hh](https://github.com/unbraind/pm-brief/blob/main/.agents/pm/chores/pm-brief-m8hh.toon))

## 2026.10.11 - 2026-10-11

### Dependencies

- Bump the pm-toolchain group across 1 directory with 2 updates ([#143](https://github.com/unbraind/pm-brief/pull/143))

## 2026.10.8 - 2026-10-08

### Added

- Enforce the chosen rendered brief token ceiling ([pm-brief-k8no](https://github.com/unbraind/pm-brief/blob/main/.agents/pm/features/pm-brief-k8no.toon))

### Closed

- Closed: Enforce the requested brief budget after the final compaction step ([pm-brief-github-7e06b2eb1b44-135](https://github.com/unbraind/pm-brief/blob/main/.agents/pm/issues/pm-brief-github-7e06b2eb1b44-135.toon))

## 2026.10.5 - 2026-10-05

### Other

- Auto-merge green Dependabot updates and group the pm toolchain into one daily PR ([pm-brief-hgo4](https://github.com/unbraind/pm-brief/blob/main/.agents/pm/tasks/pm-brief-hgo4.toon))

### Dependencies

- Bump the codeql-action group across 1 directory with 2 updates ([#128](https://github.com/unbraind/pm-brief/pull/128))

## 2026.9.26 - 2026-09-26

### Other

- Certify pm CLI 2026.9.23 and adopt the guarded pm-ops merge-driver launcher ([pm-brief-ewrg](https://github.com/unbraind/pm-brief/blob/main/.agents/pm/chores/pm-brief-ewrg.toon))

## 2026.9.22 - 2026-09-22

### Fixed

- A publish that npm accepts late is reported as failed and the GitHub Release is skipped on bun mirror lag ([pm-brief-nkx1](https://github.com/unbraind/pm-brief/blob/main/.agents/pm/issues/pm-brief-nkx1.toon))

### Other

- Certify pm CLI 2026.9.21 and install merge drivers through the canonical pm-ops launcher ([pm-brief-hw3t](https://github.com/unbraind/pm-brief/blob/main/.agents/pm/tasks/pm-brief-hw3t.toon))

### Dependencies

- Bump yaml from 2.9.0 to 2.9.1 ([#123](https://github.com/unbraind/pm-brief/pull/123))
- Bump @types/node from 26.5.1 to 26.6.2 ([#122](https://github.com/unbraind/pm-brief/pull/122))

## 2026.9.18 - 2026-09-18

### Other

- Certify pm CLI 2026.9.17 ([pm-brief-ghkc](https://github.com/unbraind/pm-brief/blob/main/.agents/pm/chores/pm-brief-ghkc.toon))

## 2026.9.13 - 2026-09-13

### Other

- Certify pm CLI 2026.9.12 and the pm-ops 2026.9.11 auditor ([pm-brief-h56n](https://github.com/unbraind/pm-brief/blob/main/.agents/pm/chores/pm-brief-h56n.toon))

### Dependencies

- Bump the codeql-action group across 1 directory with 2 updates ([#116](https://github.com/unbraind/pm-brief/pull/116))
- Bump pm-changelog from 2026.9.6 to 2026.9.9 ([#114](https://github.com/unbraind/pm-brief/pull/114))
- Bump @types/node from 26.4.1 to 26.5.1 ([#115](https://github.com/unbraind/pm-brief/pull/115))

## 2026.9.11

### Other

- Certify pm CLI 2026.9.10 and pick up the canonical auditor fixes the lockfile was holding back ([pm-brief-5fv2](https://github.com/unbraind/pm-brief/blob/main/.agents/pm/chores/pm-brief-5fv2.toon))

## 2026.9.9 - 2026-09-09

No changes.

## 2026.9.8 - 2026-09-08

### Security

- Consume the canonical attestation gate instead of carrying a copy of it ([pm-brief-hxoj](https://github.com/unbraind/pm-brief/blob/main/.agents/pm/chores/pm-brief-hxoj.toon))

### Dependencies

- Bump pm-ops from 2026.8.17 to 2026.9.2 ([#103](https://github.com/unbraind/pm-brief/pull/103))
- Bump pm-changelog from 2026.8.30 to 2026.9.2 ([#104](https://github.com/unbraind/pm-brief/pull/104))

## 2026.9.6 - 2026-09-06

### Dependencies

- Bump @types/node from 26.4.0 to 26.4.1 ([#105](https://github.com/unbraind/pm-brief/pull/105))

## 2026.9.1 - 2026-09-01

### Other

- Reconcile the corrupt-receipt fixture comment with what the pinned SDK now does ([pm-brief-vc49](https://github.com/unbraind/pm-brief/blob/main/.agents/pm/chores/pm-brief-vc49.toon))

### Closed

- Closed: Daily Release workflow is failing ([pm-brief-github-7e06b2eb1b44-84](https://github.com/unbraind/pm-brief/blob/main/.agents/pm/issues/pm-brief-github-7e06b2eb1b44-84.toon))
- Closed: Adopt pm CLI 2026.8.30 and stop pinning which way the SDK handles an incomplete merge receipt ([pm-brief-00tc](https://github.com/unbraind/pm-brief/blob/main/.agents/pm/issues/pm-brief-00tc.toon))

## 2026.8.31 - 2026-08-31

### Fixed

- CodeQL action updates split into mutually blocking pull requests ([pm-brief-eba7](https://github.com/unbraind/pm-brief/blob/main/.agents/pm/issues/pm-brief-eba7.toon))

### Closed

- Closed: Pin pm-changelog 2026.8.30 before the next release ([pm-brief-m4pi](https://github.com/unbraind/pm-brief/blob/main/.agents/pm/issues/pm-brief-m4pi.toon))

### Dependencies

- Bump @types/node from 26.3.0 to 26.4.0 ([#98](https://github.com/unbraind/pm-brief/pull/98))
- Bump @types/node from 26.2.0 to 26.3.0 ([#92](https://github.com/unbraind/pm-brief/pull/92))

## 2026.8.29 - 2026-08-29

### Fixed

- Close PR 90 shell scanner review gaps ([pm-brief-d400](https://github.com/unbraind/pm-brief/blob/main/.agents/pm/issues/pm-brief-d400.toon))
- A failed provenance publish silently falls back to an unattested one ([pm-brief-k1xr](https://github.com/unbraind/pm-brief/blob/main/.agents/pm/issues/pm-brief-k1xr.toon))

## 2026.8.28 - 2026-08-28

### Fixed

- Checkout release alert script from the default branch ([pm-brief-l5lh](https://github.com/unbraind/pm-brief/blob/main/.agents/pm/issues/pm-brief-l5lh.toon))
- Canonicalize the complete-corpus reader and adopt the current pm host contract ([pm-brief-v2ts](https://github.com/unbraind/pm-brief/blob/main/.agents/pm/issues/pm-brief-v2ts.toon))

### Other

- Resolve PR \#79 review threads: hermetic release-alert evidence and audit timestamp correction ([pm-brief-zrpv](https://github.com/unbraind/pm-brief/blob/main/.agents/pm/tasks/pm-brief-zrpv.toon))
- Alert on daily release failure and require merge drivers in CI ([pm-brief-javk](https://github.com/unbraind/pm-brief/blob/main/.agents/pm/chores/pm-brief-javk.toon))

### Closed

- Closed: The identity gate deadlocks the one remediation its own failure message prescribes ([pm-brief-4yx9](https://github.com/unbraind/pm-brief/blob/main/.agents/pm/issues/pm-brief-4yx9.toon))

## 2026.8.17 - 2026-08-17

### Fixed

- The pm CLI compatibility floor was declared only in peerDependencies, which only npm enforces, and not in manifest.json pm_min_version, which is the field the CLI enforces ([pm-brief-mtjj](https://github.com/unbraind/pm-brief/blob/main/.agents/pm/issues/pm-brief-mtjj.toon))

## 2026.8.16 - 2026-08-16

### Closed

- Closed: pm-brief consumes a truncated `pm list-all` answer as if it were complete ([pm-brief-g6ko](https://github.com/unbraind/pm-brief/blob/main/.agents/pm/issues/pm-brief-g6ko.toon))

### Dependencies

- Bump pm-ops from 2026.8.8 to 2026.8.10 ([#71](https://github.com/unbraind/pm-brief/pull/71))
- Bump pm-changelog from 2026.8.7 to 2026.8.12 ([#72](https://github.com/unbraind/pm-brief/pull/72))
- Bump @types/node from 26.1.2 to 26.2.0 ([#70](https://github.com/unbraind/pm-brief/pull/70))

## 2026.8.14 - 2026-08-14

### Fixed

- Fix release publish ordering ahead of protected main push ([pm-brief-8754](https://github.com/unbraind/pm-brief/blob/main/.agents/pm/issues/pm-brief-8754.toon))
- The brief reported the side a merge requested as the side it kept, which under stable value order is the opposite of what happened ([pm-brief-bjll](https://github.com/unbraind/pm-brief/blob/main/.agents/pm/issues/pm-brief-bjll.toon))
- The pm CLI was a runtime dependency with no peer declaration, so consumers could resolve a second copy ([pm-brief-h7fg](https://github.com/unbraind/pm-brief/blob/main/.agents/pm/issues/pm-brief-h7fg.toon))

## 2026.8.10 - 2026-08-10

### Fixed

- Propagate the docstring gate entry guard fix ([pm-brief-rrmk](https://github.com/unbraind/pm-brief/blob/main/.agents/pm/issues/pm-brief-rrmk.toon))
- The release job generated the changelog in prepend mode and verified it in replace mode on the next line ([pm-brief-s33p](https://github.com/unbraind/pm-brief/blob/main/.agents/pm/issues/pm-brief-s33p.toon))
- The delta budget docstring stated the wrong fallback for a non-positive maxItems ([pm-brief-v4n0](https://github.com/unbraind/pm-brief/blob/main/.agents/pm/issues/pm-brief-v4n0.toon))

### Other

- Adopt the canonical pm-ops docstring gate ([pm-brief-jmnb](https://github.com/unbraind/pm-brief/blob/main/.agents/pm/tasks/pm-brief-jmnb.toon))

## 2026.8.8 - 2026-08-08

No changes.

## 2026.8.7 - 2026-08-07

### Fixed

- Gate durable PM project health in CI on pm CLI 2026.8.6 ([pm-brief-nkfr](https://github.com/unbraind/pm-brief/blob/main/.agents/pm/issues/pm-brief-nkfr.toon))

### Other

- Clear author-attribution health warning for \_workspace and pm-brief-ce55 history events ([pm-brief-3zb6](https://github.com/unbraind/pm-brief/blob/main/.agents/pm/chores/pm-brief-3zb6.toon))

## 2026.8.5 - 2026-08-05

### Other

- Declare renderer ownership so the host enforces scoping the package only applied at runtime ([pm-brief-oir5](https://github.com/unbraind/pm-brief/blob/main/.agents/pm/tasks/pm-brief-oir5.toon))

## 2026.8.4 - 2026-08-04

### Other

- Resolve pm-changelog to the release that derives release dates in UTC ([pm-brief-iqbi](https://github.com/unbraind/pm-brief/blob/main/.agents/pm/chores/pm-brief-iqbi.toon))

## 2026.8.3 - 2026-08-03

### Dependencies

- Bump pm-changelog from 2026.7.25 to 2026.7.29 ([#52](https://github.com/unbraind/pm-brief/pull/52))
- Bump @types/node from 26.1.1 to 26.1.2 ([#53](https://github.com/unbraind/pm-brief/pull/53))

## 2026.7.29 - 2026-07-29

### Added

- Enforce a real coverage gate by running tests against TypeScript sources ([pm-brief-xiv0](https://github.com/unbraind/pm-brief/blob/main/.agents/pm/features/pm-brief-xiv0.toon))

### Other

- Adopt pm-cli 2026.7.29 ([pm-brief-3luv](https://github.com/unbraind/pm-brief/blob/main/.agents/pm/chores/pm-brief-3luv.toon))

## 2026.7.28 - 2026-07-28

### Added

- Surface pending field-aware merge-decision receipts in pm brief ([pm-brief-nd0k](https://github.com/unbraind/pm-brief/blob/main/.agents/pm/features/pm-brief-nd0k.toon))

### Fixed

- Merge-receipt read failures hard-fail every brief command ([pm-brief-a007](https://github.com/unbraind/pm-brief/blob/main/.agents/pm/issues/pm-brief-a007.toon))

### Other

- Adopt pm-cli 2026.7.28 ([pm-brief-owcy](https://github.com/unbraind/pm-brief/blob/main/.agents/pm/chores/pm-brief-owcy.toon))

### Closed

- Closed: Merge-receipt display cap silently drops item warning markers past the tenth receipt ([pm-brief-8up0](https://github.com/unbraind/pm-brief/blob/main/.agents/pm/issues/pm-brief-8up0.toon))

## 2026.7.27 - 2026-07-27

### Added

- Surface governance findings in agent briefs via sdk/governance ([pm-brief-q325](https://github.com/unbraind/pm-brief/blob/main/.agents/pm/features/pm-brief-q325.toon))

### Fixed

- brief since redeclared host-owned --author global, failing registration on pm-cli 2026.7.27 ([pm-brief-xm71](https://github.com/unbraind/pm-brief/blob/main/.agents/pm/issues/pm-brief-xm71.toon))

### Other

- Adopt pm-cli 2026.7.26 typed authoring SDK: drop the any-cast defineExtension shim and move tests onto the real activation harness ([pm-brief-iapt](https://github.com/unbraind/pm-brief/blob/main/.agents/pm/tasks/pm-brief-iapt.toon))

## 2026.7.26 - 2026-07-26

### Added

- Add pm brief duplicates post-merge near-duplicate sweep ([pm-brief-58en](https://github.com/unbraind/pm-brief/blob/main/.agents/pm/features/pm-brief-58en.toon))

### Other

- Enable governance duplicate-detection advisory mode and restore parent_reference=warn ([pm-brief-k39x](https://github.com/unbraind/pm-brief/blob/main/.agents/pm/chores/pm-brief-k39x.toon))

### Closed

- Closed: Documented install command fails: pm install github.com/unbraind/pm-brief cannot resolve an entry file ([pm-brief-xd8z](https://github.com/unbraind/pm-brief/blob/main/.agents/pm/issues/pm-brief-xd8z.toon))

### Dependencies

- Bump pm-changelog from 2026.7.24 to 2026.7.25 ([#40](https://github.com/unbraind/pm-brief/pull/40))

## 2026.7.25 - 2026-07-25

### Added

- pm brief diverge: pre-merge multi-agent item collision preview ([pm-brief-vj2y](https://github.com/unbraind/pm-brief/blob/main/.agents/pm/features/pm-brief-vj2y.toon))

### Other

- Adopt --respect-item-release so release attribution matches the rest of the fleet ([pm-brief-ce55](https://github.com/unbraind/pm-brief/blob/main/.agents/pm/chores/pm-brief-ce55.toon))

### Closed

- Closed: CHANGELOG mislabels shipped 2026.7.23 work as Unreleased, leaving changelog:check red ([pm-brief-edam](https://github.com/unbraind/pm-brief/blob/main/.agents/pm/issues/pm-brief-edam.toon))

## 2026.7.23 - 2026-07-23

### Added

- Add pm brief since delta command for agent re-orientation after parallel/merge work ([pm-brief-da2c](https://github.com/unbraind/pm-brief/blob/main/.agents/pm/features/pm-brief-da2c.toon))

### Other

- Adopt pm field-aware merge driver for multi-agent branch-merge safety ([pm-brief-m2gp](https://github.com/unbraind/pm-brief/blob/main/.agents/pm/chores/pm-brief-m2gp.toon))

### Closed

- Closed: Recommend pm merge reconcile (2026.7.22) over raw history-repair in Multi-agent merge safety docs ([pm-brief-lizi](https://github.com/unbraind/pm-brief/blob/main/.agents/pm/issues/pm-brief-lizi.toon))

## 2026.7.22 - 2026-07-22

No changes.

## 2026.7.20 - 2026-07-20

### Dependencies

- Bump actions/setup-node from 6 to 7 ([#28](https://github.com/unbraind/pm-brief/pull/28))
- Bump pm-changelog from 2026.7.11 to 2026.7.18 ([#29](https://github.com/unbraind/pm-brief/pull/29))
- Bump @unbrained/pm-cli from 2026.7.11 to 2026.7.18 ([#30](https://github.com/unbraind/pm-brief/pull/30))

## 2026.7.14-1 - 2026-07-14

### Other

- brief next: delegate ranking to SDK next() so it agrees with pm next ([pm-brief-wxzm](https://github.com/unbraind/pm-brief/blob/main/.agents/pm/tasks/pm-brief-wxzm.toon))

## 2026.7.14 - 2026-07-14

### Closed

- Closed: brief: blocked_by edges doubled in blockers/risks (dependencies + blocked_by both parsed) ([pm-brief-o4s9](https://github.com/unbraind/pm-brief/blob/main/.agents/pm/issues/pm-brief-o4s9.toon))

## 2026.7.12 - 2026-07-12

No changes.

## 2026.7.11-2 - 2026-07-11

### Other

- Ecosystem release readiness pass 2026-07-06 ([pm-brief-blz3](https://github.com/unbraind/pm-brief/blob/main/.agents/pm/tasks/pm-brief-blz3.toon))

## 2026.7.11-1 - 2026-07-11

### Added

- brief momentum: velocity + cycle-time context from closed_at ([pm-brief-gza2](https://github.com/unbraind/pm-brief/blob/main/.agents/pm/features/pm-brief-gza2.toon))

## 2026.7.11 - 2026-07-11

### Dependencies

- Bump actions/checkout from 6 to 7

## 2026.7.10-1 - 2026-07-10

### Added

- Add stale context section to Slack brief and refresh toolchain deps ([pm-brief-tuj7](https://github.com/unbraind/pm-brief/blob/main/.agents/pm/tasks/pm-brief-tuj7.toon))
- Full pm ecosystem production pass for pm-brief ([pm-brief-n4lw](https://github.com/unbraind/pm-brief/blob/main/.agents/pm/features/pm-brief-n4lw.toon))

### Other

- Adversarial review pass 2026-07-10 ([pm-brief-kk7m](https://github.com/unbraind/pm-brief/blob/main/.agents/pm/chores/pm-brief-kk7m.toon))
- Full-cycle hardening wave: pm-brief ([pm-brief-0dru](https://github.com/unbraind/pm-brief/blob/main/.agents/pm/tasks/pm-brief-0dru.toon))
- Harden release bun-verify so registry-mirror lag cannot block the GitHub release ([pm-brief-93z7](https://github.com/unbraind/pm-brief/blob/main/.agents/pm/chores/pm-brief-93z7.toon))

## 2026.7.10 - 2026-07-10

No changes.

## 2026.7.7 - 2026-07-07

No changes.

## 2026.7.6 - 2026-07-06

### Fixed

- Fix release CI ordering (publish-before-tag) ([pm-brief-5a57](https://github.com/unbraind/pm-brief/blob/main/.agents/pm/tasks/pm-brief-5a57.toon))

### Other

- Align Node engine with pm CLI runtime ([pm-brief-7z60](https://github.com/unbraind/pm-brief/blob/main/.agents/pm/tasks/pm-brief-7z60.toon))
- Align pm-brief changelog check with full changelog output ([pm-brief-v32p](https://github.com/unbraind/pm-brief/blob/main/.agents/pm/tasks/pm-brief-v32p.toon))
- Refresh pm-brief to latest pm CLI and changelog toolchain ([pm-brief-93zx](https://github.com/unbraind/pm-brief/blob/main/.agents/pm/tasks/pm-brief-93zx.toon))

## 2026.6.14 - 2026-06-14

### Other

- Regenerate CHANGELOG to drop the duplicate Unreleased section from pm-changelog issue 47 ([pm-brief-wo7u](https://github.com/unbraind/pm-brief/blob/main/.agents/pm/chores/pm-brief-wo7u.toon))

## 2026.6.13 - 2026-06-13

### Added

- Add evidence-weighted next-action ranking ([pm-brief-6xr0](https://github.com/unbraind/pm-brief/blob/main/.agents/pm/features/pm-brief-6xr0.toon))
- Add agent handoff prompt command to pm-brief ([pm-brief-am6l](https://github.com/unbraind/pm-brief/blob/main/.agents/pm/features/pm-brief-am6l.toon))
- Add max-tokens alias and dependency-aware ordering ([pm-brief-nu7u](https://github.com/unbraind/pm-brief/blob/main/.agents/pm/features/pm-brief-nu7u.toon))

### Fixed

- Fix release workflow staging when dist is gitignored ([pm-brief-bald](https://github.com/unbraind/pm-brief/blob/main/.agents/pm/tasks/pm-brief-bald.toon))

### Other

- Daily Release publish step runs prepublishOnly post-tag: align npm publish with --ignore-scripts ([pm-brief-k5em](https://github.com/unbraind/pm-brief/blob/main/.agents/pm/tasks/pm-brief-k5em.toon))

## 2026.6.10 - 2026-06-10

No changes.

## 2026.6.9 - 2026-06-09

No changes.

## 2026.6.8 - 2026-06-08

No changes.

## 2026.6.7-2 - 2026-06-07

No changes.

## 2026.6.7-1 - 2026-06-06

No changes.

## 2026.6.7 - 2026-06-06

### Added

- Build pm-brief MVP ([pm-brief-ogmd](https://github.com/unbraind/pm-brief/blob/main/.agents/pm/features/pm-brief-ogmd.toon))

### Other

- Verify pm-brief release readiness ([pm-brief-sub4](https://github.com/unbraind/pm-brief/blob/main/.agents/pm/tasks/pm-brief-sub4.toon))
