# WHOISleuth CLI reference

The WHOISleuth CLI runs locally. Installed `whoisleuth <command> --help`,
`whoisleuth commands` and `whoisleuth manual` are the exact grammar, option and
command authorities for that installed version. The public
[CLI reference](https://www.whoisleuth.com/cli/commands) provides a searchable view generated
from the same registry.

This page records the common interfaces and the boundaries that matter across
commands. The generated [privacy/data-flow catalogue](https://github.com/slicedearth/whoisleuth/blob/main/docs/privacy-data-flow-catalogue.md)
contains the exhaustive recipient, retention and export metadata.

For an explicitly selected local IP-location database, see the
[MMDB query and compatibility guide](cli.md#local-ip-location-database-review).
Current reviews retain exact-byte identity and intrinsic metadata, and require
an analyst-justified freshness policy. No database is downloaded or updated.

The [offline review guide](cli.md#offline-certificate-log-and-timestamp-proofs)
also documents certificate-log inclusion, timestamp tokens, selected warning
data and monitoring workload previews. Proof checks stay separate; incomplete
verification or stale/undated selected warning data returns 4 under
`--strict-exit`. Workload preview does not schedule collection.

## Installation

Use the [installation guide](cli.md#installation) for runtime requirements,
installation and updates. The CLI runs locally without a hosted account.

## Find and inspect commands

```bash
whoisleuth --help
whoisleuth commands --common
whoisleuth commands --group investigate --mode network
whoisleuth commands --find "compare saved lookups"
whoisleuth commands --find --browse --mode offline
whoisleuth lookup --help
whoisleuth lookup example.test --deep --plan --json
```

The command index groups work under Investigate, Respond, Assure and Utilities.
Filters combine by intersection. `--find` takes one argument of up to 160
characters with one to eight space-separated terms. Matching ignores case.
Terms starting with `--` match complete option names; other terms match parts
of the command name, group, summary, listed tasks, description, collection scope, format,
schema, artefact or option names. All terms must match. `commands --json`
emits the filtered versioned catalogue without reading evidence, repeating
search text or running the listed commands.

An eligible domain, reserved documentation domain, IP address or ASN can occupy
command position as Lookup shorthand. Use explicit `lookup` where input needs
supported URL-like normalisation. Credentials, paths, queries, fragments, ports
and unsupported special-use targets are rejected by the shorthand.

Explicit `lookup` normally uses only a pasted URL's hostname. Add
`--deep --exact-url` to collect that page's path and query instead of the
homepage; fragments are not sent. `--plan` discloses this scope without making
requests or copying the URL into the plan. Use stdin to keep a sensitive URL
out of shell history. Saved request provenance omits queries, but paths and
page-derived text still require review before sharing.

`registry-scaffold` has a separate fixture contract: its `--profile` selects one
fixed fixture profile and shared `--config` profiles are rejected. It produces
sanitised local fixture material and makes no registry request.

## Requests and authorisation

Offline commands read only supplied arguments, files, standard input and
installed catalogues. Networked commands contact the sources named by their
focused help; those sources can observe and rate-limit the operator's network
address. The CLI does not inherit hosted login, provider configuration or
hosted operation limits.

`lookup --plan` classifies a target and lists intended source families and
disclosures without collecting. Fast is the Lookup default. It can check DNS
delegation if RDAP provides no usable domain record. Deep adds the
applicable registration, DNS, HTTP, TLS, page, technology and network context.
Optional browser providers are not implicit CLI actions.

The [message-header review](cli.md#message-header-review) is offline and reports
publisher claims, not independent DNS or cryptographic validation.

For copied-content or credential-abuse review, keep the supplied reference,
candidate, form destination and deliberately observed navigation separately
attributed. A similar page without a logo or brand name can still merit manual
evidence review; correspondence does not establish authorship, rights authority
or maliciousness. Missing optional capture or comparison evidence does not
prevent ordinary case pins and conclusions. Installed command help remains the
authority for offline file inputs and explicit collection plans.

The [reporting guide](https://www.whoisleuth.com/resources/reporting-and-takedown-guidance)
uses the same reviewed official-route catalogue as the console for social
content, storefronts, app listings, hosted files/forms and advertising. Verify
the exact object, current route, reporter authority and disclosure before any
manual submission. Fraud, order complaints and rights notices are different
processes; search or app delisting is not source-content removal. Formal domain
disputes and copyright procedures have their own criteria, remedies and
jurisdiction-specific rules, not a universal waiting period. CLI preparation
does not submit a report or make a legal declaration. Preserve original delivery
references when preparing additional evidence, and recheck each response scope
independently rather than treating a closed ticket as remediation.

`dnssec-validate` and `mail-transport` are isolated authorised actions. Both
require a selected literal public resolver, a local trust-anchor document and
`--owned-or-authorized`; mail transport also requires `--active-probe`. Mail
transport handles at most three selected MX hosts sequentially, sends `EHLO`
and uses `STARTTLS` only when advertised. It does not send mail, authenticate,
test relay, enumerate recipients or retry automatically. DNSSEC, TLSA/DANE,
PKIX, STARTTLS and SMTP transport remain separate evidence states.
STARTTLS detection uses the full bounded reply. If the retained capability
inventory is shortened, the report remains partial and names the omission.

Review supplied root anchors against the [IANA trust-anchor files](https://www.iana.org/dnssec/files),
not a copied key tag: KSK-2024 (38696) has signed the root since 11 October 2026.
KSK-2017 (20326) remains published during the transition; its scheduled revocation
and removal are 11 January and 22 March 2027. These commands never fetch or
replace your selected anchors automatically.

The separate optional rendered-capture companion is distributed as a locally
assembled archive, not as part of the hosted application or main CLI, and is
not published to a package registry. Its sandboxed, bounded browser executes
remote page JavaScript only for an explicitly
authorised route set, and each admitted resource operator receives the exact
requested URL. Captures and screenshots remain local until the operator deletes
them.

## Files, output and automation

File inputs are bounded before parsing; directories, devices and named pipes are
refused. Output goes to the terminal unless a command supports `--output`.
Private output is written atomically and an existing path is refused unless
replacement is explicit. For `lookup`, `bulk`, `discover-scan` and `manual`,
`--recover-output` offers one interactive save after a file error without
running the command again. An alternative filename must be new, even with
`--force`. See [terminal recovery](cli.md#recover-a-failed-save).

`--` ends option processing. All later arguments are literal positional inputs,
including names such as `--help`. Use `./-evidence.json` for a hyphen-prefixed
filename when completing paths across shells. Options must precede `--`.

Terminal text is the default. JSON, JSONL, CSV, Markdown, HTML and domain-only
formats are available only where the installed command declares them.
Redirected and machine output contains no ANSI or progress text. In an
interactive terminal, set `WHOISLEUTH_NO_PROGRESS=1` to turn off the progress
line; results and diagnostics are unchanged. Diagnostics
and optional target-free `--events` output use standard error.
`bulk --jsonl --stream` writes records as targets settle, in completion order,
each with its input `index`; plain `--jsonl` keeps input order.

For `bulk` and `discover-scan`, `--csv-with-metadata` adds the source schema and
version, observation and report times, collection origin, scan mode, diagnostic
version and source-health states. Missing clocks remain `unknown`; a null
source state is unmeasured, not a negative result. `--csv` keeps the compact columns.

`--fail-on` and `--strict-exit` expose selected evidence states to automation
without changing the result document. Review focused help for the policies a
command supports.
Lookup, Bulk and Discover scan evaluate all collected and restored evidence,
not only the rows retained by a filter. `danger` uses the canonical Risk model;
select `--deep --brand-profile brand.json` for local reference comparisons, adding
`--brand-id <exact-profile-id>` for a multi-profile export. A match returns 4 and identifies model and evidence
quality on stderr. Missing/ineligible evidence is not zero risk and does not
implicitly select another failure policy. See the
[automation examples and limits](cli.md#formats-and-exit-behaviour).

### Exit codes

| Code | Meaning |
| ---: | --- |
| 0 | The command completed; individual sources can still be partial. |
| 2 | The command, option or input was invalid. |
| 3 | Collection, lookup or comparison failed. |
| 4 | The result was partial or a selected evidence policy was not met. |
| 70 | The CLI could not complete bootstrap. |
| 130 | The analyst cancelled; no partial final result was emitted. |
| 143 | SIGTERM stopped the process; no partial final result was emitted. |

## Portable documents and compatibility

Readers accept only their declared public and current versions. Unknown,
unreleased historical and future schemas fail before partial interpretation;
an invalid import is not treated as an empty document.

`inspect-archive` reads current workspace archive v10 and exact versions 5–9. It
reports section metadata and digest-only search results unless `--reveal` is
explicitly selected. Supply a hostname or IP address, not a URL, to
`--search`. An invalid target fails even without `--require-match`. A valid
search with no matches succeeds by default. Search skips known notes,
contact and raw-data fields.
Revealed values use the same canonical identity as the match. With
`--require-match`, a search stopped at a limit is inconclusive, not a
confirmed non-match. A mismatch against `--expect-content-digest` means the
archive content differs from the expected copy.

`export` reads supported saved Lookup versions 1–3 and writes current Lookup
evidence schema 33. Supported schemas 27–32 and exact v1 schema 26 remain
readable. Versions 27–33 exclude raw registration payloads, expanded
contacts, credentials, complete query-bearing URLs and provider payloads;
Schemas 28 and later also retain the bounded registrar-standing projection.
Schema 29 identifies the hostname used for DNS, TLS and web observations,
separately from the registrable domain used by registration sources. Older
evidence retains its original collection scope.
Schema 33 records a separate time check for registry RDAP, registrar RDAP
and WHOIS. A later export cannot restore a time rejected at collection,
even for a reply with no body. An older file can still be read when a
partial source and its diagnostic disagree about the observation time;
that time cannot establish when a change happened. If a valid source
time is ahead of the exporting device's clock, the report explains the
discrepancy without using that time to order observations. This applies
to saved Lookups as well as older responses without a capture time.
The same limits apply to DNS, network, TLS, web and local comparison
observations. Look for clock notes in the report or `diagnostics.clockIssues`
in JSON. A late accreditation or compliance review withholds the combined
registrar assessment, not the other evidence. If the clock moves backwards
during collection, affected registration sources remain partial.
Schema 32 identifies the lifecycle source. When pending deletion accompanies
redemption or pending restoration, follow the registrar recovery guidance.
These statuses cannot establish an exact drop time.
Schema 31 retains WHOIS registration classification separately from collection
completion. Lifecycle interpretation requires positive registration evidence;
a completed negative or inconclusive WHOIS reply does not establish registration
or absence of locks. Earlier exports retain their exact original interpretation
for historical verification and are not silently relabelled.

New WHOIS collection distinguishes confirmed no-service discovery from an
incomplete discovery response. Empty, refused or unrecognised bootstrap
responses remain partial; they do not establish that WHOIS is unsupported.
`--strict-exit` treats that incomplete attempt as a source failure. Explicit
no-request access-policy restrictions remain distinct from transport failures.

Saved Lookup version 3 can retain a bounded collection receipt: original
optional selections, admitted source families, collector starts, outcomes and
explicitly known completeness. `lookup --verbose` and `lookup --browse`
show this account with source-specific explanations and qualified retry guidance.
Earlier files have no inferred receipt. The receipt contains
no target values, URLs, contacts or raw errors and does not prove network
delivery. It stays in full private Lookup JSON; the minimised `export` report
does not include it. `--plan` remains offline and produces no completed receipt.

Case schema 20 and later also retain this context when an analyst saves a
completed Lookup assessment or selected checkpoint facts. A selected checkpoint
saves only its selected pins and one payload-free receipt, not every Lookup
result. Ordinary backups and internal case packs preserve it. Trusted/public
case packs, case reports and response packets omit receipts; shared assessment
identities are recomputed without them. Historical case formats remain readable
without inventing missing collection choices.

`verify-artifact` checks a recognised structure and its applicable integrity
contract. `interchange-report` describes retained and omitted fields.
`sign-artifact` and `verify-signature` keep artefact validity, signature
validity and signer trust separate. None of these checks establishes that
evidence is accurate, current, safe to share or attributable to a person.

The text output of `verify-artifact` suggests compatible offline follow-up
commands for recognised saved Lookups, case exports, workspace archives,
Lookup-evidence reports, Case-packs and managed indicator revisions. These are
examples with placeholder filenames, not executed actions or a sharing approval.
Replace the filenames deliberately; a case or indicator inspection can display
private contents. Encrypted workspace guidance uses a separate passphrase file,
never a passphrase in command history. JSON output and `--quiet` are unchanged.

### Signer trust

If `verify-signature` rejects a trusted key, check which public key you
selected. A failed signature check is different: the signature could not
be verified against the supplied contents and embedded key. Neither
failure prints the key, the document or a verification report.

Use `verify-signature package.json --trust-store-file trust.json --json` to
check an explicitly selected fingerprint policy offline. The result contains
the ordinary signature verification and a separate current trust decision.
Only a matching `trusted` entry succeeds; unknown, `retired`, `revoked` or
future-reviewed entries return exit code 4, including with `--quiet`.
Malformed files return 2. Without this option, the existing verification
output is unchanged. A supplied `--public-key-file` must also match.

The trust file contains no keys. For example:

```json
{
  "schema": "whoisleuth.evidence-signer-trust-store",
  "version": 1,
  "entries": [{
    "keyIdSha256": "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
    "label": "Evidence reviewer",
    "status": "trusted",
    "updatedAt": "2026-09-01T00:00:00.000Z",
    "note": "Fingerprint confirmed through the established contact channel."
  }]
}
```

Replace the example fingerprint with the SHA-256 fingerprint of the signer's
SPKI DER public-key bytes, confirmed through an authenticated channel—not
merely copied from the package being checked. Review rotation and revocation
updates through that channel. On rotation, mark the old entry `retired` and
optionally record `successorKeyIdSha256`; independently confirm and add the
replacement entry. Use `revoked` for a withdrawn trust decision. Neither a
successor link nor a claimed signing date overrides current status.

Files support 1,024 distinct entries within 4 MiB. Labels and single-line notes
allow 160 and 2,048 characters respectively. Reports include only the matching
entry and the exact file digest. Keep the file and any saved reports under your
own retention policy. No automatic key discovery, key storage or trust refresh occurs.

## Command-family boundaries

- Evidence collection commands retain separate source states. A failed or
  missing supporting source is not converted into absence, availability or a
  favourable score.
- Discover and Certificate Transparency commands produce review candidates.
  Generation, publication and shared infrastructure do not establish ownership,
  control, activity, intent or maliciousness.
- Bulk applies one declared collection contract per target. Fast accepts up to
  500 targets and Deep up to 50; each target remains a separate request.
- Respond commands package browser-created cases and prepare local packets,
  reports and sharing reviews. The offline [`case` workflow](cli.md#local-case-files)
  also creates and updates ordinary local case files through explicit, conflict-checked
  output. Neither workflow submits, publishes, notifies or grants recipient authorisation.
- Assurance, comparison and calibration commands describe supplied or retained
  evidence. They do not tune the running model, change infrastructure or turn an
  analyst label into observed truth.
- `workflow-plan` lists fixed installed recipes without executing them.
  `workflow-run --preview` validates a selected checkpoint and explains remaining
  inputs and approvals offline, without running steps or rewriting the checkpoint.
  `workflow-run` executes only installed steps, requires approval for network
  work and pauses at unresolved analyst selections. Repeat
  `--select <step-id>=<path-or-value>` for remaining placeholders in order, or bind
  a compatible earlier output with `--use-artifact <step-id>:<input-number>=<earlier-step-id>`.
  Checkpoints retain exact selections and bindings and distinguish incomplete
  collection from retryable failures; see [resuming a fixed workflow](cli.md#resuming-a-fixed-workflow)
  for the supported versions and resume behaviour.

Use the installed focused help for positional inputs, exact ceilings, options,
network effects, outputs and command-specific exit behaviour.
