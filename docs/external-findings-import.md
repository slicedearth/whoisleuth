# External findings and intelligence import

The Cases view can import a deliberately small JSON document containing findings
collected outside WHOISleuth. The import is local-only and inert: WHOISleuth
validates and previews the complete document before it can add evidence pins to
browser-local cases.

The same control accepts bounded STIX 2.1 bundles and MISP event JSON. These
formats follow a stricter merge path: supported claims can be added only to an
existing case selected by the analyst. They become separately labelled case
assertions rather than collected evidence, and the importer never creates a
case, starts a lookup, enriches an entity, changes a score, publishes an event,
or enables MISP correlation or IDS use.

An imported finding is not treated as evidence collected by the current
WHOISleuth session. Its source class, observation time, completeness, and
limitations remain attached to a separately labelled evidence pin. WHOISleuth does not independently verify the finding,
change the case's analyst status or disposition, fetch a reference, execute
content, contact a provider, or submit a report.

In the preview, **Explain a field** separates accepted values from the proposed
Case projection. For a directly selected findings JSON document or fixed-column
CSV, **Show in selected original** also shows the exact string token or cell,
decoded value and UTF-16 location. CSV record/column identities include blank
records; quoted delimiters and doubled quotes remain visible. Generated source
labels and evidence classes have no CSV cell. A separate SHA-256 identifies the selected file
bytes; it is not the retained finding-content digest or proof of source accuracy.
Duplicate normalised findings have ambiguous original locations, and unsupported
conversions do not invent one. Original text and file identity stay in temporary
preview memory, not Cases, reports or exports. Closing or replacing the preview,
cancelling, navigating away or completing import clears that context. Copying is
deliberate and leaves the selected value on the device clipboard.

For WACZ, **Show selected archive provenance** links an accepted finding to the
selected package digest, verified resource path/digest and framed WARC record.
Record numbers refer to the combined WARC stream. Byte ranges refer to the
expanded member, not ZIP offsets or an individual summary field. Multiple origins
remain listed; a record spanning members receives no invented member location.
This temporary view adds no raw URLs, headers or bodies and no saved/exported
fields. The existing WACZ package digest remains a source reference in imported
evidence; member paths, member digests and record locations are preview-only.
A generated archive summary has no single original scalar location.

## Existing reconnaissance results

Select a dnsx or httpx producer before choosing a `.jsonl` or `.ndjson` file.
The same offline conversion is available in the CLI:

```bash
whoisleuth map-observations dns-results.jsonl --input-format dnsx-jsonl --json --output findings.json
whoisleuth map-observations http-results.jsonl --input-format httpx-jsonl --json --output findings.json
```

Inputs are limited to 384 KiB, 500 rows and 64 KiB per row. Each accepted row
needs an exact hostname and explicit timestamp. Hostnames are not collapsed to
their parent domain; collection completeness remains unknown. DNS answer values
and HTTP status/title/server metadata are retained, not raw response bodies,
headers, query-bearing URLs or local paths. Missing answers do not establish
removal. A failed HTTP observation remains partial.

The preview reports excluded rows and retained-limit omissions. CLI conversion
returns exit 4 for either and keeps notices on stderr, with valid findings JSON
on stdout. A `sha256-jsonl-row` reference identifies the complete original row
text, excluding its line ending. Keep the original file; converted fields have
no invented original-file locations. No DNS query or HTTP request is repeated.

## Current and historical schemas

The current writer emits version 5. The reader supports versions 4 and 5.
The version 4 example below remains supported historical input:

```json
{
  "schema": "whoisleuth.external-findings",
  "schemaVersion": 4,
  "source": {
    "name": "Local analyst export",
    "reference": "offline review",
    "collectedAt": "2026-07-28T01:00:00.000Z"
  },
  "findings": [
    {
      "domain": "review-target.invalid",
      "category": "page",
      "evidenceClass": "provider_report",
      "summary": "A credential form was reported in a retained external observation.",
      "observedAt": "2026-07-28T00:45:00.000Z",
      "completeness": "partial",
      "limitations": [
        "Rendered behaviour was not retained."
      ],
      "reference": "finding-17"
    }
  ]
}
```

The root object accepts only `schema`, `schemaVersion`, `source`, and
`findings`. The source accepts only:

- `name`: required text, at most 80 characters;
- `reference`: optional text, at most 500 characters;
- `collectedAt`: optional date and time.

Each finding accepts only:

- `domain`: a required canonicalisable domain;
- `category`: `certificate`, `dns`, `http`, `malware`, `other`, `page`,
  `registration`, or `reputation`;
- `evidenceClass`: `deployment_observation` when the named source made the
  observation itself, or `provider_report` when the source reported it from a
  separate dataset;
- `summary`: required text, at most 900 characters;
- `observedAt`: a required date and time;
- `completeness`: `complete`, `inconclusive`, `partial`, or `unknown`;
- `limitations`: up to eight text entries of at most 240 characters each;
- `reference`: optional text, at most 500 characters;
- `structuredObservation`: optional strict metadata retained only for the
  documented domain, DNS, and certificate row converters;
- `infrastructureObservation`: version 5 only; a validated version 1 infrastructure
  snapshot retaining exact query/owner names, per-fact observation times, source
  roles, selection scope and coverage. Its container time does not establish a
  later observation, and incomplete NS answers do not establish a complete set.

Additional properties, unsupported categories or completeness states, invalid
domains or dates, control characters, empty findings, and future schema
versions reject the whole document.

Only versions 4 and 5 are readable. Earlier findings versions and unreleased checkpoints are unsupported and
never reclassified as first-party observations. Analyst hypotheses and
conclusions do not belong in this findings schema; use the separate Case
assertion review so claims never become observed evidence.

## Documented observation-row converters

Three neutral version-1 row formats can be converted locally into the strict
findings schema. Each root uses `schemaVersion: 1`, an optional bounded
`source.name`, and an `observations` array:

| Schema | Required row fields | Result |
| --- | --- | --- |
| `whoisleuth.domain-observation-rows` | `domain`, `source`, `status`, `observedAt` | Registration-category finding |
| `whoisleuth.dns-observation-rows` | `domain`, supported `type`, `value`, `observedAt` | DNS-category finding |
| `whoisleuth.certificate-observation-rows` | `domain`, 64-character `fingerprintSha256`, `observedAt` | Certificate-category finding |

Rows can additionally supply a supported `completeness` state and a bounded
`reference`. Certificate rows can include a bounded issuer and `notAfter`
timestamp. Supported DNS types are A, AAAA, CAA, CNAME, DS, MX, NS, SOA, SVCB,
HTTPS, and TXT. Conversion inspects at most 400 rows, retains at most 100
strict findings, and reports accepted, rejected, duplicate, and truncated
counts before import. Exclusions identify only the row number and a fixed
reason, not rejected values. The converter does not autodetect arbitrary
third-party files, fetch records, or treat imported values as independently
verified observations.

Converted rows retain their source schema, version, field, and bounded value
on the case evidence pin, and add a source-qualified case sighting at the
original observation time. Valid A, AAAA, NS, CNAME, MX, and certificate
fingerprint values can therefore appear as direct, imported edges in the
local asset graph. Other supported record types remain typed observations
without an invented relationship. The original narrative pin remains visible
for review, and every projected edge says that this browser session did not
independently collect the observation.

Version 4 can additionally retain an all-or-nothing certificate-event metadata
record produced by `ct-intake`: a deterministic event id, bounded log id,
certificate SHA-256 digest, optional issuer and expiry, original DNS-name count,
and a completeness flag for the retained name set. The digest must match the
structured observation value, non-certificate observations cannot carry the
metadata, and older documents cannot smuggle the newer fields. Cases retain
the metadata only on typed certificate pins. The Brands page can replay those
retained events against reviewed issuer and SAN expectations without another
request. Partial or omitted name sets remain indeterminate, and certificate
digests are never compared with expected public-key digests.

`ct-intake` and `map-observations` reserve limitation entries for provenance
and exact omission counts. If supplied qualifications no longer fit, the
output states how many were omitted; review the original input for them.

## Sanitised capture artefact manifest

`whoisleuth.web-capture-manifest` versions 2 and 3 import reviewed metadata for a
sanitised screenshot and optional DOM digest without importing either
artefact's bytes. Each capture declares a domain, capture time, completeness,
optional page title and final HTTP(S) origin, up to 30 request domains, up to 20
technology labels, limitations, and one or two artefact metadata records.

Version 3 also carries bounded page observations: navigation/script/frame
response origins, script hashes, policy and integrity-attribute presence,
default form destinations, password-field counts, requested-action wording
categories and blocked Clipboard API attempt counts. The preview and comparison
show these records; Case findings retain their counts and wording categories.
Choose explicit manifest retention to preserve the full observation set. Version
2 has no equivalent records and remains unknown, not empty.

A screenshot record contains a plain file name, PNG, JPEG, or WebP MIME type,
SHA-256 digest, declared byte size up to 10 MiB, and dimensions up to
10,000 by 10,000. It can additionally carry one 16-character screenshot
perceptual dHash produced by the optional local capture package. A DOM-digest record contains a plain file name,
`application/json` MIME type, SHA-256 digest, and declared byte size up to
1 MiB. The importer does not read or verify referenced files. It rejects
embedded bytes, archive or decompression fields, path separators, parent-path
names, URL credentials, paths, queries, fragments, duplicate artefact kinds,
unsupported MIME types, and arbitrary fields. The resulting case finding says
that the metadata was imported and unverified.

## Portable WARC and WACZ response evidence

The Cases importer accepts a strict uncompressed `.warc` file as a separate
local-only path. It parses at most 8 MiB, 100 records, and 1 MiB per record
(including HTTP headers and body), then retains at most 25 supported HTML
response findings. Request records,
cookie or authorisation material, downloads, compressed response bodies,
non-HTML content, invalid or credentialed target URLs, excessive HTML, and
mismatched supported record digests are excluded. The importer never executes
page content or makes a request.
Each header block is limited to 64 KiB. Repeatable headers and folded whitespace
are supported; malformed HTTP records are excluded individually. Invalid WARC
framing or conflicting record lengths reject the archive because record
boundaries cannot be trusted.

Final validation permits at most 20 distinct findings for any one hostname.
An archive exceeding that per-host limit is rejected as a whole; it is not
silently reduced to 20. Exact duplicates are removed during final validation.
The 25-response archive bound is applied before that deduplication, so repeated
records can consume candidate slots. The same rules apply to WARC resources
inside WACZ packages.

For each retained response, the importer keeps only the normalised domain,
HTTP(S) origin, bounded title, response status, WARC observation time,
completeness, fixed limitations, and whole-archive SHA-256 digest. Supported
SHA-1 and SHA-256 `WARC-Block-Digest` values are checked locally. A missing or
unsupported record digest leaves the finding partial; a mismatched supported
digest excludes the response. Paths, queries, fragments, headers, request
bodies, response bodies, and archive bytes are not retained.

A bounded decimal HTTP `Content-Length` that differs from a nonempty,
unencoded retained body adds a fixed caveat and leaves the finding partial,
even when its block digest matches. This qualifies record consistency, not
the cause of the difference or proof of source truncation. Empty responses,
bodyless statuses and transfer-encoded responses are not compared this way;
the importer does not reconstruct the request method. Outer
[WARC framing](https://iipc.github.io/warc-specifications/specifications/warc-format/warc-1.1/)
remains independent of [HTTP representation length](https://www.rfc-editor.org/rfc/rfc9110.html#section-8.6).

The same control accepts a bounded `.wacz` package conforming to the supported
WACZ 1.x data-package structure. The package is processed locally and is never
replayed. WHOISleuth requires a root `datapackage.json`, one to eight declared
`.warc` or `.warc.gz` resources under `archive/`, safe unique ZIP paths,
supported ZIP compression, declared byte lengths, and SHA-256 resource
digests. If `datapackage-digest.json` is present, its SHA-256 digest must match
the manifest. The optional absence of that file is retained as a limitation.
Selected ZIP entries, aggregate decompressed WARC bytes, gzip expansion, entry
count, manifest size, and declared package bytes are bounded before the
existing WARC privacy filter runs. Indexes, page lists, screenshots, custom
files, and descriptive package fields are not imported.
Each GZIP member's CRC32 and expanded size are checked before its evidence is
accepted. These detect corruption, not the authenticity of the source.

## Bounds and merge behaviour

- Maximum JSON or CSV file size: 384 KiB.
- Maximum WARC or WACZ file size: 8 MiB.
- Maximum WACZ ZIP entries: 128, including ignored entries.
- Maximum selected WACZ WARC resources: 8.
- Maximum aggregate expanded WARC bytes from a WACZ: 8 MiB.
- Maximum findings: 100.
- Maximum distinct domains: 25.
- Maximum findings per domain: 20.
- All accepted findings and diagnostics are available through the paged preview.
  The review shows the actual retained observation hostname, completeness and
  storage-truncation state, with a disclosure of the retained evidence caveats.

Applying a validated preview creates a missing case or adds evidence pins to an
existing one in a single browser-storage update. Existing status, disposition,
notes, assertions, decisions, actions, and evidence remain intact. Reimporting
the same normalised finding from the same named source skips the duplicate.
Normal case-storage limits still apply, including bounded evidence history and
quota-aware pruning.

Imported summaries, references, and limitations become browser-local case data.
They are therefore included in deliberate case or workspace exports. Avoid
including raw provider payloads, expanded registration contacts, credentials,
tokens, or unnecessary URL paths and query strings.

## STIX 2.1 and MISP preview

The local file is limited to 512 KiB, 500 STIX objects or MISP attributes, a
maximum nesting depth of 12, and 8,000 traversed JSON nodes. At most 100
normalised claims are retained in a preview. The preview reports accepted
claims, exact duplicates, conflicting external identifiers, unsupported or
malformed exclusions, and whether a bound truncated the result before an
analyst can select an existing case and merge.

The supported entity subset is:

- STIX `domain-name`, `url`, `ipv4-addr`, `ipv6-addr`,
  `autonomous-system`, and `x509-certificate` objects;
- simple exact-match STIX Indicators for those same entity types;
- MISP `domain`, `hostname`, `url`, `ip-src`, `ip-dst`, `AS`, and
  `x509-fingerprint-sha256` attributes.

Complex STIX patterns, unsupported object and attribute types, deleted MISP
attributes, malformed entity values, and STIX objects outside version 2.1 are
not reinterpreted. Unsupported values are not copied into the exclusions list.

Supported whole-object STIX TLP markings accompany the retained claim. If a
claim has field-level markings, its marking definitions cannot be resolved to
supported TLP labels, or its marking list exceeds the retained bound, the claim
stays out of the Case. An unmarked copy in the same bundle cannot override this.
Marked context objects do not supply retained publisher names or observation
times. Keep the original file for any review that needs those fields.

Only the latest revision of each STIX object, by `modified`, is used. Earlier
revisions are listed as superseded. Two revisions with the same latest time that
differ in content (not just key order) are refused together, as are copies that
mix versioned and unversioned records. Copies that explicitly name different
creators or creation times do not establish a single version chain or a
withdrawal. If any qualifying copy in a consistent chain is withdrawn
(`revoked`), no copy of that ID is imported: revocation is permanent, and a later
version cannot reinstate it. An Indicator whose `valid_until` has passed is listed
as an exclusion, and validity is checked again when you save, so an older preview
cannot add a claim that has since expired. A withdrawn observed-data record does not
date an observable. **Review reported withdrawals** finds retained Case
assertions for the same source format and identifier, including deleted MISP
attributes. Choose a matching Case to inspect its linked pins and decisions
that cite those pins. Select earlier packet copies to check which linked pin
IDs appear in a verified copy; missing copies or receipts remain unknown. A
shared pin does not establish that a decision depended on the assertion, and
matching an identifier does not authenticate the source. No earlier record is
changed. A withdrawn Indicator need not
have an importable pattern. An ordinary observable is not versioned: a withdrawal
on it needs a producer reference, a creation time and a later modification time.
Name-based observable IDs do not disclose their namespace. The import can review
these observations but does not apply withdrawals to them, even if a producer
used a private namespace. A bare flag or a mismatched object type cannot
withdraw a valid copy.

Before merging selected claims, open **Check selected claims against saved
Cases** for exact hostname and certificate-fingerprint matches. An input
hostname, an observed hostname and an earlier imported claim are shown as
different sources. The same source file or publisher record does not count as
another imported match. The review stays in memory and never changes a Case,
adds an observation, fetches a target or establishes corroboration.

For every merged assertion, WHOISleuth stores the normalised entity, source-file
SHA-256 digest, format, source name, publisher when declared, external
identifier, external timestamps, confidence when declared, labels, and
markings. From Case schema 24, an Indicator's `valid_from` and `valid_until`
are kept as the publisher's validity window. The Case shows when that window
starts, ends or has ended; an ended window does not close, remove or re-score
the assertion. The source digest identifies the exact local file used for the
review; it is not a signature or proof that the publisher created the file.
Repeated merges from the same normalised source claim are idempotent.

The MISP preview can also show declared false-positive and expiry sightings for
supported attributes, with the source organisation and time when available.
A report belongs to the attribute its `attribute_uuid` names, or to the
attribute it is nested under when it names none; a nested report that names
something else belongs to neither. The report's own `uuid` is never used as a
reference. Reports are not imported or used to change a claim's status or
score, except that an expiration time is the claim's stated expiry: an
attribute that has expired, or whose expiration has no usable time, is not
imported, and a future time is kept with the claim and checked again on save.

Imported claims use the `unknown` assertion class because the file is an
external assertion, not a WHOISleuth observation or an analyst-verified fact.
Open the owning case to review provenance and decide whether later independent
collection supports, contradicts, or leaves the claim unresolved.
