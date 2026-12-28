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

Ordinary contribution checks use `npm run version:check`: manifest versions must
agree, and compatibility is checked against the latest reachable public release,
including a tag matching the current version. Dependency and application changes
can be reviewed together before choosing the next release number. This does not
permit republishing changed bytes under an existing version.

`release:check` is the stricter, offline, read-only release gate. It verifies that:

- `package.json`, `package-lock.json`, and the lockfile root package agree;
- the version is a valid semantic version without an in-manifest `v` prefix;
- the package remains private so npm cannot publish it accidentally; and
- the corresponding tag name would be `v<version>`; and
- an existing local tag with that name does not identify different application,
  CLI, runtime, packaged-support, dependency, build or deployment inputs.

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
CLI candidate assembly enforces strict source identity directly, even when called
without the release workflow. Private package checks remain available during
contribution work.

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

An explicitly approved release candidate can be assembled outside the working
tree without performing a registry action:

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
- any required environment or deployment change; and
- the rollback target and post-rollback data compatibility.

Rollback should select a previously verified deployment or tag. Do not restore
an older application over newer persisted data unless its readers explicitly
support those schema versions. If compatibility is uncertain, stop writes,
export or back up the current local and hosted state, and resolve the migration
path before rollback.
