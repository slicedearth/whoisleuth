# Retained source maintenance

The website and CLI ship reviewed fallback projections. An opted-in deployment
can refresh known-exploited vulnerability data independently of
the application release. Dependency updates do not refresh these projections.

## Check

```bash
npm run sources:health
npm run sources:drift -- --live --json
npm run registry:drift -- --json
npm run registrar:standing:check -- --json
npm run registrar:routes:review
npm run registry:fixtures -- --json
```

`sources:health` and `registrar:routes:review` read local assets only. When a
retained source needs a check that makes requests, `sources:health` labels it as
live, names its sources and lists an offline check first. The three
live source/registry checks make bounded requests to fixed public source endpoints; they do not collect
investigation targets or write files. `registry:fixtures` checks local fixture
identity and review dates.

When ranking gaps, supply one per-registry monthly transactions report. The
coverage share describes the accepted rows only; missing counts are omitted,
duplicate sponsor IDs are refused and registry-sponsored rows are not ranked as
registrar gaps.

The weekly **Source and registry drift audit** notes verified routine
known-exploited catalogue updates in the job summary without failing that
job. It compares the bundled data, not the deployment. Removals, rollback,
inconsistent provenance, overdue publisher data and unavailable sources still
require attention. Missing or malformed reports cannot pass the audit, even if
the check commands exit successfully. Review reports are retained for seven
days. The job does not open pull requests, change pins or publish data.
Ordinary pull-request checks stay fixture-based.
For `sources:drift`, exit 0 means compared sources match, 1 means drift/review is
due, and 2 means at least one comparison is inconclusive. Inspect individual
rows: an unavailable source is not an empty catalogue.

The live comparisons cover KEV, browser-library advisories, official AWS and
Google Cloud ranges, the retained edge list, both official Cloudflare range lists,
the latest Unicode confusables release and RDAP extensions. Unrelated changes elsewhere in an
upstream repository do not require a new pin.

The SSLBL check is local. The [publisher retired the feed](https://abuse.ch/blog/sslbl-is-being-retired/)
and stopped adding certificates on 3 December 2026. The archive keeps the
11,413 fingerprints published on 2 December. A passing check verifies the
original publication and membership digests, not freshness. A match is
historical context only. A miss is inconclusive.

To check and prepare routine KEV updates in one pass, use
`npm run sources:drift -- --live --json --prepare-dir=/tmp/new-source-review`.
It creates a new directory and prepares a candidate from the exact response
already checked, with a separate digest receipt. It does not refetch, activate
or overwrite data. The usual drift exit codes still apply.

## Refresh a data edition without a build

First deploy a version with this feature and opt in using
`RETAINED_SOURCE_EDITIONS=1` in the production functions environment. This is
a one-time deployment change. Previews, local servers and default installations
do not read the store. Subsequent data and control changes do not require a
build, CLI release, separate service or public endpoint.

The production scheduled function runs daily at 03:17 UTC. It uses one fixed
publisher URL for known-exploited vulnerability data when configured for
automatic updates. Missing or held controls do not contact publishers. Failed
downloads, older or malformed editions and removals leave the last accepted
data in place. A repeated check cannot renew provenance. Existing `sslbl`
controls and stored editions are ignored, not deleted.
Registrar standing and infrastructure ranges can be checked on the same
schedule. A check can prepare a candidate, but cannot activate it. Registrar
checks compare the IANA ID catalogue and the current-year ICANN notice index.
Infrastructure checks use the official AWS and Google Cloud feeds and verify
both Cloudflare address families against the pinned edge list. A Cloudflare
mismatch requires a separately reviewed pin; it does not renew the old list.
The worker logs the outcome, known digest and check time; check time is not a
source timestamp.

Prepare reviewed files without writing into the checkout:

```bash
npm run sources:prepare -- kev /tmp/kev-edition.json /tmp/known-exploited.json
npm run sources:prepare -- registrar /tmp/registrar-edition.json /tmp/registrars.csv /tmp/notices.html '<observed-at-ISO>'
npm run sources:prepare -- infrastructure /tmp/infrastructure-edition.json --upstream '<reviewed-full-revision>'
```

Only `--upstream` makes requests, to the official cloud range feeds, pinned
edge list and official edge ranges. Infrastructure also accepts a reviewed
snapshot JSON instead. The tool does not overwrite files. Review the data and record the
printed `sha256:…` receipt separately. The digest identifies exact reviewed
bytes; it is not a publisher signature.

### Hosted controls

On the intended authenticated site, use the existing [Blob CLI commands](https://cli.netlify.com/commands/blobs/)
or hosting UI. Active source IDs are `kev`, `registrar` and `infrastructure`. Inspect
`state/<source>` first: `from` is its `current.digest`, or null if no edition is
active. Stage a candidate before writing a promotion control:

```bash
netlify blobs:set retained-source-editions-v1 candidate/registrar --input /tmp/registrar-edition.json
netlify blobs:set retained-source-editions-v1 control/registrar --input /tmp/registrar-control.json
```

| Version 1 control JSON | Effect |
| --- | --- |
| `{"version":1,"action":"automatic"}` | Check the KEV publisher on the next scheduled run. |
| `{"version":1,"action":"stage"}` | Check `registrar` or `infrastructure` and prepare a candidate under `staged/<source>`. Serving data stays unchanged. |
| `{"version":1,"action":"hold"}` | Pause refreshes; keep the active edition. |
| `{"version":1,"action":"promote","from":null,"digest":"sha256:…"}` | Activate a current candidate. Replace null with the active digest on later promotions. |
| `{"version":1,"action":"rollback","from":"sha256:…","digest":"sha256:…"}` | Restore the retained previous digest. Set `from` to null if bundled data is active. |
| `{"version":1,"action":"bundled","from":"sha256:…"}` | Return to bundled data; keep the active edition for rollback. |

Review a scheduled candidate's bytes from `staged/<source>` against the logged
`candidateDigest`. Promote that exact digest; a later check cannot substitute
different bytes. A scheduled check never overwrites `candidate/<source>`.
Scheduled checks compare removals and revisions with the last accepted
edition; a superseded staged copy cannot block a reviewed change.
Use full receipt digests. Do not write `state/`, `staged/` or `attempt/` keys manually.
Wait for each operation to finish before changing its control. The worker
rechecks the instruction and conditionally writes state. Read the outcome and
active digest back: uploading is not activation. Storage is limited to one
manual candidate, one scheduled candidate for each review source and two
activated editions per source. Keep reviewed copies separately
if longer rollback history is required.

Authenticated production Deep domain Lookups use fixed public edition keys.
Each worker caches the result for up to ten minutes. A brief transport outage
may reuse the last verified edition for up to one hour without changing its
dates; absent or invalid state uses the bundled fallback. Warm workers can
revalidate an unchanged edition without downloading it again when the store
confirms its strong version identifier. This does not renew the source dates.
Fast, Compact, Bulk, monitoring and IP/ASN lookups do not read this store.
Publisher and store requests do not include targets or investigation data. A
stale miss does not establish absence.

Scheduled refresh logs include a short reason for a held edition: for example,
publisher removals and their count, a revision or parse check that did not pass,
or an unverifiable stored edition. These are operator review signals, not
automatic promotion or rollback. Raw publisher data and error details are not logged.

The installed CLI also supports explicit, target-free scheduled checks via
[`whoisleuth sources sync`](cli.md#first-commands). It requires no site login,
worker configuration or CLI release for each subsequent data refresh.

Use one local KEV or registrar file with
`whoisleuth lookup example.test --deep --source-edition FILE --source-digest sha256:…`.
It verifies locally before collection and adds no requests. In the browser,
**Use a reviewed infrastructure edition** applies a verified local file to
the current campaign cohort review only. On a Netlify-hosted console,
**Load hosted edition** reads the active infrastructure edition from the same
site. It never reads a staged candidate or triggers a publisher check. If the
site is not opted in, or the edition is absent, stale or invalid, the review
keeps its current selection. Neither choice alters saved Cases, exported
cluster reviews or the bundled range catalogue.

## Refresh bundled fallback data or reviewed logic

1. Download the exact source outside the checkout. Record its public URL,
   revision, publication date, observation time and SHA-256. Check redistribution
   terms and review additions, removals and unexpected count changes.
2. Update the source's existing owner below. Regenerate outputs through that
   owner; do not hand-edit generated projections or historical fixtures.
3. Run the owner's check mode and affected tests. Review the complete diff and
   locally assembled CLI when shared runtime data changes. Runtime requests,
   evidence authority and stored-format support must remain unchanged.

| Source | Owner / refresh command |
| --- | --- |
| SSLBL (historical) | `npm run sslbl:status` verifies the frozen archive offline. Do not refresh it. |
| KEV | Pins in `tools/cisa-kev-catalog.mts`; `npm run catalog:kev -- --source /path/to/feed.json --write`, then `--check` |
| Browser-library advisories | Pins in `tools/retire-browser-catalog.mts`; `npm run catalog:retire -- --source /path/to/jsrepository.json --write`, then `--check`; expression qualification is mandatory |
| Infrastructure ranges | `npm run common-infrastructure:update -- --commit <reviewed-full-revision>` reads the official cloud publishers and pinned edge list; then `npm run common-infrastructure:check` |
| Unicode | Source policy in `lib/idn-confusable-policy.mts`; [projection and calibration](idn-confusables.md) |
| Registrars and notices | `npm run registrar:standing:update -- --iana-source /path/to/registrars.csv --icann-source /path/to/notices.html --observed-at <ISO-timestamp>`; then `npm run registrar:standing:check` |
| Registrar reporting routes | Reread each source page `npm run registrar:routes:review` lists as due, update the entry's review dates in `packages/investigation/registrar-reporting-routes.mts`, then `npm run registrar:routes:check`; add `--icann-report /path/to/monthly-report.csv` to rank uncatalogued registrars |
| Root zone, RDAP bootstrap and extensions | [Registry data contract](registry-data-contract.md); refresh the reviewed baseline and capability projections together |

The generated SSLBL module stores its fingerprints as fixed-width base64 of the
SHA-1 bytes to keep the CLI package within its source budget. It expands them
into the same snapshot shape, entry count and digests when it loads, and its
unit test requires the checked-in file to equal the generator's output for its
own entries.

RDAP capability interpretation lives in `lib/rdap-capabilities.mts`. Saved
Lookup evidence retains its review date and selects the corresponding semantic
catalogue epoch; future or unsupported review dates are rejected. A date-only
review updates the current review date, without copying a catalogue. A genuine
interpretation change adds an immutable epoch by extending the previous table.
Keep epochs required by supported saved-artefact versions, and verify historical
readers without regenerating their fixtures.

AWS and Google Cloud ranges are projected directly from their official feeds,
not delayed warning-list copies. Each source retains its publisher date, exact
URL and raw-response digest; the warning-list revision and licence refer only
to that separate input. Overlapping and adjacent service prefixes are compacted
without changing their address coverage or inferring a tenant or account.
A stale official feed is still excluded and an incomplete set cannot become a
scheduled candidate. Cloud publisher dates are not renewed by a successful
fetch. A fresh observation of both registrar publishers or the two official
Cloudflare range lists can be reviewed when the earlier observation ages out.

Cloudflare's publisher date can remain old while its complete ranges are
unchanged. The range owner verifies both official lists and records a separate,
digest-bound observation; it does not relabel publication time. Mismatch,
malformed data or an unavailable list prevents renewal. Its existing 30-day
review window remains separate from data changes.

A newer Unicode source is a review candidate, not an automatic upgrade. Retain
prior supported mappings, review new characters and run the labelled calibration
and candidate-volume checks before adopting its versioned projection.
