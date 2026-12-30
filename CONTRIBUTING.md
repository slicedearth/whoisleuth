# Contributing

Start with [local setup](docs/getting-started.md). Use the committed lockfile
and development runtime in `.nvmrc`. Keep changes focused. Add an independent
regression test for a behavioural defect; inspect cosmetic changes in the
rendered interface rather than freezing individual CSS values in tests.
Participation follows the [Code of Conduct](CODE_OF_CONDUCT.md).

Common changes: [interface behaviour](#change-interface-behaviour),
[portable Case fields](#change-a-portable-case-field),
[saved collections](#add-a-saved-collection),
[CLI options and commands](#change-cli-options-and-commands),
[verification](#select-local-verification) and [workflows](#change-workflows).

Format edited source with `npm run format -- <path> ...`; quote paths containing
parentheses. The shared configuration also works in editors. Keep formatting
focused on the files being changed, and put larger readability-only changes in
their own commit. It is an editing aid, not a blocking CI style gate. Generated
references, retained data and compatibility fixtures use their existing owners.

## Find the owner

- **Interface behaviour:** start at [routes](frontend/src/routes/), follow component
  imports, and keep temporary form state with the form. Domain rules belong in
  `packages/`; browser storage and DOM operations belong in frontend adapters.
- **Case decisions:** [case-record-decisions.mts](packages/cases/case-record-decisions.mts) owns identities
  and labels. Transition policy is separate from presentation. Response forms
  use the existing workspace save coordinator, not independent writes.
- **Response history:** [case-response-actions.mts](packages/cases/case-response-actions.mts) owns action transitions;
  [case-response-outcomes.mts](packages/cases/case-response-outcomes.mts) owns observed effects and closure. Packet input
  validation is in [case-response-review-inputs.mts](packages/cases/case-response-review-inputs.mts), separate from construction.
  [case-response-progress.ts](frontend/src/lib/analysis/case-response-progress.ts) projects workspace stages; recheck
  admissibility uses structured reasons in [case-recheck-model.mts](packages/cases/case-recheck-model.mts), independently of display wording.
- **Lookup downloads:** [lookup-exports.ts](frontend/src/lib/analysis/lookup-exports.ts) prepares
  projections and files; the route owns visible status, not export formatting.
- **Lookup state:** [lookup-session.ts](frontend/src/lib/controllers/lookup-session.ts) owns request state, URL
  reconciliation and session snapshots; [lookup-view-state.ts](frontend/src/lib/controllers/lookup-view-state.ts) restores observations.
  [lookup-case-workspace.ts](frontend/src/lib/controllers/lookup-case-workspace.ts) and [lookup-watchlist-workspace.ts](frontend/src/lib/controllers/lookup-watchlist-workspace.ts) own their drafts,
  saves and stale-result guards. [lookup-section-navigation.ts](frontend/src/lib/controllers/lookup-section-navigation.ts) handles section
  buttons, evidence links and hash restoration through the shared anchor controller.
  Request and storage adapters retain their collection and transaction boundaries.
  [lookup-page-lifecycle.ts](frontend/src/lib/controllers/lookup-page-lifecycle.ts) owns restoration, context refresh and disposal;
  [lookup-case-form.ts](frontend/src/lib/controllers/lookup-case-form.ts) owns temporary response-form defaults and reset policy.
  Section presenters ([Registry](frontend/src/lib/components/LookupRegistrySection.svelte), [Relationships](frontend/src/lib/components/LookupRelationshipsSection.svelte),
  [Source quality](frontend/src/lib/components/LookupSourceQualitySection.svelte) and [Web evidence](frontend/src/lib/components/LookupWebEvidenceSection.svelte)) own their display
  projections and child wiring. [LookupEvidenceSection](frontend/src/lib/components/LookupEvidenceSection.svelte) owns the shared heading
  and spacing; section controls delegate to the existing navigation owner.
- **Bulk state:** [bulk-scan-controller.ts](frontend/src/lib/controllers/bulk-scan-controller.ts) owns a scan from start through pause,
  cancellation and disposal. [bulk-view-state.ts](frontend/src/lib/controllers/bulk-view-state.ts) creates, resets and projects
  filters. [bulk-session-workspace.ts](frontend/src/lib/controllers/bulk-session-workspace.ts) owns saved-session drafts, retention
  approval and write/reload outcomes; [bulk-collection-workflow.ts](frontend/src/lib/controllers/bulk-collection-workflow.ts) connects it
  to collection, while the route supplies visible effects.
- **Bulk actions:** [bulk-case-actions.ts](frontend/src/lib/controllers/bulk-case-actions.ts) coordinates Case writes and refreshes;
  [bulk-monitor-actions.ts](frontend/src/lib/controllers/bulk-monitor-actions.ts) admits every Monitor save through the same checks.
  [bulk-export.ts](frontend/src/lib/analysis/bulk-export.ts) owns CSV columns; the route only downloads the result.
- **Brand Profile editing:** [brand-profile-editor.ts](frontend/src/lib/controllers/brand-profile-editor.ts) owns form values,
  reset/load, submission and capture cancellation. The route's existing mutation
  coordinator still owns writes, conflicts and recovery reads.
- **CLI options:** family `cli/*-command-definitions.mts` files own command
  bindings; [command-definition.mts](cli/command-definition.mts) owns shared options. Help and completion
  derive from them; command handlers own execution.
- **CLI recipes:** [investigation-recipes.mts](cli/investigation-recipes.mts) owns recipe definitions. Names,
  argument choices and catalogue entries derive; plan construction validates
  each step against the command's independent network contract.
- **Portable fields:** [case-record-projection.mts](packages/cases/case-record-projection.mts) requires
  explicit audience treatment. Preserve independent privacy assertions and
  immutable published-version fixtures; do not derive their expected answers
  from the implementation being tested.

Lifecycle definitions use one internal metadata format. Its factory supplies
the metadata version and empty optional policies; variants still need explicit
discriminators and fixture bindings. Public document versions are separate.

Follow imports and nearby tests rather than adding another registration table.
Cross-runtime analysis belongs in `packages/analysis/`; domain directories
inherit dependency boundaries without a filename allowlist. Existing public
facades stay compatible, but new internal imports use the implementation owner.
Put new server-only implementations in `lib/server/`; browser imports are rejected
for the whole directory, including modules without Node imports. Existing runtime
entry points remain protected and need not move merely to adopt this convention.
An ordinary helper in an existing area needs no package-inventory baseline or
ownership exception. New unit tests follow `test/<name>.test.mts` and are
discovered automatically. Source counts are reported; resource bounds still
protect bytes, processing and untrusted imports.
New tests need no timing-profile entry. Current discovery decides what runs;
retained measurements only help balance shards. New browser tests use a labelled
scheduling estimate until accepted measurements are available.

## Check the change

Choose checks for the behaviour changed, not the number of files touched.

| Change | Local verification |
| --- | --- |
| Spacing, colours, typography or equivalent wording | `npm run check`, `git diff --check`, and rendered review of affected pages at desktop/mobile widths and both themes. No new regression test or full local suite is required. |
| A pure domain rule or helper | Run its independent unit tests and compiler checks. Preserve relevant property, hostile-input and compatibility tests. |
| Navigation, forms, loading, persistence or meaningful evidence copy | Use the focused plan below and exercise the changed workflow. Keep accessibility and privacy expectations independent. |
| Shared protocols, schemas, authentication, packaging or verification infrastructure | Use the relevant integration and contract checks. Run the full local boundary when the change needs CI reproduction or explicit full assurance. |

Visual review includes alignment, hierarchy, density, legibility, hover/focus and
clipping. Screenshots help review a substantial redesign; they are not an
automatic request for screenshot baselines or pixel assertions. Changes to
disclosed scope, uncertainty, privacy or accessibility are behavioural, not
equivalent wording.

### Select local verification

Start with focused verification for behavioural changes. While editing:

```bash
npm run verification:focused -- --iteration --review
```

Iteration runs selected unit/type checks and browser discovery without building
or running browsers, package checks or native integration tests. If it selects
the five-project type check, it uses the local incremental cache. At the batch
boundary, preview and run the selection without `--iteration`. The runner
builds once when needed. Its closing report lists the checks that passed,
failed, were interrupted, were not reached or were deferred. A selected test file
that runs no test, or leaves one out, fails the run. Report local-only results
as focused verification, not merge or release readiness.

Before you write code that changes what someone can conclude or save, agree on
what counts as working. A sentence for each point is enough:

- the decision that a user makes with the result, such as whether a refused
  write left saved data untouched;
- the code that produces the evidence, and each page, command, export and saved
  record that reads it;
- any reader that should differ, with the reason;
- the result of a failed source, an interruption or an out-of-date copy; and
- an ordinary case that must still succeed, so a blanket refusal cannot pass.

Then put the same fixture through the real readers. If the result depends on
earlier steps, test the sequence, such as a save, a later change and a reload.
Read back the saved data and check the exit status or visible state, not just the
error message. Break the behaviour once to confirm that the test fails. Record the
exact snapshot, commands and platform, separating failures, skips and checks not
run. Extend the existing checks where they fit:

- **Lookup evidence:** add a scenario to
  [evidence-scenarios.mts](test/support/evidence-scenarios.mts), which explains the
  steps. [One test](test/evidence-consumer-regressions.test.mts) puts it through
  each applicable reader.
- **Sequences of steps:** follow `test/monitor-check-sequences.test.mts` for Monitor
  checks or `test/case-contact-sequences.test.mts` for Case contacts and decisions.
  Other generated histories are in
  [verification-state-machines.test.mts](test/verification-state-machines.test.mts).
  Then run `npm run test:properties`.
- **A mistake that must not return:** add it to the
  [mutation manifest](tools/critical-mutation-manifest.mts), then run
  `npm run test:mutation`.
- **Values that are easy to misread:** a [unit test](test/raw-evidence-reads.test.mts)
  refuses a new direct read of a check time, registration source, abuse contact or
  saved DNS record. Use the reader that its message names. If a direct read is right,
  record the function and the reason in [its rules](tools/raw-evidence-reads.mts).
  The test follows declared types, so review casts, computed names and whole
  records that are copied or passed on.
- **Appearance and Monitor speed:**
  [compare the rendered interface](docs/getting-started.md#compare-the-rendered-interface-locally)
  or [measure the Monitor page](docs/getting-started.md#measure-the-monitor-page).
  Focused and hosted checks run neither, so report them separately.

For repeated compiler-only checks, use `npm run typecheck -- --incremental`.
It checks the same projects and regenerates Svelte's types before checking.
The first run prepares a separate disposable compiler cache for each project
under `node_modules/.cache/whoisleuth-typecheck`. The ordinary
`npm run typecheck` command and hosted checks do not use that cache.

The test project needs more memory than Node allows by default on a computer
with 8 GB. Both type-check commands give that one compiler process a 3 GiB heap
when the default is smaller. If you set a heap size yourself in `NODE_OPTIONS`,
that size is used instead.

For a fast all-domain feedback pass, use `npm run test:unit`. Repository-wide
integration checks use the `.integration.test.mts` suffix and run through
`npm run test:integration`. `npm test` still discovers both; required CI runs
product coverage and integration checks separately, without instrumenting the
repository analyser itself. New test files need no inventory registration.
The unit and coverage lanes need no optional shells. Native completion and
workflow-shell checks run in integration and require Bash, zsh, Fish and
PowerShell; the complete local CI entry point checks those prerequisites before
expensive work. Integration also needs the pinned isolated Redis engine. The
shared CI unit group runs `npm run verification:redis:check` before coverage;
it checks a reachable local Docker socket or the exact binaries in
`WHOISLEUTH_VERIFICATION_REDIS_BIN_DIR` without starting a server or pulling an
image. The Redis suite still starts and cleans up its own private fixture.

On a fresh checkout, run `npm run sync --workspace=frontend` after
installing dependencies to generate the frontend compiler configuration.
Run `node test/performance-samples.mts` on an idle machine to time a
populated inbox, queue grouping, a workspace merge preview and QR review
offline. Each sample checks its result against a warm-up outside the timed
interval. Compare the output digests before comparing median and p95 times
with the same runtime, hardware and workload. Peak resident memory covers
the whole process, not an individual operation. These are diagnostics, not
portable timing thresholds.

Then run `node tools/region-trial/measure.mts` with the three browser
engines installed. It compares the image-region worker's two paths,
checking the worker policy and matching results, including preview
pixels, before reporting timings.
Synthetic images test parity, not the accuracy of a visual lead.

Only the disposable region-search worker compiles the bundled module. Its
numeric kernel reconstructs inflated RGB8 and RGBA8 rows and scores sampled pixels;
file admission and result decisions stay in the shared readers. To reproduce
the checked-in bytes, run `node tools/region-trial/compile.mts` with Rust
1.100.1 and the `wasm32-unknown-unknown` target. Use `--write` only after
reviewing the source, then check the source inventory and rerun parity tests.
Normal builds need neither a compiler nor a module download.

Run `npm run test:properties` for bounded generated protocol, saved-data and
workspace tests. Use `npm run test:properties:stress` for the expanded sample;
the hosted test-health run uses its run number as the seed. For a failed
property, copy the replay command from the job summary into a POSIX shell at
the same checkout revision. It targets one test and starts at the shrunk
counterexample without reshrinking it. If no replay command is available,
inspect the ordinary test output for details. Use unique property
test names within each test file so replay selects only the intended test.
The curated `npm run test:mutation` gate checks that critical assertions fail
when tested against specific incorrect behaviours.

Small leaf components can have a `<kebab-name>.component.spec.ts` browser
contract exercised through a real page. Focused selection uses it only when the
component imports no local modules and has no cross-cutting owner. Shared state,
storage, navigation and unresolved imports retain workflow coverage. Full
pre-merge browser coverage is unchanged.

Passing screenshots are an optional review gallery: set
`WHOISLEUTH_E2E_VISUAL_EVIDENCE=1` when collecting images for inspection. Ordinary
runs retain all viewport, accessibility and behaviour assertions; failures still
retain automatic screenshots and traces. Local functional shards run one at
a time by default. On a larger host, set `WHOISLEUTH_E2E_LOCAL_JOBS=4` to run
four concurrently, or use up to the full eight. Each shard needs its own
server, browser and memory. Performance measurements stay isolated, and a
failure stops new shards from starting.
Loading reports record transfer, timing and long tasks without historical
bundle-size ceilings. Prepared interactions still require zero new assets;
readiness, layout stability, module isolation and request boundaries remain
blocking. Review measurements for material regressions rather than updating
a size baseline whenever an implementation changes.

Use `npm run verification:focused -- --review` to inspect and run the same plan
in a local interactive terminal. Source or dependency inventory changes before
confirmation require a fresh plan. Use `--list` for a preview without execution.
Browser reasons distinguish edited specs and named component contracts from
resolved test imports, route references, broader route or owner coverage and
conservative fallbacks. Each spec is listed under its strongest recorded link;
visiting a route is not proof that a test exercises a particular component.
For a batch spanning local commits, add `--since=<base-commit>` to include
committed, staged, unstaged and new files. When a generated privacy catalogue
change is proven to affect only CLI wording, its privacy, schema and browser
checks still run, but the catalogue and its matching fixture metadata do not
trigger the full unit fallback. The inputs that generated them keep their own
checks. Structural changes, missing baselines and unverified generation keep
the conservative plan. To select explicit paths during editing:

```bash
npm run verification:focused -- --iteration --list cli/doctor.mts
npm run verification:focused -- --iteration 'frontend/src/lib/components/CopyButton.svelte'
```

The first `--` passes arguments through npm. An optional second `--` separates
verification options from paths. `--list` previews without executing checks;
remove `--iteration` for integration acceptance. Read the plan: runtime imports,
literal module-relative worker URLs and routes referenced by browser tests find
consumers, while domain rules preserve workflow checks. Tests and their helpers
that launch the source CLI import the shared executable path so the planner can
follow those subprocesses as well. Ordinary frontend components and models inherit
the checks of their consuming routes; known families retain their workflow suites.
Shared-code edits keep all compiler projects checked,
so erased type imports need not select unrelated runtime tests.
The changed-path plan reports removed browser specs explicitly. The old file
cannot run, but timing and journey checks remain selected.
If the graph finds no unit consumer for a runtime module, the planner can fall
back to the full unit inventory. An unresolved local import or worker URL keeps
its reachable test consumers selected for every source change and is named in
the plan;
missing graph roots remain conservative. Unexplained interface
changes select all functional browser tests. A full run remains available for infrastructure
changes and reproducing CI; see [verification](docs/getting-started.md#verification).

Verification responsibilities are separate: `tools/verification-policy.mts`
contains the curated workflow obligations; `runtime-test-consumers.mts` indexes
runtime dependents; `verification-ownership.mts` combines them into the explained
plan. For an unexpected selection, `npm run verification:plan -- <path>` shows
the tests attached to that path. An ordinary module or test still requires no
registration.

### Change interface behaviour

UI tests should assert the behaviour they protect. Locate navigation by its
destination and accessible role; avoid layout classes or whole explanatory
sentences when their wording is not the contract. Keep independent assertions
for meaningful names, privacy disclosures and evidence limitations. Run the
affected tests before broad verification.

Scope repeated controls to their named region or group rather than their position.
Prove filter membership and disclosure state directly; catalogue totals and
incidental dimensions should not need updating after unrelated content changes.

Lookup and Bulk collection start in `controllers/*-collection-workflow.ts`:
admission, submitted context and completion live there. Routes supply view effects;
request controllers own cancellation and workspace controllers own saved mutations.
Lookup section eligibility and deferred imports live together in
`components/lookup-section-surfaces.ts` and `lookup-web-surfaces.ts`, shared by
rendering and intent loading.

Selected browser specifications are loaded before expensive checks. This catches
test-discovery and import errors without starting a server or browser; it is not
a substitute for the subsequent verified-build execution.

Frontend build identity discovers local build helpers through configuration
imports. Adding or extracting a helper needs no inventory entry. Unrelated test
tools are not frontend inputs; source bytes, served bytes and the build revision
must still match before reusing an artefact.

For ordinary Case setup, `test/support/current-case.mts` supplies a deterministic,
detached current record and collection envelope. Invalid overrides fail at setup
instead of being silently normalised. Keep the expected behaviour in the test
independent. Historical-format and hostile-input tests must retain their own
explicit inputs, not regenerate them through a current fixture builder.

### Change a portable Case field

For a portable Case field, start with `case-record-contracts.mts`, then declare
its audience treatment in `case-record-projection.mts`. Creation, updates and
current recovery are in `case-record-operations.mts`; historical input adaptation
is in `case-record-version-input.mts`. In `case-migration-model.mts`,
`extractImportPatch` validates imports, `caseFromPatch` creates imported records,
and `applyImportPatch` merges them without treating absent fields as defaults or
older records as newer. Check all three when adding a field; successful current
normalisation alone does not establish an import round trip. Change the format owner in
`packages/contracts/case-portability.mts` only when the durable contract changes.
Run the Case ownership and portability lifecycle tests; retain published
fixtures unchanged and add an independent current fixture when required.

### Add a saved collection

Declare its format and limits in the [collection manifest](packages/contracts/browser-local-collection-manifest.mts),
then implement its adapter in
[browser-local-data-definitions.ts](frontend/src/lib/browser-local-data-definitions.ts).
A collection that the local application also saves takes its reader from
[local-data-documents.mts](packages/workspace/local-data-documents.mts), so that opening
a workspace and `--check-contents` accept the same records.
Document and decoded-record types derive from the adapter; ordering derives from the manifest.
Archive membership is a separate privacy decision: unfinished drafts and other
local recovery state must not become portable merely because they are saved.

Decide how existing plaintext, encrypted and filesystem workspaces admit the new
collection. Encrypted workspaces fail closed when a manifest is missing; do not
silently create an empty collection or assume the saved-views repair applies to
other data. Follow approval in the [Console layout](frontend/src/routes/%28console%29/+layout.svelte),
initialisation options in the [service](frontend/src/lib/browser-local-data-service.ts),
and migration policy in the [provider](frontend/src/lib/browser-local-data.ts).
The [named-workspace provider](frontend/src/lib/browser-workspace-provider.ts)
requires existing encrypted manifests; the [IndexedDB](frontend/src/lib/browser-indexeddb-storage.ts)
and [filesystem](lib/local-application-store.mts) backends own atomic revision,
retained-record and retained-file checks. Implement an explicit migration or recovery path and test an existing
workspace fixture, missing manifests with retained records/files, and concurrent
creation. Follow the [storage recovery boundary](docs/browser-local-data.md#encrypted-working-workspaces)
and the [provider](test/browser-local-data-provider.test.mts),
[encrypted migration](e2e/encrypted-workspaces.spec.ts) and
[filesystem transaction](test/local-application-store.test.mts) tests. Keep historical
fixtures independent. Version archive changes through their portable contract
owner; browser persistence alone does not add export fields.

### Change CLI options and commands

CLI commands are grouped by responsibility: collection, network, evidence,
review, assurance, workflow, history and support. Each family's
`cli/*-command-definitions.mts` owns its reference and grammar bindings;
`cli/*-arguments.mts` owns its parsed contract and semantic validation.
The combined argument union is inferred from those parsers. Shared option
definitions live in `command-definition.mts`; help, completion and browser
reference pages derive from them. Keep effects in the corresponding runner,
not in the data-only definition. Independent network and privacy expectations
remain in the contract tests.
Each parser's argument type uses its result's `action` to check direct option
reads against that command's declarations. Shared helpers accept the option union.
The catalogue's coarse offline/network label derives from the declared execution
effect; write the collection scope once and preserve independent no-request tests.
Each runner declares its own dependency type beside its handlers; the dispatcher
composes those types. Add a new injectable effect at its consumer, not to a
parallel central list. Only workflow handlers receive recursive command execution.
Output flags use the shared presentation definition and the family's declared
options; no separate flag-to-format map belongs in a parser. If the same flag has
a genuinely different meaning for one command, declare its `optionOverrides`
beside that command, using the shared option constructors; grammar, defaults and
help consume the same choice. Do not add command-name branches to shared options.
A command added to
an existing family needs [execution semantics](packages/contracts/cli-command-semantics.mts), definition, parser and handler, plus
independent behaviour/network tests—not a new dispatcher branch, argument-union
entry, help list or ownership registration. Add a new family only for a genuinely
different execution responsibility.

For example, follow [collection definitions](cli/collection-command-definitions.mts)
→ [collection arguments](cli/collection-arguments.mts)
→ [Lookup runner](cli/lookup-command-runner.mts), with independent
[registry](test/cli-command-registry.test.mts) and [process](test/cli-process.test.mts) tests.

Before submitting a feature branch, run proportionate local checks and state
any omissions. Merge requires complete fresh hosted checks against the current
merge candidate. Do not routinely repeat the full matrix locally. Reserve it
for reproducing CI failures, validating shared verification infrastructure
when parity matters, or explicitly requested full local assurance. Release
verification is a separate boundary.
For a Linux-specific change, `npm run verification:linux -- --focused <path> ...`
runs the existing selection in a clean container; add `--list` to preview it.
The complete local Linux run is opt-in with `--full`, not a routine push requirement.

### Change workflows

`tools/ci-verification.mts` owns the shared verification groups. Add or change a
required check there; `.github/workflows/ci.yml` invokes those groups rather than
copying their command lists. `test/ci-workflow.test.mts` checks group coverage,
failure propagation and build handoff. Job setup and artefact transfer remain
explicit workflow responsibilities.

The Windows job runs the native filesystem, subprocess, mutation and installed
package checks on the pinned runtime. It consumes the verified frontend build.
To reproduce the group locally, run `npm run build` followed by
`npm run verification:ci -- --group=native` on Windows. Running it elsewhere
exercises the host platform, not Windows file locks or process handling.
The native tests use the system Windows PowerShell to check NTFS permissions,
the .NET Framework C# compiler for disposable executable fixtures and Git's
`sh` for the shell wrapper test. Completion scripts are executed separately
in the integration suite with Bash, Zsh, Fish and PowerShell 7.
For linked-file tests, first confirm the non-elevated runtime can create a
file symlink in its per-user temporary directory. A refused probe is a missing
test prerequisite, not evidence that the reader rejects links. On Windows,
retained browser diagnostics inherit the temporary directory's access policy.
The installed CLI, standalone and capture checks also run the generated batch
launchers in Command Prompt, Windows PowerShell and PowerShell 7. On Windows,
run `./test/windows-terminal.ps1` in PowerShell 7 from the project root to
check a saved Lookup in an isolated pseudo console. It exercises resize, quit
and interruption, then runs a command in the original shell. To repeat the save
cases, use `-Shell powershell -SaveScenarios` or `-Shell pwsh -SaveScenarios`.
The runtime job retains its checked private CLI archive for one day. Windows
checks its SHA-256 before installation and also tests its own native package,
whose executable mode can differ. Both jobs must confirm the same shared archive digest.
Consumers select the producer’s upload ID even on partial reruns. If a build
or CLI archive has expired, rerun its producer and dependent jobs.

Test Health and Browser Stress run on pull requests, weekly and on demand.
A new revision cancels the earlier run for that PR. Test Health compares
three complete timing samples from separate runners, not parts of the
inventory. Download `test-duration-profile` for the median and all samples.
Each producer also keeps its own report if another job fails.

Browser Stress distributes whole files over four runners. Test Health uses
two for Firefox and three for WebKit. Each runner uses one worker and no
retries. To repeat a shard after building, run
`node tools/scheduled-browser-shard.mts stress 1` (or `firefox` or `webkit`).
Install the browsers as described in the [setup guide](docs/getting-started.md).

Test Health also runs the browser guards, filesystem recovery and forced
colours at three display scales in installed Edge. On Windows with Edge
installed, run `npm run test:e2e:edge` to reproduce it with one worker and
no retries.

For shard balancing, review the `browser-timing-health` artefact from a complete
passing run. Compare observed weights, not just the plan's projected balance.
Review the generated timing candidate before adopting it for a matching inventory.
Historical weights are scheduling estimates only; leave unmeasured files on
the planner's fallback until there is a compatible measurement.

For these additional suites, `fixtures/browser-shard-weights.json` records
the source run and mean milliseconds per execution for each file. Use a
complete passing run for that suite and engine, excluding sign-in setup.
New files use the median estimate. The runner counts today's tests, keeps
all ten stress repetitions together and checks the report against discovery.

For workflow changes, run `npm run workflow:check`. Local and hosted quality
checks use the same pinned actionlint release and platform archive digests.
The command downloads the official executable into a temporary directory,
checks its digest, validates every workflow and removes the executable.
Set `WHOISLEUTH_ACTIONLINT_ARCHIVE` to a previously downloaded matching archive
for offline use. No global installation or additional language toolchain is
required. Optional shellcheck and pyflakes discovery is disabled so installed
host tools cannot silently change this check's scope.

## Review a small change

Trace an interface event from its form through validation, the domain operation
and persistence result. For a pure rule, run its test with
`node --test test/<name>.test.mts`. After extracting a helper, inspect the focused
plan to confirm its consumers were discovered without new bookkeeping.

Preserve drafts on validation or write failure. A committed write followed by
a refresh failure is not an ordinary save failure: reconcile or reload rather
than repeating an append-only action. Check keyboard focus, status messages and
narrow-screen layout for affected forms.

For a concrete editing rehearsal, use one small change at a time:

- Change a Case form's presentation in its owning component and review its
  rendered appearance and keyboard operation. Do not change domain rules or
  add tests for individual style values to achieve a visual result.
- Change a recheck rule in `packages/cases/case-recheck-model.mts` and add an
  independently expected result in `test/case-recheck.test.mts`. A failed
  collection must remain inconclusive.
- Extract a private helper from an existing module, preserving its exported
  behaviour. The existing consumer tests and focused plan should still find it
  without an inventory baseline or a new registration table.

For state changes, add a field to its owning state type and factory, then define
whether it survives reset and navigation. Exercise the lifecycle through that
owner instead of adding another route-level reset list. For removals, update
consumers and inspect the focused plan's conservative fallback for deleted files.
Remove obsolete behaviour tests, not historical compatibility or privacy evidence.
Retain a forwarding export when the removed internal location is a supported
public entry point.

Review the actual diff and selected checks after each exercise. These rehearsals
show the change path; they do not establish that an unfamiliar contributor
found it understandable.

A small change needs only its own checks and a reading of the diff. Before
merging a batch that changes evidence, saved data or shared checks, ask someone
who did not write it for one review of a named commit. They work out the
expected results from the agreed behaviour before they read the code, then give one
list of findings. After a fix, repeat only the checks for what changed. Examine
one area in depth for each batch and choose a different area next time.

That review covers the named commit only. The hosted checks on the exact merge
candidate and the [release steps](docs/releasing.md) are separate approvals.

## Observe a first-use session

The controlled [task script](fixtures/first-use-analyst-study-tasks.mts) covers
orientation, evidence review, saved filters, rechecks, file recovery and CLI
workflow continuation. Use supplied synthetic material in an isolated workspace;
do not collect live targets merely to conduct a study.

`npm run study:first-use -- --template=desktop` prints a current recording
template; `--template=mobile` omits the CLI task. Record only attempted tasks,
replace template defaults with observations, and keep the task version and
digest unchanged. The same command accepts a local JSON array of sessions for
aggregation. Older task scripts cannot be pooled into the current report.
Do not retain names, targets, recordings or free-text notes in these records.
Automated browser checks, simulated sessions and elapsed time alone are not
evidence of human usability.

Do not include credentials, private investigations or local paths in source,
fixtures or reports. Automated tests use deterministic fixtures and must not
perform live collection. Prefer reserved names and documentation addresses for
display, export and replay. Real suffixes, catalogue/provider identifiers and
address-policy boundaries are appropriate when those exact values define the
contract being tested; inject their transport responses. Do not rewrite
digest-bound historical fixtures. Synthetic registrar observations must not
attribute invented compliance actions to real registrar identifiers.
Report security issues through
[the security policy](SECURITY.md).
