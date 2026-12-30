# Release discipline

WHOISleuth uses Semantic Versioning for application releases. Release numbers
describe the application and CLI together; browser-store, export, diagnostics,
catalogue, scoring, and other evidence schemas keep their own explicit versions.

## Choose the increment

- **Patch** releases contain compatible fixes and maintenance changes.
- **Minor** releases add compatible features or meaningfully expand existing
  behaviour.
- **Major** releases intentionally break a public API, CLI, archive, stored-data,
  or deployment contract and require an approved compatibility and migration
  plan.

A schema or scoring change does not automatically require a major application
release when the deployed compatibility boundary remains intact. It must still
bump its owning contract version, retain supported legacy readers, reject
unsupported future versions, and document migration or comparison behaviour.
For the CLI, the boundary remains intact only while the earlier version is still the
[default](#defaults-and-scoring).

## Keep the CLI compatible

Scripts depend on the CLI for longer than one release.
[What stays the same in 3.x](cli.md#what-stays-the-same-in-3x) is the promise to
their authors. This section is for the people who change the CLI and review its
releases.

| Change | Patch | Minor | Major |
| --- | --- | --- | --- |
| Correct a result, a message or a guide | Yes | Yes | Yes |
| Add a command, option, accepted value, JSON field, last CSV column or readable version | No | Yes, with a [record](#record-what-a-release-adds) | Yes, with a record |
| Deprecate something | No | Yes, with a stable replacement | Yes, with a stable replacement |
| Change a default, a written format version or the scoring model that applies by default | No | No, offer an option | Yes |
| Remove or narrow something, or give an exit code another meaning | No | No | Yes, after its window |
| Raise the minimum Node.js version | No | No | Yes |

The checks accept a record for any later version, so the reviewer decides whether the
increment is right. A patch adds something only if a
[safety correction](#exception-for-safety-and-data-integrity) cannot do without it, and
that addition is recorded like any other.

### Deprecate and replace

1. **Introduce the replacement first.** It is stable once a final release contains it,
   its record holds it, and the guide shows how to move to it. Say plainly if it does
   not cover every use. The first record that names something shows when it was
   introduced.
2. **Deprecate in a minor or major release,** the same one or a later one. Name the
   replacement in the guide, in the command's help, and in a `check` entry of
   `cli/upgrade-report.mts` for that release. The entry also names the first major
   version that may remove the old behaviour. Nothing else changes: the deprecated
   command line keeps its output and exit code.
3. **Keep it for the window.** It works in every later release of the same major
   version. The next major version may remove it only if at least one final release
   before it offered both. Something that is first deprecated in a major version
   stays until the one after.
4. **Remove it only in a major release,** with an approved migration plan and an
   `update` entry. Removing a reader of saved files also has to meet the rules of that
   format, such as the [reviewed removal record](case-contracts.md) for Cases.

### Defaults and scoring

A default is everything a command does when an option is left out. That includes the
version that it writes, the sources that it asks, its limits and its scoring model.
Within a major version, a better default is offered as an option that people choose.
It can become the default in the next major version, after a final release has offered
the option.

Scoring follows the same rule, because `--fail-on danger` turns a score into an exit
code. A new model, weight or threshold is opt-in until the next major version. Raise
the model version whenever the same evidence can give another score, and show the
version with the result. Correcting evidence that was read wrongly is not a new model,
but it can change a score, so it needs a `check` entry.

### Runtimes

No 3.x release raises the minimum Node.js version, not even when the Node.js project
stops supporting it. A release can add tests for newer versions. It cannot stop testing
the minimum while the package still accepts it.

### Exception for safety and data integrity

A minor or patch release may refuse something that an earlier one accepted, but only if
all of this is true:

- Keeping the behaviour would expose private data or credentials, let hostile input do
  harm, lose or damage saved data, or report something as checked that was not.
- An option is not enough, because people who do not choose it would stay at risk.
- The change is the smallest one that removes the harm. It refuses, or reports the
  value as unknown. It never rewrites or reinterprets data without saying so.
- The release review names the harm, the affected commands and who approved it. An
  `update` or `check` entry tells script authors what to do.

Convenience, simpler code, speed, a changed upstream service or an outdated Node.js
version are no reasons for an exception.

An exception does not switch off the contract check, and there is no list of accepted
breaks. If a correction cannot keep the recorded commands, options, defaults, formats
and exit codes, it needs a major release.

### Rehearse two successive minor upgrades

From a 3.x checkout with the current changes already covered by a release
record, run `npm run cli:upgrade:rehearse`. A disposable checkout replays the
current behavioural examples, adds an accepted upgrade source in each of
the next two simulated minors and exercises the real parser and record
writer. Both additions must fail before recording and pass afterwards.
Dropping the intermediate release must then fail. No simulated version,
record, tag or package is retained.

For release review, use `npm run cli:upgrade:rehearse -- --install` to run the
private package and installed checks at all three steps. This mode needs
access to the public package registry for clean installations. It neither
publishes a package nor verifies the actual historical tags; the ordinary
version and release checks still apply.

### Record what a release adds

Every release has to match a record of the CLI contract, so that later releases keep
what it added. [Keep the CLI contract](getting-started.md#keep-the-cli-contract) gives
the steps. The checks treat additions and history differently:

| Check | Unrecorded addition | Records of earlier releases |
| --- | --- | --- |
| `npm run compatibility:check` | Allowed while the version is the one recorded last, and listed in the output | Compared with the listed digests. Needs no Git history, so it works in a shallow checkout or a source archive. |
| `npm run version:check` | Not assessed | Compared with every reachable release tag. Needs complete history, but no installed packages. |
| `npm run release:check` and release-candidate assembly | Refused, also for a version that is already recorded | Compared with every reachable release tag. Needs complete history and the installed packages. |

A digest and its record can be edited together, so the last two checks read the
original files from the tags. They cover everything in
`test/fixtures/cli-release-<version>/`. From 3.0.0 on, a file that a tag holds must stay
exactly as it is, and a release that is already tagged cannot get a record later. The
2.14.0 record was written after that release, so the 3.0.0 tag is the first that holds
it. Until 3.0.0 is tagged, there is nothing to compare.

If a check reports a changed or missing file, restore it from the tag that the message
names. Never edit a tagged record, its digest or the tag to make a check pass. Only a
record that no release tag holds can be withdrawn: remove the file and its line in
`RECORDED` together, in a reviewed change, and record the release again.

## Prepare a release

Review bundled source updates through their existing owners, including publisher
dates, digests and source-specific freshness checks. Cloud ranges come from their
official publishers; a later verification date does not replace a publication
date. The optional
[retained source edition channel](source-maintenance.md#refresh-a-data-edition-without-a-build)
can refresh supported hosted data between deployments, but does not update the
installed CLI or its bundled fallbacks. Include applicable fallback updates in
the release rather than assuming the hosted edition covers every consumer.

Work on a focused branch and prepare the approved explicit version:

```bash
npm run release:prepare -- <version>
```

Replace `<version>` with the chosen semantic version. This updates the root
manifest and lockfile, regenerates version-derived public examples and synthetic
storage-byte measurements through their existing owners, then runs
`release:check`. Review the complete generated diff before committing; the
measurement writer does not change storage limits.
Existing release tags are refused; no tag or publication is created. See
[local verification](getting-started.md#verification) for the shared check path.

If a step fails, earlier edits remain in the working tree. Inspect the diff and
the failed command's output, correct the cause, then rerun the same
`release:prepare -- <version>` command. When the manifest already has that version,
the command skips the version change and reruns generation and validation.
It never rolls back or discards other local work.

A release that adds something to the CLI stops at `release:check` the first time, and
the message lists each addition. [Record the release](#record-what-a-release-adds), then
rerun the same command.

Ordinary contribution checks use `npm run version:check`: manifest versions must
agree, and compatibility is checked against the latest reachable public release,
including a tag matching the current version. Dependency and application changes
can be reviewed together before choosing the next release number. This does not
permit republishing changed bytes under an existing version.

`release:check` is the stricter, offline, read-only release gate. It verifies that:

- `package.json`, `package-lock.json`, and the lockfile root package agree;
- the version is a valid semantic version without an in-manifest `v` prefix;
- the package remains private so npm cannot publish it accidentally;
- the corresponding tag name would be `v<version>`;
- an existing local tag with that name does not identify different application,
  CLI, runtime, packaged-support, dependency, build or deployment inputs;
- the CLI records of earlier releases are the ones that their tags hold; and
- the CLI keeps every record, and adds nothing that is not recorded.

The last point runs the CLI offline from this checkout, so install the locked
dependencies first. Without them the check fails.

The identity check requires a non-shallow checkout with complete local tag
history. It compares the tag with the current commit and with staged, unstaged
and untracked files. Documentation, tests, and maintainer tooling that do not
change what users receive do not force a version change. Changes to a packaged
CLI guide do, because republishing different package bytes under an existing
version is not permitted. So do changes to the tools that write the website's
build identity, worker manifest and notices or assemble the CLI archive, to the
compiler settings, and to the retained licences that the notices can copy. The
local application and capture companions are assembled separately and have
versions of their own, so a change to their packaging tools does not count.

Neither check creates a tag, commit, release, deployment, or package. Publishable
CLI candidate assembly enforces strict source identity and the CLI records directly,
even when called without the release workflow. In that workflow both run before the
publication approval. Private package checks remain available during contribution work.

The separately assembled CLI candidate follows the same application version but
does not make the root application package publishable. Before any CLI release,
run:

```bash
npm run cli:package:check
```

This compiles the executable's bounded dependency closure, audits the archive,
installs the exact tarball in a temporary directory, and exercises help,
version, and offline commands across eager and lazy module loading. The
generated manifest remains private. Its terminal summary reports remaining
packed and unpacked archive bytes and the source bytes used, so headroom is
visible before a change reaches a limit. The `--json` report and
release-candidate report are unchanged.

CLI sources have three limits. Modules that are compiled into the package can
use 8 MiB. Its documents, licences and manifests can use 512 KiB together.
Both kinds together can use 8.5 MiB. A long guide therefore cannot use up the
space for modules, and every file that enters the package is still read,
hashed and counted once. The archive limits are 2 MiB packed and 16 MiB
unpacked. Other packages keep one 8 MiB source limit. If a limit is reached,
move code that the CLI does not run out of its import closure before you
consider a different limit.

The breakdown and five largest inputs come from the same frozen files as
the three counters. To compare archive bytes and entry counts against a
previous release, pass `-- --compare-report path/to/cli-package-report.json`
to the private check. This reads a local candidate report, not a registry;
it validates the report format but does not prove publication or recover
the previous source sizes.

For a file-by-file comparison, save a private measurement outside the checkout
and run the comparison on the same platform after a change:

```bash
npm run --silent cli:package:check -- --footprint > ../cli-before.json
npm run cli:package:check -- --compare-footprint ../cli-before.json
```

Both modes run the ordinary private install checks. The comparison shows
the aggregate source and compressed changes, then the ten largest changes
by absolute byte count in each of two separate lists: unpacked package
files and installed dependencies. Dependency sizes count regular file
contents per installation path, not filesystem allocation or download
bytes. Nested installs count separately. The baseline is a local diagnostic,
not proof of publication or a substitute for the release report.

For dependency experiments, compare a normal installation with a separate
disposable install using `--omit=optional`. Check the resolved packages on
each platform and compare the same documents, embedded QR codes and offline
commands. A smaller install can mean that a native renderer is missing.
Keep the normal installation for package verification and release evidence.

To compare startup time and memory, name up to four existing installations:

```bash
node tools/cli-startup.mts before=../install-before after=../install-after
```

The tool runs the same offline commands on every installation in alternating
order and marks a command when its output or exit code differs. It installs
nothing and makes no network requests. Times depend on what else the computer
is doing, so compare installations in one run and repeat it before you act on
a small difference.

Before creating the release tag, assemble the approved candidate in a fresh
directory outside the working tree. The private package check runs the installed
commands, but only release assembly verifies the publication manifest and the
complete candidate report. Here `--tag` checks the intended version; it does not
create a tag or publish the package:

```bash
VERSION="$(node -p "require('./package.json').version")"
npm run cli:package:release -- /tmp/whoisleuth-cli-release --tag "v${VERSION}" --json
```

Release assembly removes the private flag only from the generated archive,
pins direct runtime dependencies to the exact versions exercised by the
reviewed lockfile, adds public-access and provenance metadata, installs and
exercises every documented command help boundary, writes a SHA-256 digest, and
refuses a tag that does not match the root application version. Existing output
files are not overwritten. The emitted release report must also satisfy the
post-publication verifier's candidate contract before it can be handed off.

The candidate also records the fresh installation's transitive dependency
identities in `installed-dependencies.json`, after the package check has
required them to match the reviewed lock by version and integrity (see the
[dependency maintenance guide](dependency-maintenance.md)). The release workflow audits that
graph before approval, in addition to the repository lockfile; see the
[dependency audit policy](dependency-maintenance.md#production-audit-policy).

In private cross-platform package checks, a different native archive digest
triggers a comparison of the gzip envelope and tar entries. The summary counts
file, content, permission, header and ordering differences without printing
paths. It is diagnostic only. Both installations must still pass and the
shared archive must match the producer's SHA-256.

Registry publication is deliberately separate from candidate assembly. The
CLI package is declared as [dual-use security
software](https://docs.npmjs.com/policies/dual-use/). The tagged release workflow
may submit only the exact reviewed archive through trusted publishing to npm
staging. A read-only Windows job installs the prepared archive and exercises the
installed commands and native launchers before the publication approval. Both
jobs use the preparation job’s upload ID and independently check its SHA-256.
If an upload expires, rerun preparation and its dependent jobs together.
Before assembly the workflow requires a successful completed push run of the
full `ci.yml` workflow for the exact tagged commit; an ancestor commit's result
does not satisfy that release-provenance gate. `tools/release-provenance.mts`
owns the tag, manifest, ancestry and CI-run checks; its tests use injected responses
without credentials or live requests. The workflow must not use either token-based direct publication or a
direct OIDC publish path. A maintainer must inspect and approve the staged
version with interactive two-factor authentication before it becomes
available. Local assembly commands do not publish, configure credentials, or
approve a staged version.

After the approved version becomes public, verify the exact registry artefact:

```bash
VERSION="$(node -p "require('./package.json').version")"
npm run cli:package:verify-published -- "$VERSION" \
  --candidate-report /tmp/whoisleuth-cli-release/cli-package-report.json \
  --candidate-archive "/tmp/whoisleuth-cli-release/whoisleuth-cli-${VERSION}.tgz"
```

The post-publication check reads bounded metadata and archive bytes from the
public registry under a 120-second deadline for each complete response,
including streamed body reads. It verifies the registry SHA-512 and SHA-1
metadata, retains the raw candidate and registry gzip digests separately, and
requires the decompressed tar payload to be byte-identical to the explicitly
selected reviewed candidate. npm staging may recompress the gzip envelope
without changing that tar payload. The check also binds package measurements,
exact dependency pins from the selected candidate, and source metadata. The
dependency comparison uses that candidate, not the current checkout's package
inventory; later inventory changes do not alter the expected pins. Registry signature
and SLSA provenance records are reported as observed metadata; this check does not
independently verify their cryptography. It never installs or executes the
published package and does not inherit npm credentials. The manual workflow
requires the version and release-workflow run ID. For `prepare_attempt`, enter
the number at the end of the reviewed candidate artefact name. A later staging
rerun can use an earlier preparation attempt. Leave it at zero only for older
artefacts with no number. The check never guesses the latest attempt. Run it only after
registry publication; an unavailable, still-staged, or non-identical tar
payload fails.
The workflow retains the reviewed candidate for 90 days, subject to the hosting
service's effective retention limits. That remains expiring storage, not a
durable archive. Before expiry, retain the exact `.tgz`, its `.sha256`,
`cli-package-report.json` and `installed-dependencies.json` together in an
operator-controlled durable directory outside the checkout.
Retain actual regular files rather than symbolic links: the bounded bundle
validator refuses symbolic-link report, archive and dependency-evidence inputs.
These generated reports contain package/dependency identities and checks, not credentials or
temporary absolute paths. Record the reviewed source commit and release-workflow run
ID separately so later verification uses that commit's validator, not a
reconstructed candidate or an unrelated checkout.

Validate the original directory before copying and the retained directory after
copying with the same offline command, substituting its directory and version:

```bash
VERSION="$(node -p "require('./package.json').version")"
RELEASE_DIRECTORY=/tmp/whoisleuth-cli-release
node tools/published-cli-check.mts "$VERSION" \
  --candidate-report "$RELEASE_DIRECTORY/cli-package-report.json" \
  --candidate-archive "$RELEASE_DIRECTORY/whoisleuth-cli-$VERSION.tgz" \
  --installed-dependencies "$RELEASE_DIRECTORY/installed-dependencies.json" --offline
```

This bounded local check binds the selected archive bytes, report and recorded
installed dependency graph to one candidate identity. It does not rerun an
advisory audit, certify historical check results, contact a registry or publish
anything. The release workflow runs it before upload and after download using
the exact reviewed source. Retained files can supply the explicit paths for
later post-publication verification after workflow artefact expiry. If no exact
copy remains, assemble and review a fresh candidate instead of reconstructing
the prior archive. Publishing durable release assets or changing repository
permissions requires separate approval; this workflow does neither.

Review schema compatibility whenever a release changes persisted or exported
evidence:

```bash
npm run schema:inventory
```

This gate also reconciles the bounded production-source scan with canonical
owners, intentional multi-profile contracts, and the finite non-schema or
nested-identifier classifications. A new local schema-like identifier cannot
remain outside the compatibility decision simply because it was added outside
the CLI or maintainer-tool directories.

Stored data, requests and replies, and exported files each have their own version.
Before a release changes any of them:

- **Raise only the version that changed.** A change to storage alone leaves the public
  version, its replies and its tokens as they are. Never derive one version from
  another.
- **Keep the 3.0 fixtures.** Do not rewrite a recorded input, reply, token or export
  from current code to make a check pass. If current code no longer matches one, add a
  new version with its own fixture and keep reading the old one.
- **Check behaviour, not only shape.** Read each fixture with the new release, change
  it, then read back what was saved.
- **Check mixed releases.** Try an earlier page or client with the new host, and the
  new one with an earlier host. Each pair must work or refuse before anything is
  saved.
- **Check meaning.** The same field must still say the same thing. A new limit on a
  value, such as a time that is only a time of receipt or a source that was only
  partly read, needs a version that can name it. Until then, withhold the value.
- **Lose nothing silently.** Refuse data that a version cannot represent, before
  saving it. Never drop, shorten or reinterpret it to make it fit.

Then run the complete verification sequence from the
[getting-started guide](getting-started.md#verification). Record exact checks
and totals in the commit and pull-request evidence.

## Merge, tag, and roll back

### Fictional feature walkthroughs

Release notes can link to an existing fictional example and its isolated practice:

| Example | Reading view | Interactive practice |
| --- | --- | --- |
| Conflicting source accounts | `/examples#source-disagreement` | `/demo?practice=contradictory-sources#case-practice` |
| Separate page and advertisement outcomes | `/examples#separate-response-scopes` | `/demo?practice=credential-form#case-practice` |
| Related hosts with different affected identities | `/examples#related-hosts` | `/demo?practice=related-hosts#case-practice` |
| A requested handoff amendment | `/examples#amended-handoff` | `/demo?practice=requested-amendment#case-practice` |

Use a public link only after the corresponding website revision is deployed,
and describe the feature's actual availability in that release and deployment
mode. These links identify fixed examples, not real targets or saved Cases.
Opening them performs no collection, submission or publication. A subsequent
tour choice cannot replace an open practice's drafts without confirmation;
an unavailable scenario is labelled rather than treated as an available feature.

### Accepted revision and rollback

Merge releases through a reviewed pull request after protected-branch checks
pass. Do not tag an unverified feature-branch commit. Once the protected
`main` commit and its production deployment are verified, create the matching
`v<version>` tag on that exact commit.

Tagging, publishing, and deployment remain deliberate operator actions. No
release command in this repository performs them automatically.

Before tagging, retain:

- the verified commit and deployment identifier;
- the previous verified version;
- schema and migration consequences;
- each deprecation, removal and [safety exception](#exception-for-safety-and-data-integrity)
  in the CLI, with its approval;
- any required environment or deployment change; and
- the rollback target and post-rollback data compatibility.

Rollback should select a previously verified deployment or tag. Do not restore
an older application over newer persisted data unless its readers explicitly
support those schema versions. If compatibility is uncertain, stop writes,
export or back up the current local and hosted state, and resolve the migration
path before rollback.

### Upgrade from 2.14 to 3.0

Release 3.0 changes how a page sends hosted monitoring changes, and how one CLI
command treats a saved workflow. It needs no new environment setting, permission
or encryption key.

Release 3.0 reads the data below as 2.14 saved it, but 2.14 cannot read it once 3.0
has rewritten it. If you may need to go back, make these copies first:

| Data | When 3.0 rewrites it | Copy to keep |
| --- | --- | --- |
| Hosted monitoring state, now version 2 | At the first hosted change or scheduled check | The encrypted object, with its key and namespace. On a single host, copy the state directory after stopping the web process and the timers. |
| Each browser or local application workspace, because Watchlists are now version 9 | When you choose **Convert and open** in the review that 3.0 shows first | A workspace backup made in 2.14, or the backup for 2.14 that the review offers, with the original files or evidence packages. For the local application, a copy of the workspace folder made while it is stopped. |
| `monitor-tick` state file, now version 2 | When the next cycle or review is saved | The file, and the plan with its version 7 Watchlists |

Release 3.0 does not convert a workspace by opening or unlocking it. It first shows
[what changes and how to keep a way back](browser-local-data.md#review-before-an-earlier-workspace-is-converted),
and writes nothing until you choose **Convert and open**. Every default, named and
encrypted workspace in every browser has its own review. After the conversion,
2.14 refuses to open that workspace, including its Cases and other saved work, but
deletes nothing. A Watchlist export holds only the Watchlists, and a backup made
after the conversion already uses the new format.

Until it is converted, a workspace cannot be used in 3.0. **Leave unchanged** keeps
it for 2.14, for example while you make a backup there. A workspace without saved
records, or already in the current formats, opens directly.

**Update legacy rollback copy**, under the workspace backup options, cannot
downgrade data. It writes the current formats to local storage again, including
Watchlist version 9, and replaces the older copy there. Use it only to return to a
build that reads those formats, never in place of a backup made before the upgrade.

To upgrade:

1. Copy the hosted state and the `monitor-tick` state file before you deploy 3.0.
   Back up important workspaces in 2.14 as well. The review in 3.0 can still
   prepare a backup for 2.14, but unfinished Case drafts, evidence-first Cases and
   certificate-search history are in neither backup. Save or download those first.
2. Deploy the site and its functions from the same build. On a single host, stop
   the web process and the timers, replace the build, then start both.
3. Reload every open page. A 2.14 page cannot change hosted watchlists on 3.0. Its
   request is refused before anything is saved, and it is told to reload. Until
   then, its Refresh button reports only an invalid response. After reloading, the
   review appears for each workspace that has not been converted.
4. Update any other client of `/api/scheduled-monitor` to send the
   [current command form](operations.md#optional-hosted-monitoring). Each deletion, and
   each update that replaces a watchlist's `entry`, must also return the watchlist's
   [`contentToken`](operations.md#content-tokens) as `expectedContent`. Without it the
   change is refused and nothing is saved. An update of only the name, interval or
   enabled state may omit it.
5. Update the CLI together with the site. In 2.14, `monitor-tick` exits `3` for a plan
   that holds a version 9 Watchlist, whatever the version of its state file. With a
   plan that it can read, it exits `2` for a version 2 state file.
6. Check your scripts. `whoisleuth doctor --upgrade-from 2.14.0` lists the
   confirmed changes that affect scripts, with an offline example of each. See
   [Check scripts after an upgrade](cli.md#check-scripts-after-an-upgrade). Two of
   them are easy to miss:
   - `workflow-run` with `--output <file> --force` but no `--json` now exits `2`
     and leaves the file alone when it holds a saved workflow. Release 2.14
     replaced it with a text report. Add `--json` to keep a file that can be
     resumed, or write the text report to another file.
   - The nameserver review from `review-evidence` is now version 2. It adds what
     the names share, and reports the addresses of a partial observation as
     `unknown` instead of `ready`. Its input is still version 1 and its exit codes
     are unchanged. Update a reader that accepts only version 1.

To return to 2.14:

1. Stop hosted writes: set `WHOISLEUTH_SCHEDULED_MONITORING=0` and redeploy. On a
   single host, stop the web process and the timers.
2. Restore the copied hosted state, or choose an unused namespace and schedule the
   watchlists again. Without either, 2.14 reports hosted monitoring as unavailable
   and leaves the newer state as it is. Checks and reviews made in 3.0 are not in
   the earlier copy.
3. Deploy 2.14 with its original key, then enable monitoring again.
4. Reload every open page. A 3.0 page cannot change hosted watchlists on 2.14. The
   request is refused before anything is saved, and the page asks for a reload.
5. A workspace that was left unchanged opens in 2.14 as before. For each browser
   workspace that was converted, import its backup for 2.14 into an empty workspace
   in a separate browser profile. 2.14 refuses the converted workspace even if
   nothing was edited in it. The converted workspace stays in the original profile,
   where 3.0 can still open it. Work done in 3.0 is not in the backup. For the local
   application, open the copied folder instead.
6. Use the copied `monitor-tick` state file and plan with the 2.14 CLI.
