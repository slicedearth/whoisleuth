# Development setup

To use the installed CLI without a checkout, start with the
[quick start](../README.md#quick-start) or the [CLI guide](cli.md).

This guide covers a local checkout, development server, verification and the
first-party CLI. See [operations and deployment](operations.md) for hosted
configuration and [the application guide](application-guide.md) for analyst
tasks.

## Requirements

- Node.js 24 or later; use the exact `.nvmrc` runtime for repository work
- npm with lockfile support
- Chromium for browser end-to-end tests
- Bash, zsh, Fish and PowerShell (`pwsh`) for completion integration tests;
  these are not required by the unit or coverage lane
- A local Docker engine for distributed-budget integration tests. These run the
  actual scripts in a digest-pinned Redis container with synthetic state, no
  network, published ports, persistent storage or host mounts. The first run
  downloads the pinned image. The prepared Linux verification image includes
  the same binaries and uses a private Unix socket instead of nested containers.

Use the committed lockfile. Do not replace it with an independently resolved
dependency tree.

### Node.js versions

Four statements about Node.js are easy to confuse:

| Statement | Where it is set | For 3.x |
|---|---|---|
| Which versions can install the project and the CLI | `engines` in `package.json` | 24 or later. A 3.x release does not raise it. |
| Which version is tested in full | `.nvmrc` | One exact version of the Node.js 24 line. Use it for repository work. |
| Which other version is checked | The CLI package job in `.github/workflows/ci.yml` | Node.js 26 runs the installed CLI package. |
| Which versions get security fixes | The [Node.js release schedule](https://nodejs.org/en/about/previous-releases) | The Node.js project decides, not this one. |

Take security updates for the tested version by changing `.nvmrc`. When the Node.js
project announces the end of support for that line, move `.nvmrc` to a newer
long-term support line before the date, and keep one check on Node.js 24 for as long
as 3.x is released. Raising the `engines` minimum would stop existing
installations from updating, so it waits for a new major version.

## Install and run

```bash
npm ci --include=optional --ignore-scripts --audit=false
```

The install command matches required CI and keeps registry advisory availability
separate from source verification. Run `npm run dependencies:audit` when
reviewing dependencies and before a release; its online, fail-closed policy is
documented in [Dependency maintenance](dependency-maintenance.md).

For bundled registry, threat-intelligence and Unicode data, use the separate
[retained source checks and refresh procedure](source-maintenance.md).

### Public pages and demo

Run `npm run dev` and open the URL it prints. This starts the frontend only.
Public pages and the fixed fictional example need no API server and make no live
investigation requests.

### Authenticated Console

Create an ignored `.env.local` in the repository root containing `SITE_PASSWORD`
and a separate `SESSION_SECRET`, following [authentication configuration](operations.md#authentication-boundary).
Use development-only values, not production credentials. Generate a signing
secret with `node -p "require('node:crypto').randomBytes(32).toString('hex')"`.

Keep these two commands running in separate terminals, both at the repository
root:

```bash
# Terminal 1: API on port 3000
node --env-file=.env.local server.mts
```

```bash
# Terminal 2: frontend with live reload
npm run dev
```

Open the frontend URL and sign in with the development password. Starting
either server does not start an investigation.

| Symptom | What to check |
|---|---|
| Public pages open, but the console can’t connect | Keep both terminals running. Vite forwards `/api` requests to `http://localhost:3000`. |
| Port 3000 is busy | Identify what is using it. If you need that service, try the [filesystem-local application](#filesystem-local-application). |
| The server starts but won’t accept the development password | Check that the server loaded the intended `.env.local`. Restart it after changing settings. Keep passwords out of logs. |

### Production build on the Express host

For a local production-style Console using the ignored `.env.local` above,
build and run the portable Express host with:

```bash
npm run build
node --env-file=.env.local server.mts
```

For a deployed host that injects settings into the process environment, use
`npm start`; it builds the frontend before starting Express and does not load
`.env.local`. Missing `SITE_PASSWORD` continues to deny Console sign-in.

The application reads deployment settings from the environment. Never commit
passwords, session secrets, provider credentials or production configuration.

### Filesystem-local application

The [local application](../packages/local-application/README.md) runs the Console
on your computer and saves work in a folder you choose. It is separate from the
Express host above, the command-line tool and the rendered-capture companion;
[compare the ways to run WHOISleuth](https://www.whoisleuth.com/cli#choose-mode).
It is installed from a locally assembled archive, not from a package registry.

To run it from this checkout, build the frontend, then run
`npm run local:app -- --workspace ../review-workspace --init --offline`.
The example keeps the workspace one level above the checkout. Use a private
folder outside the checkout for your own records. This mode uses a private
launch link rather than the hosting password and does not use IndexedDB for
saved collections. `npm run local:package:check` verifies an installed package
against the current production build. For an existing workspace, run
`npm run local:app -- --workspace ../review-workspace --check-workspace` with
all instances stopped to check its header, access and journal state without
starting the app. Use `--check-contents` instead to verify its database, saved
collections and original files as well. It also says whether opening the
workspace would convert it. Neither changes the workspace. Before it converts an
earlier workspace, the Console shows a review and waits for your choice. To keep a
way back, copy the whole folder while the app is stopped.

To assemble an installable archive with its checksum, report and instructions,
choose a new folder outside the checkout:

```bash
npm run local:package:check -- --candidate ../local-application-candidate
```

## Frontend development

The SvelteKit frontend is under `frontend/`. Root scripts invoke the workspace
commands. Run `npm run check` for Svelte validation or `npm run build` for a
standalone production build from the repository root.

The browser application imports runtime-neutral contracts from `packages/` and
keeps Svelte state, DOM access, IndexedDB and downloads in frontend adapters.
Architecture checks enforce that direction.

## Verification

Use [Contributing](../CONTRIBUTING.md) to locate an owner and choose checks for
an ordinary change. Presentation-only changes use Svelte validation and rendered
review, not a full local test run. During editing use
`npm run verification:focused -- --iteration`. At the local batch boundary,
preview and run the affected checks:

```bash
npm run verification:focused -- --review
```

In a local terminal, `--review` lets you accept or decline the displayed plan
without analysing the inputs twice. If the checkout changes before confirmation,
run it again. Use `--list` when you only want the plan. Pass explicit
repository-relative paths after `--` to narrow the declared scope, or
`--since=<base-commit>` to include a batch's local commits and working changes.
For targeted local browser diagnosis, repeat `--browser-spec=e2e/<name>.spec.ts`
for exact specs in the plan. The runner lists the browser specs left out and
keeps the other selected checks. This cannot be combined with `--iteration` or
used as evidence that the full browser selection passed.
To rerun browser tests after changing only files under `e2e/`, keep a build
from `npm run build` and pass `--reuse-build` with those paths. The runner
verifies the build against the current checkout and rejects a missing or stale
build. It does not rebuild automatically or skip other selected checks. This
option is local only; omit it for application changes and batch acceptance.

Documentation changes select offline document checks; documents included in the CLI also
select package-document checks. Unit selection retains resolved runtime consumers,
tests reachable from unresolved local imports, and missing test roots. No resolved
consumer or an unavailable dependency graph selects the full unit inventory.
Browser selection remains deliberately conservative. The inventory includes all
tracked files and unignored additions, excluding ignored build output and private
files. A missing or ambiguous owner is reported explicitly and selects complete
unit and functional browser inventories, compiler checks and specialised checks.

Complete required hosted checks must pass against the current merge candidate
before merge or deployment. Do not routinely repeat the full matrix locally.
State which checks ran and which did not; a focused result does not establish
merge or release readiness.

On GitHub, start with the run **Summary**. Required CI lists each lane and
whether it passed, failed or did not run. The individual job summaries give
failing test names, diagnostic categories and artefact context where a report
was produced. Scheduled source checks distinguish reviewable publisher drift
from unavailable data; release staging does not imply publication. Raw
diagnostics and retained reports remain available for investigation.

When reproducing a hosted failure, changing shared verification infrastructure
that needs parity, or seeking full local assurance, run the complete boundary
from a clean commit:

```bash
npm run verification:ci
```

It requires the exact `.nvmrc` runtime, tested shells and a Node 26 executable
on `PATH` (or `WHOISLEUTH_CLI_RUNTIME_NODE`). By default, the merge base of
`origin/main` and `HEAD` bounds the changed-line secret scan; refresh that ref
before delivery. A checkout without that ref can use
`npm run verification:ci -- --base=<full-commit-sha>` with an explicitly reviewed
ancestor of `HEAD`. The range is printed and invalid bases fail without fallback;
choosing a base does not prove it matches the current upstream branch.
Fixture tests do not collect live
investigation data, but this full command is not offline: dependency/tool downloads
and advisory checks require network access. It performs a locked install,
quality checks, unit coverage, repository integration tests, production-browser
tests and package compatibility checks. Each package is assembled once and its
exact archive is installed independently under both runtimes. No prior test
result substitutes for either installation.
Shared executable groups keep the required local and hosted checks aligned.
Already-prepared lanes can use `npm run verification:ci -- --group=<name>`;
group mode does not install dependencies or orchestrate other lanes.

`npm test`, integration and scheduled profiling check shell prerequisites before
test workers start; the unit-only and coverage lanes do not. Native shell tests
reuse the resolved executable paths. Startup checks use a hang guard, not a
performance target, and stop integration before execution if a shell is missing
or unusable.

Use Linux locally when a change depends on operating-system behaviour or when
reproducing a hosted failure. It is not a prerequisite for every contribution.
Preview the existing focused selection without Docker, then run it in an
isolated Linux checkout:

```bash
npm run verification:linux -- --focused --list test/linux-verification.test.mts
npm run verification:linux -- --focused test/linux-verification.test.mts
```

Paths are explicit because the container verifies a clean commit, not a working
diff. Browser selections build the application and run the selected existing
specifications; they do not maintain a separate Linux suite. A focused pass is
not full CI or release assurance. Complete sharded hosted coverage remains
required before merge.

For a whole lane, use `--group=<name>` with the same groups as `verification:ci`.
The container installs locked dependencies and prepares the build for the
package lane. Use `--full` only when complete local Linux assurance is needed;
it includes the full browser suite. With no selection, the command prints help
without starting Docker.

The runner builds an Ubuntu 24.04 image with the locked browser release, the primary
Node version and the compatibility runtime. It uses the local engine's native
AMD64 or ARM64 architecture, including pinned security-analysis and shell tools,
and checks analysis memory before a full run, not before checks that omit
analysis. It does not silently emulate another architecture. Image digests, architecture and memory
are recorded for each run; hosted runner hardware and architecture remain
separate from this local check. Only committed source and local tag history enter the container: no host
dependencies, credentials, development servers or Docker socket are mounted.
The browser sandbox remains enabled. Container elapsed times are not a proxy
for hosted runner performance.
`-- --build-image` prepares the environment without requiring a clean checkout.
Private logs and environment details remain outside the repository. Failed
containers are stopped and retained for diagnosis; remove them when finished.

Local and hosted quality checks audit all locked dependencies against the same
registry, rejecting moderate-or-higher advisories. The stricter production and
release audits remain separate. Advisory data can change between runs. Alert
reconciliation, action execution and deployment acceptance still involve hosted
services; Linux rehearsal does not certify those services or replace required
checks on the merge candidate.

Static security analysis honours operating-system and container memory limits,
reserves memory for the operating system, and refuses an allocation below the
analyser's minimum before creating a database. Larger codebases may need more
than the minimum; see the [analyser hardware guidance](https://docs.github.com/en/code-security/reference/code-scanning/codeql/hardware-resources-for-codeql).

For an approved version change, `npm run release:prepare -- <version>` updates
the two application manifests and regenerates public examples through their
existing owner. It creates no commit, tag or publication. Ordinary local and
hosted CI use `npm run version:check` before dependencies are installed: manifests
must agree and retain the latest reachable public tag's durable commitments,
including when the application version is unchanged. Contribution checks do not
certify a release or require a version bump for each dependency update.
`npm run release:check` additionally enforces immutable release-input identity;
release preparation and publishable package assembly keep that strict boundary.
Installed package tests
then check fresh writer metadata. Published fixtures are not rewritten merely
to change a patch number.

Performance reports retain samples, execution context, readiness, long tasks
and layout evidence. Elapsed time is observational, not a limit calibrated to
one development machine. Compare repeated workloads under comparable
conditions. Interaction reports separate deliberate expansion from movement
after usable paint: transition movement is observational; post-readiness
stability and cold-page layout checks remain blocking. Functional readiness,
network boundaries, byte limits and bounded timeouts remain enforced.

Coverage includes loaded production TypeScript and independent critical I/O
floors. Exclusions must identify their type, build, browser or process check.
Tests use local fixtures; deliberate source-refresh and deployment checks have
separate network modes. Do not run those for an unrelated edit.

[External evaluation examples](../fixtures/risk-evaluation/README.md) retain
licensed, minimised source features separately from synthetic tests. Their
development and evaluation groups are disjoint; the report distinguishes
historical labels, missing inputs and unmeasured accuracy.

## Browser end-to-end tests

Install the supported browser once if necessary:

```bash
npm run test:e2e:install
```

Run the suite or a focused file:

```bash
npm run test:e2e
npx playwright test e2e/public-guide.spec.ts --workers=1 --retries=0
```

Before starting any server, the suite and shard runners check the pinned
browsers their selected lanes use: the managed Chromium headless shell for
every lane, full Chromium only when `e2e/native-tab-boundary.spec.ts` is
selected, and Firefox and WebKit only for the critical cross-browser lane. Each
needs Playwright's completion marker and its resolved executable. A missing
browser stops the run with its engine, revision and install command;
nothing is downloaded, substituted or skipped. The production server serves
its fixed pages relative to the build root, so a checkout inside a hidden
directory can run the built suite directly.

The suite uses deterministic fixtures and must not contact live registries,
domains, resolvers or providers. Browser routing and a separately preloaded
server transport guard enforce this. An unexpected collector request fails
the run and names the operation; supply the missing deterministic fixture
rather than disabling the guard. Confirm the served process belongs to the
intended checkout. After testing, remove generated reports and build artefacts
unless they are an intentional deliverable, and confirm port 4173 is free.

Browser Stress runs on pull requests, weekly and on demand. Four jobs
share the files; each selected test runs ten times without retries. Run
the whole set locally with:

```bash
npm run test:e2e:stress
```

Diagnose a failure before retrying it.

Hosted CI and the complete local built suite run a small required Firefox and
WebKit packet for locking, encrypted restore, draft recovery and native link
navigation. Run that same isolated packet against a verified build with
`npm run test:e2e:critical`. Install its pinned engines with
`npm run test:e2e:critical:install` when they are not already cached.

The targeted cross-browser packet reuses complete functional specifications in
Firefox and WebKit: authentication, workspace isolation and encryption, Case
recovery and returns, offline evidence, source progress and public navigation.
Test Health runs it on pull requests, weekly and on demand. It uses the
production routes with a loopback-only fixture server, fixture guards and
no retries. Run it locally with:

```bash
npx playwright install firefox webkit
npm run test:e2e:cross-browser -- --project=firefox
npm run test:e2e:cross-browser -- --project=webkit
```

Run the engines separately, as in Test health. Combining them against one
fixture server shares its sign-in rate limit and can make the second engine
fail authentication.
With an already verified production build, set `WHOISLEUTH_E2E_USE_BUILD=1`.
These desktop engines with narrow viewports do not certify real mobile devices
or every released browser version. The complete Chromium suite remains required
at the full verification boundary.

Failed or interrupted local suites print the location of their retained private
diagnostics directory. It keeps bounded reports, traces and screenshots, without
the temporary checkout, build, dependencies or authentication files. The summary
records any omitted files or subtrees; interrupted reports may be incomplete.
Remove the directory after reviewing it. Successful suites remove their entire
temporary workspace. A cleanup error is reported as a failure and leaves the
workspace for manual inspection.

### Compare the rendered interface locally

Use the same machine, installed browser and fonts for both runs. Build the
version you trust first. The opt-in suite uses the normal fixture sign-in
and blocks external requests. It captures small regions of the page, not
whole scrolling documents.

The populated states use a usual window height for a phone, a tablet, a desktop
and forced colours: a long key fact with a change of section and topic in
Lookup, a decision on one of twelve records in Bulk, and a keyboard review of
waiting changes in Monitor. Each action happens where the page was left. Before
any image is taken, the suite confirms that the pinned controls, the pressed
control and its result stand still, are fully inside the window and are not
covered. A failure there names what covers the area and is not a reason to
replace a reference.

```sh
npx --no-install playwright test --config=e2e/visual.config.ts --update-snapshots=missing
```

Inspect the images in `playwright/visual-baselines`. The optional suite
also writes self-contained control galleries to the test output. Open each
`gallery.html` before the next run. It pairs synthetic, signed-in examples with
reading checks on public and private controls. No gallery is served by the app.

The 125%, 150% and 200% profiles combine a reduced desktop viewport and
corresponding pixel scale. These measure effective layout and rasterisation,
not physical display settings or browser chrome. The large-text cases add a
separate text increase. The shortcut, file comparison and findings tasks
attach their key counts, pointer clicks and scroll distances as JSON. Each
measurement starts at a ready control, not at page load. These are keyboard
interaction budgets, not elapsed-time benchmarks or user research.

After a change, run
the comparison **without** updating those images:

```sh
npx --no-install playwright test --config=e2e/visual.config.ts
node --test test/cli-lookup-browser.test.mts
```

The browser checks cover narrow and wide layouts, light, dark and forced
colours. The terminal checks compare complete frames at 40 and 100 columns.
Inspect the expected, actual and difference images before replacing a
reference. The local images are ignored by Git. They complement, rather than
replace, the portable accessibility, geometry and workflow tests.

### Measure an encrypted investigation

Run one browser at a time against the built app on an otherwise idle computer.
For both workspace and Monitor timings, start with Chromium on macOS and
Windows, then check Firefox independently. On macOS also measure WebKit.
It helps flag changes worth checking in Safari, but is not a substitute for
a real device. On Windows omit the WebKit timing commands below. Its local
build can still help diagnose a functional failure. Keep the cross-browser
functional checks on all their usual platforms.
The local fixture server blocks external collection. Lookup receives one
synthetic response with populated registration, DNS, certificate and page data.

```sh
npm run build
npm run benchmark:workspace -- --browser chromium
npm run benchmark:workspace -- --browser firefox
npm run benchmark:workspace -- --browser webkit
```

Each run uses three fresh browser profiles in one browser process at 1440 ×
1200. Use `--samples 1` for a smoke check or up to 20 visits, `--port` to
change the loopback port from 4173 and `--output ../workspace-times.json`
to keep a private JSON report. Choose a new file outside the repository.
Compare only complete runs of the same method, sample count, computer,
browser and runtime versions. Check the recorded build fingerprint before
comparing changes. The first visit counts: every profile starts empty.

For both workspace and Monitor reports on Windows, use an output folder
that supports hard links, such as a local NTFS folder. This lets the
benchmark reserve a new filename without following an existing file link.

Each visit creates an encrypted workspace, imports an encrypted backup with
500 Cases just under the 4 MiB Case limit, opens one Case, switches to another
and edits its tags. The following are local review budgets, not test gates:

| Operation | Budget |
| --- | ---: |
| Open the locked workspace to an editable passphrase field | 1,000 ms |
| Unlock to a populated Case list | 2,000 ms |
| Unlock the backup to its populated preview | 3,000 ms |
| Add the selected data to an empty workspace | 5,000 ms |
| Import from file selection through verified readback | 12,000 ms |
| Open a Case, switch Cases, render the fixture Lookup | 100 ms each |
| Save the encrypted Case edit to the update message | 1,500 ms |
| Save from submitting the edit through verified readback | 6,000 ms |

After each write the browser reopens Cases in a fresh document, unlocks
the workspace and exports the saved collection. Every Case must match by
identity and content. Only the intended tag and its update time may change.
The two readback totals include browser automation, the probe's settling
waits, the new unlock, download and comparison. The separate opening and
unlocking times come from the first readback. These rows overlap: do not
add them together.

For clicks, `Miss` counts results that took more than 100 ms or stayed off
screen. The probe uses the same end-of-rendering estimate as Monitor.
An off-screen result contributes its first draw time, never a visible success.
An acknowledgement cannot replace a result. `Over` counts times above the
operation's own budget, even when the median stays below it. A dash means
unmeasured or not applicable. The 95th percentile is the maximum with fewer
than 20 samples. The report keeps the raw timings, not the exported Cases.

A page error, interrupted visit, missing result or failed readback makes the run
incomplete and returns a non-zero exit code. Only whole visits contribute
times. The report names the interrupted step without including record contents.
Each visit has a three-minute limit by default. If a slow host is still
making progress, keep the incomplete report and use `--visit-seconds 360`
for a separate diagnostic run (1 to 360 seconds). The limit is recorded.
It does not change the action timeouts, readback checks or performance
budgets. A complete run can miss budgets: review the counts, not just the
exit code.

### Measure the Monitor page

`npm run benchmark:monitor` times a saved list of 2,000 synthetic domains with
13 checks in one browser at a time. Build first, close other heavy programs and
run each engine by itself (skip the WebKit timing on Windows):

```sh
npm run build
npm run benchmark:monitor -- --browser chromium
npm run benchmark:monitor -- --browser firefox
npm run benchmark:monitor -- --browser webkit
```

Add `--size small` for 60 domains, `--storage plain` for an unencrypted
workspace, `--samples` for another number of visits, `--height` for another
window and `--output` for a JSON report. The report must be a new file outside
the repository. Every visit reviews one domain, so a count that would leave a
later visit without a second page is refused.

The report separates the time to a visible result, the time to save a review,
the time until the page stops changing and the longest pause. Opening the lists
is timed to the first useful row, which names a list and how many domains are
waiting. Typing in the domain search of a large list is timed from the key press.
A message that work has started is never counted as a result. If a result stays
outside the window, the report counts it
as off screen and uses its first draw time instead. The end of the rendering
step stands in for the moment the screen changes, which a page cannot observe.
A console link is pressed once, after the page has come to rest and a click at
its centre would reach it. "Ready" lists how long the link still moved after the
request to scroll to it, up to the last change of layout. It leaves out the wait
for the link to appear, the scroll request and the fixed time without a change
that confirms the rest. If the press or the click lands on anything else, the
run stops.
Every input is sent once, after the page has confirmed that it listens for it. A
run that stops in an action says whether no input arrived, what it reached or
which content was not shown.
The first visit is listed apart from the others, and never fills in for them: an
action without a later visit has no time in the other columns. If a run stops
early, an action could not be measured or the page reported an error, the report
says that it is incomplete, with the visits that finished, the times that are
missing and the number of page errors. It never keeps the text of an error. The times
describe one computer at one moment, so compare two builds on the same computer.
They are not a test.

### Compare two Monitor measurements

Save one complete report of each browser for the build you trust, then for the
changed build, with the same options on the same idle computer:

```sh
mkdir ../monitor-times
npm run benchmark:monitor -- --browser chromium --output ../monitor-times/before-chromium.json
npm run benchmark:monitor -- --browser firefox --output ../monitor-times/before-firefox.json
npm run benchmark:monitor -- --browser webkit --output ../monitor-times/before-webkit.json
```

Repeat with `after` in place of `before`, then compare the two sets. On
Windows leave out the WebKit run and its filename on **both** sides.
If you explicitly supply both WebKit reports, they are compared too.

```sh
node tools/monitor-performance-comparison.mts \
  --baseline ../monitor-times/before-chromium.json ../monitor-times/before-firefox.json ../monitor-times/before-webkit.json \
  --candidate ../monitor-times/after-chromium.json ../monitor-times/after-firefox.json ../monitor-times/after-webkit.json
```

The comparison works offline and rebuilds every total from the saved times. It
refuses a missing or repeated browser, an incomplete report, a report that
contradicts itself, fewer than 20 counted visits and one run given as both sides.
It cannot tell whether a consistent report was edited.

All reports must match in list size, storage, counted visits, window height,
computer, Node.js version and measurement method. Both reports of a browser must
name the same browser version, and all reports on one side the same build.
The port and the output file are not compared. Each browser is compared only
with itself, because an average would hide a slower one.

Visible results, results outside the window, saves, the settled page and the
movement of links are judged apart from each other, each by its median and 95th
percentile. The first visit is shown and not judged. A time counts as higher
only above a noise floor, which is the largest of:

- two frames, about 33 ms, because the same work can start and end one frame
  earlier or later
- 10% of the baseline, because longer work can vary by more than a few frames
- the range of the middle half of the baseline times, for actions that already
  vary between visits

More results over 100 ms are flagged when those clearly over it, by at least two
frames, exceed the baseline count by more than a quarter of the visits. Any
additional result outside the window is flagged.

These limits are assumptions. Use them as local rules for what to review, not as
a test of significance.

The command ends with 0 when nothing was flagged, 1 when something was flagged or
could not be judged, and 2 when the reports cannot be compared. An end with 0
does not show that nothing changed.

To see how the limits suit your computer, first compare two separate runs of one
build. This is a useful control, but the load, the browser and the computer can
still behave differently in each run, so a difference there is not always noise.
Repeat both sides before you act on a change, above all when only the slowest
visits changed. The result shows a difference between runs, never its cause, and
no automatic check depends on it. Reports without a `method` predate the check
of the pressed link and compare only with each other.

## Maintainer checks

The less common commands below each have one narrow purpose:

| Command | Purpose |
| --- | --- |
| `npm run schema:inventory` | Verify current schema ownership, compatibility and evidence-storage baselines. |
| `npm run compatibility:check` | Compare this build with the Case contract baseline and with every recorded CLI contract. See [Keep the CLI contract](#keep-the-cli-contract). |
| `npm run capabilities:check` | Verify generated capability and public-product projections. |
| `npm run privacy:check` | Verify the generated privacy/data-flow catalogue. |
| `npm run verification:ownership:check` | Account for every tracked file and unignored addition; report classified owners and conservative fallbacks separately. |
| `npm run verification:timing:check` | Check the retained timing profile without accepting a new candidate. |
| `npm run test:duration-health -- --report=/absolute/path` | Compare medians from exactly three complete unit profiles (repeat `--report` three times) without rewriting the retained timing baseline. |
| `npm run frontend:loading-report` | Measure every route and check public/workspace isolation. Use `-- --json` to save measurements and `-- --compare=report.json` to show changes against an earlier report. |
| `npm run benchmark:workflow` | Exercise the offline synthetic workflow benchmark. |
| `npm run benchmark:workspace -- --browser chromium` | [Measure an encrypted investigation](#measure-an-encrypted-investigation), including backup import, an edit and saved data readback. |
| `npm run benchmark:monitor -- --browser chromium` | Time the Monitor page of an existing production build in one local browser, with synthetic lists. See [Measure the Monitor page](#measure-the-monitor-page). |
| `node tools/monitor-performance-comparison.mts --baseline FILE FILE [FILE] --candidate FILE FILE [FILE]` | Compare matched browser reports offline. See [Compare two Monitor measurements](#compare-two-monitor-measurements). |
| `npm run technology:coverage-check` | Verify reviewed technology-signature coverage. |
| `npm run unicode:confusables` | Audit the local confusable catalogue and labelled corpus. |
| `npm run sources:health` | Compose retained-dataset and evaluation health offline; add `-- --strict` for maintenance enforcement. |
| `npm run registry:drift` | Deliberately compare the fixed official registry catalogues; this is a manual network operation. |
| `npm run providers:policy-check` | Review retained provider-policy freshness metadata. |
| `npm run deployment:self-check` | Run the bounded operator deployment check when explicitly configured. |
| `npm run security:codeql` | Run the local CodeQL wrapper under its documented prerequisites. |
| `npm run security:retire` | Scan a built frontend for retired browser libraries. |
| `npm run maintenance:duplication` | Review exact clones and the static call graph across bounded maintained TypeScript sources. |

`npm run sources:health` distinguishes current, stale, unavailable, malformed,
limited, measured and unproven local states and reports unavailable counts as
unavailable rather than zero. It reads checked-in assets only, performs no
refresh or network request, and does not fail an ordinary run merely because an
optional retained source has aged. Use `npm run sources:health -- --strict` for
the explicit maintenance gate; each entry names its narrower strict command.

### Keep the CLI contract

`test/fixtures/cli-release-3.0.0/contract.json` records what scripts can depend on in
3.0.0: commands, options, defaults, accepted command lines, requests, file formats,
printed fields and exit codes. Every 3.x build is compared with it through the real
parser and real command runs. [What stays the same in 3.x](cli.md#what-stays-the-same-in-3x)
gives the rules. The comparison ignores help text and terminal wording.

Additions pass. When the check reports a break, keep the earlier behaviour and give
the new one an option of its own. Do not edit the record to make the check pass.

A release that adds something gets a record beside the earlier ones, so that later
releases keep the addition too:

1. Set the new version. Add it to `CLI_UPGRADE_SOURCE_RELEASES`, and list its changes in
   `cli/upgrade-report.mts`. The test for the report fails while an addition is
   missing.
2. Run `node tools/cli-public-contract.mts --record`. It first checks every earlier
   record. It refuses a build that breaks one, a release that is already recorded, and
   a release that adds nothing, such as most patches. It also refuses a release that
   `doctor --upgrade-from` does not accept yet, because the record includes that list.
   If the file of a listed release is missing, restore it first. The command writes
   nothing until then, and it starts a new history only for a new major version.
3. Review the new file, and add the line that the command prints to `RECORDED` in
   that tool. Never change or remove an earlier line. The check fails if a listed
   record is missing, was changed or belongs to another release.

`compatibility:check` also fails when a new version adds something that is not yet
recorded. While the version is still the one that was recorded last, it only lists the
additions, so that work can go on. `release:check` and the assembly of a release
candidate refuse them. The installed package check repeats the runs that need no network.
See [the release rules](releasing.md#keep-the-cli-compatible) for deprecation, defaults
and the comparison with release tags.

Keep executable examples separately in `test/fixtures/cli-release-<version>/behaviour.json`.
For a new command, add a positive outcome and a distinct empty, limited or refused
outcome. Use the fixture collectors for answers, empty results and failures, never
live targets. Assert the values a caller relies on, including nested arrays, explicit
nulls and any written files. For example, `rows[].when string|null` requires a key
on every row; `rows[].details?.zones[] string` permits missing details but still
needs a populated example. Mark only self-contained offline examples for the
installed check.

Run `node tools/cli-public-contract.mts --check`, review the examples and enter
the reported digest in `tools/cli-behaviour-contract.mts`. Leave published records
intact. Development checks can read next-version examples before the version
changes; `--release` refuses them until the proposed release catches up.

Source refresh, catalogue updates and release publication are separate from
ordinary verification. Use the corresponding guide or command help before
running an operation that changes data or contacts an external service.

## Command-line interface

Run the source CLI from a checkout:

```bash
node bin/whoisleuth.mts --help
node bin/whoisleuth.mts lookup example.test --plan --json
node bin/whoisleuth.mts commands --common
```

`--plan` classifies and discloses a Lookup without starting collection. The
installed package uses `whoisleuth` instead of `node bin/whoisleuth.mts`
and doesn't require the hosted application. To see its help without a global
install, run the following. npm may download the package; help runs offline.

```bash
npx --ignore-scripts @slicedearth/whoisleuth-cli --help
```

Use [the CLI guide](cli.md) for common commands and the
[CLI reference](cli-reference.md) for command families, output and safety
boundaries. Installed `whoisleuth <command> --help`, `whoisleuth commands` and
`whoisleuth manual` are the exact command authorities for that package.

## Project layout

See [component ownership](architecture.md#component-ownership) for the directory
map and [Contributing](../CONTRIBUTING.md#find-the-owner) for common editing paths.
