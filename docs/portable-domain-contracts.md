# Portable domain compatibility

Schema identity, versions, bounds, compatibility metadata, and lifecycle
relationships live in `packages/contracts/`. Parsing, normalisation, merging,
projection, canonicalisation, and integrity verification live in the matching
pure domain package. Browser storage, downloads, passphrase controls, terminal
formatting, filesystem access, and environment adapters remain outside those
packages.

Compatibility paths under `frontend/src/lib/analysis/` are exact re-export
facades. Browser callers keep the same exported values and functions, while CLI
and other non-frontend consumers import the dependency-neutral owner directly.
The architecture gate rejects any CLI dependency path into frontend source.

The generated [Case portability reference](case-contracts.md) and
`npm run schema:inventory` record current writers and supported public formats.
The sections below identify each family's runtime owner and data boundary.

## Registered families

### Investigation portability

`packages/contracts/investigation-portability.mts` owns the compatibility
descriptors, lifecycle contracts, and immutable fixtures. Runtime behaviour is
owned by `packages/investigation/`. The generated schema inventory reports the
exact tier and supported versions.

Investigation capsules retain the historical readers listed by
`npm run schema:inventory`. Each other investigation document
supports the exact versions recorded there.
Cryptographic-family and canonicalisation dispatch remain explicit; no current
writer regenerates a public historical fixture.

### Investigation projections

`packages/contracts/investigation-projections.mts` owns these descriptors and
their fixtures. Pure bounded projection and export behaviour lives in
`packages/investigation/`; frontend modules are compatibility facades only.
The generated inventory distinguishes deliberate exports from transient
projections without assigning the latter a migration lifecycle.

The parent-domain review is a deliberate source-neutral JSON export with a
512 KiB ceiling. It contains exact retained submitted-hostname observations,
canonical parent groups, attributable Case and snapshot provenance,
completeness, truncation, omissions, and limitations. Transient response-scope
selection, Case notes, tags, contacts, assertions, response actions, raw
payloads, credentials, and complete URLs are excluded. The ordinary Campaign
export and workspace archive do not embed this derived review.

### External-observation interchange

`packages/contracts/external-observation-interchange.mts` owns this family's
descriptors and immutable input and normalisation fixtures. Strict parsing,
bounded row conversion, source
attribution, completeness, limitations, and non-destructive Case merging are
owned by `packages/interchange/`.

Strict findings are written as version 5. Versions 4 and 5 are both readable,
and a version 4 document keeps its version when it is read. Fixed-column finding
rows and domain, DNS, and certificate observation rows are separate version 1
inputs that convert to version 5 findings.

One unversioned form is accepted: a plain JSON array of the rows used by
`whoisleuth.external-finding-rows`. It is converted in the same way, under the
source name `External findings` because an array names no source. The three
observation-row formats have no array form. Earlier findings versions, and
future or unsupported versions of any of these documents, are rejected before
conversion or merge.

### Offline comparison

`packages/contracts/offline-comparison.mts` owns the comparison descriptors and
fixtures. Comparison behaviour is owned by `packages/comparison/`.

CLI page-comparison and comparison-ledger documents are published output only.
The generated inventory records their current writers without creating
historical readers. Page, technology, TLS,
favicon, Bulk, and retained-relationship comparisons preserve partial and
unavailable states instead of inferring equality, removal, safety, ownership,
or coordination.

### Workspace archive section

`packages/contracts/case-portability.mts` owns ordinary and encrypted workspace
archive contracts and the version-1 workspace-settings section. The lifecycle
fixtures and consumer checks in `case-portability-lifecycle.mts` are not
needed to read or write an archive. Pure archive composition, parsing,
preview, checksum validation, and injected-Web-Crypto envelope behaviour live
in `packages/workspace/`. Browser storage, download, and passphrase UI remain
adapters. Current writers and supported public archive versions are listed in
the [Case portability reference](case-contracts.md). Unsupported archives fail
explicitly without mutation.

### Domain controls

Domain-control manifests and reviews are owned by
`packages/contracts/domain-control-*.mts`, with record normalisation in
`packages/evidence/domain-control-runtime.mts`. Current manifests retain
explicit record expectations and complete sets of up to 64 records per field.
CLI reviews and monitor checkpoints separate each source’s observation time
from capture and report time. The public manifest and checkpoint readers
preserve their original formats; a historical run timestamp is not substituted
for an unknown source time.

## Meaning of released evidence

A later version must read a released file with the same meaning, not only the
same shape. `test/fixtures/evidence-release-3.0.0/` holds six small files in the
3.0.0 formats: a saved Lookup, a Lookup export, a Case export, Bulk sessions,
Watchlists and a workspace backup. Their domains and addresses are reserved ones.
[One test](../test/evidence-release-semantics.test.mts) puts them through the
current readers, then through saving, exporting, importing, restoring, handing
Bulk rows to Monitor and the next Monitor check. Its expected answers were worked
out by hand. They keep these facts apart:

- when a source was observed, when its answer was only received, and no known time;
- which source gave each value, and which source gave an earlier one;
- complete, partial and failed collection;
- found, absent and unknown answers;
- each earlier decision and the evidence it cited; and
- a score of 0, a withheld score, and the model that gave a score.

Before a release, this test must pass with every earlier release's files and
digests unchanged. Do not write those files again with a current writer. An
expected answer changes only when a release deliberately reads that evidence
differently, and its release notes must say so. When a release changes a format or
adds a fact, add a folder of files for that release beside the others.

## Compatibility and privacy bounds

Compatibility fixtures bind exact bytes and SHA-256 digests.
Unsupported future portable formats fail before partial parsing or merge, and
output-only history gains no writer. These domain modules perform no storage
or network operations. Raw registry payloads, expanded
contacts, credentials, cookies, and query-bearing URLs remain excluded.
