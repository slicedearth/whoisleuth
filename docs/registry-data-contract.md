# Registry data contract

This document describes the normalised WHOIS/RDAP data returned by the unified
Lookup API, the source-health semantics used for comparisons, and the boundary
between deliberate evidence exports and compact browser-local uses.

The contract is additive: existing fields remain available when new normalised
metadata is introduced. Upstream registries vary widely, so most parsed fields
may be `null`, an empty array, or absent when a source does not publish them.
Missing data must not be interpreted as a negative observation without checking
the corresponding source diagnostics and truncation fields.

## Unified Lookup response

`GET /api/lookup?q=<query>` accepts a registrable domain, IPv4/IPv6 address, or
ASN. Deep is the default. Add `fast=1` for the lower-request Fast profile. A
full successful response contains:

- Query classification and, for domain input, submitted-hostname and
  registrable-domain context.
- `rdap`: raw and normalised registry RDAP source data or a source error. A
  successful deep non-compact domain result may include a separately
  attributed `registrarRdap` child.
- `whois`: the raw referral chain and normalised WHOIS data or a source error.
- `availability`: the derived domain-registration assessment, or a
  non-applicable result for IP/ASN input.
- `diagnostics`: independent source status and provenance. Deep non-compact
  responses also include bounded orchestration timing described below.
- `networkContext`: for an eligible deep non-compact domain result, a
  separately attributed summary of one observed public endpoint address and
  its IP RDAP network registration.
- `availability.technologyProfile`: for eligible deep non-compact domain
  results with captured website evidence, a versioned derived profile of
  curated software and delivery indicators. The current profile uses one
  standards-compliant bounded HTML tree-construction pass with the curated
  generator, element, attribute, static-asset, and resource-origin catalogue
  for common content, commerce, site-building, framework, and static-site
  platforms. It also carries a nested version-2 browser-library profile
  derived from a pinned Retire.js catalogue and a minimised pinned CISA Known
  Exploited Vulnerabilities projection. It
  retains only apparent component versions, detection classes, and bounded
  advisory context without fetching referenced scripts or making another
  request. The advisory count covers every matching entry in the already
  bounded projected catalogue; retained advisory identifiers and weakness
  classes remain capped independently. A KEV match is prioritisation context,
  not evidence that the observed page exposes or executes affected code.
  Invalid source CVE identifiers are omitted and disclosed without removing
  their advisory matches. Published saved profiles remain readable.
  The accepted/current versions and bounds come from the
  [browser-safe child-profile contract](../lib/lookup-child-profile-contract.mts).
  Maintainers can run `npm run sources:health` for the single offline status
  report covering this pinned catalogue and the other retained datasets and
  evaluation assets. A stale state does not claim that the projection is the
  newest upstream release. Replacing the bundled fallback requires a pinned
  file and digest review through `npm run catalog:kev`. An opted-in deployment
  can use a separate publisher-checked edition for Deep domain Lookup.
- `availability.structuredDataIdentity`: for eligible deep non-compact domain
  results with captured HTML, a version-1 projection of publisher-declared
  JSON-LD. It retains only curated schema types, bounded labels, declared
  origins, and `sameAs` hostnames. Raw JSON-LD, contacts, arbitrary
  properties, URL paths, queries, and fragments are discarded. Referenced
  JSON-LD is not fetched. The projection is additive, makes no identity or
  ownership claim, and is never consulted by availability or Risk scoring.
- `availability.credentialSurfaceProfile`: for eligible deep non-compact
  results with captured HTML, version 2 retains bounded input-purpose counts,
  form methods, and per-form destination origins. Explicit form associations,
  enabled submitter overrides and disabled controls are resolved from the static
  document. Unresolved associations remain incomplete. Version 1 remains readable
  as aggregate counts only. `availability.hasExternalPasswordForm` is a nullable
  summary used by Risk model 9: unrelated external forms cannot supply the
  password form's destination. Older Risk models retain their original rules.
  Field names, values, labels, IDs, complete action URLs, paths, queries and
  fragments are excluded. No additional request or form interaction occurs;
  declared destinations are not observed submissions or proof of phishing.
- `securityTxt`: only when explicitly selected for a deep single-domain
  request, a bounded normalised disclosure file for the exact submitted
  hostname. Add `security_txt=1` to request it. Fast and compact paths omit it.

`GET /api/rdap-nameserver-search?nameserver=<hostname>&scope=<suffix>` is a
separate authenticated Discover action. It accepts one normalised nameserver
and one top-level registry suffix, selects the registry from IANA RDAP
bootstrap data, and requests its RFC 9082 `nsLdhName` domain search. It is not
part of Fast, Compact, Deep, availability or monitoring collection.

`compact=1` returns only `availability` and `diagnostics`. Bulk uses this mode;
raw RDAP JSON, WHOIS response bodies, and expanded registry contacts are not
downloaded into Bulk or copied into watchlists and analyst cases. Deep compact
collection still runs the bounded WHOIS, DNS, website, TLS, and mail checks
used by triage. Compact Deep can derive and retain only the bounded
`bulkComparison` technology identifiers, TLS issuer label, SPKI fingerprint,
and their source states. It omits the single-domain registrar-RDAP follow-up,
observed network RDAP, credential-surface profile, structured-data identity,
complete technology profile, page-role profile, client-behaviour profile,
passive security-posture detail,
`security.txt`, and optional external-intelligence providers.

Fast mode is WHOIS-free. It uses RDAP first and may perform a bounded NS lookup
when RDAP is unsupported or inconclusive. A positive authoritative DNS
delegation can confirm that a domain is registered, with medium confidence, but
cannot provide registrar, lifecycle, or contact data. A missing delegation is
never treated as availability because registered domains may be undelegated.
The WHOIS diagnostic status remains `skipped`; this is not a WHOIS failure or
an observation that WHOIS data is absent.

The browser validates the required top-level response envelope before deriving
or rendering evidence. Nested source records remain separately attributed and
additive; an HTTP 200 response with a malformed envelope is reported as an
invalid response rather than being interpreted as partial evidence.

The current technology profile retains only curated finding identifiers,
names, categories, signature-strength levels, evidence classes, and fixed
explanations. Platform-specific resource origins can corroborate retained page
or generator evidence but cannot identify a site-builder or commerce platform
on their own; delivery-origin findings remain separately attributed. The
offline version-1 technology benchmark requires positive and negative fixture
coverage for every signature and reports overlap, collision, missed-match, and
false-positive metrics by category. Neither the profile nor its benchmark
changes availability, Risk, or compact evidence.

Reviewed registry fixtures have a separate versioned provenance manifest. Each
record identifies the bounded fixture file, official source reference, source
review date, and expected SHA-256 digest. `npm run sources:health` includes
their local integrity and review-age state without contacting the registry;
its entry names `npm run registry:fixtures` as the strict drill-down. The date,
age and digest in that entry all describe the one file that limits the set: the
worst state first, then the oldest verification. A changed,
stale, or unverifiable record fails that strict maintainer check but does not
change runtime registry support, availability, or source-health conclusions.

`npm run registry:fixture-scaffold` emits a reserved-value, sanitised fixture
template for contributors. It deliberately does not accept a raw registry
response. Contributor review must remove personal data and operational tokens,
retain only parser-relevant fields, record provenance, and add deterministic
parser and failure-state coverage before updating the manifest digest.

The page-role and client-behaviour profiles reuse the bounded native HTML
analysis. They retain fixed labels, fixed evidence
descriptions, bounded counts, completeness, and limitations only. They do not
retain matched markup, page text, script contents, script references, URLs, or
arbitrary attributes; they do not fetch referenced scripts or execute code.
Their classifications are review aids rather than proof of purpose,
legitimacy, vulnerability, tracking, intent, safety, or maliciousness.

Full Deep clients may request `application/x-ndjson`. The versioned progress
contract carries one start frame, one bounded state summary per planned source,
and the ordinary final response. It excludes raw payloads from progress summaries
and makes no additional requests. Duplicate, unplanned, out-of-order, malformed,
over-bound or incomplete streams cannot become a result. The final envelope
retains the ordinary 8 MiB and structural limits; the complete stream is bounded
to 12 MiB. Fast, Compact and default clients use JSON. Unsupported streaming
adapters return JSON without a second collection request.

Cancellation, navigation away or the 40-second browser deadline retains no
incomplete response. Already-admitted work may finish within its source bounds;
the operation lease covers its remaining lifetime.

For a deep, non-compact domain Lookup only, a successful registry RDAP object
may publish a complete `rel="related"` HTTPS domain-object link at the
sponsoring registrar. Lookup follows at most one eligible link, validates the
returned object against the same canonical domain, and exposes it as
`rdap.registrarRdap`. Its status is `success`, `not_found`, `unsupported`,
`skipped`, or `error`. Registrar data remains separately attributed: it never
overwrites registry fields and is not an input to availability, Risk scoring,
registry/WHOIS comparison, Bulk, watchlists, or analyst cases. The extra
request has its own seven-second bound and can add latency when it does not
fully overlap the WHOIS referral chain.

Deep registered-domain assessments additionally expose a bounded
`availability.dns` observation. The collector runs A, AAAA, CNAME, NS, MX,
SPF, DMARC, and CAA queries in parallel, reusing the existing mail-policy
queries rather than running a second mail scan. Deep non-compact Lookup adds
one SOA query to retain the bounded primary nameserver, responsible mailbox,
serial, refresh, retry, expiry, and minimum-TTL values. It also adds one HTTPS
resource-record query through the deployment's configured recursive DNS
servers and retains up to sixteen normalised service-binding publications.
The same full Deep path resolves the effective CAA policy by walking from the
exact hostname toward, but not including, the DNS root. It reuses the direct
CAA answer, stops at the first non-empty RRset, and queries at most eight owner
names. A resolver error stops the walk and remains incomplete rather than
being treated as an empty RRset. The direct-owner and effective-policy records
remain separately attributed. Compact Bulk keeps the existing eight-query
profile and does not run the parent walk. Each record family has an independent
`success`/`not_found`/`error` diagnostic, malformed neighbours are counted and
discarded, and capped inventories set their truncation flag.
Resolver failure produces `null` for the compatible `hasMx`, `hasSpf`, or
`hasDmarc` signal; authoritative absence produces `false`. A saved `false`
beside its own failed, contradictory or incomplete query is read as unknown;
the other two signals and older files without that query are unaffected. A saved
`true` stays an observed record beside a failed or incomplete query, but is also
read as unknown when its own query contradicts itself or the record. DNSSEC remains
registry-derived because recursive-resolver validation is not equivalent to
delegation data.

Deep non-compact Lookup also derives a version-1 `dns_delegation` observation.
It keeps the recursive NS answer, registry RDAP nameserver/glue publication,
and direct nameserver answers separately attributed. The collector selects at
most four nameservers from the bounded parent and registry sets, uses at most
two validated public addresses for each, and sends direct NS and SOA queries
to those addresses. One selected address per nameserver can additionally
receive bounded A, AAAA, CAA and MX queries; each retained record set is capped
at sixteen normalised values. Registry-published glue is preferred; otherwise
the deployment's recursive resolver supplies candidate addresses. Literal
addresses are revalidated with the shared private/reserved-address policy
before use.

The observation reports parent/registry NS agreement, bounded direct
reachability, selected-authority NS and A/AAAA/CAA/MX consistency, observed in-bailiwick glue,
and the internal consistency of registry DNSSEC fields. Refused or
not-authoritative responses, unreachable authorities, missing observations,
and source truncation remain distinct. A direct failure is inconclusive and
does not establish record absence. Omitted optional RDAP address fields leave
glue unknown; they do not prove that parent-zone glue is missing. The DNSSEC
finding is not cryptographic
chain validation. Delegation health does not decide registration availability,
ownership, control, intent, safety, or maliciousness, and it is omitted from
Fast and compact Bulk collection.

The observation is point-in-time context. CNAME targets are not followed
recursively, unrelated TXT records are not retained, and shared DNS
infrastructure is not proof of common ownership or maliciousness. Full Lookup
and deliberate evidence exports retain the bounded observation. Compact Bulk
does not retain the delegation-health observation or the inherited CAA walk.
Watchlists and analyst cases continue to store only their existing compact
compatibility fields.

Compact Deep Bulk responses can include a version-1 `bulkComparison` envelope.
It is derived from technology and TLS evidence already collected for that
request and adds no request of its own. The envelope contains independent
source states, at most 12 normalised curated technology identifiers, a
truncation flag, one issuer label capped at 240 characters, and one exact
lowercase SPKI SHA-256 fingerprint. Fast Bulk omits the envelope. The complete
technology profile, signature evidence, certificate record, alternative names,
chain, and TLS session details remain excluded. A source miss, failure, or
partial result stays explicit and does not become an empty authoritative set.

The DNS wire collector sends a type-65 HTTPS query to at most three validated
literal addresses from the deployment's system resolver configuration, validates the
transaction, question, response bounds, record ordering, and parameter
encoding, and uses TCP only when that same resolver returns a truncated UDP
answer. No third-party DNS service is introduced. The domain Lookup does not
send a generic SVCB query because SVCB requires a protocol-specific query name;
the shared parser nevertheless validates type 64 records.

HTTPS service-binding evidence retains priority, alias/service mode, effective
target, TTL, ALPN identifiers, port, address hints, mandatory keys, and only
the names and byte lengths of other recognised parameters. Opaque values such
as ECH configuration are discarded. WHOISleuth does not follow AliasMode
targets or connect to published targets, ports, or address hints. Unsupported
mandatory keys make a record explicitly incompatible with this parser, and
AliasMode `.` remains an advisory service-unavailable publication rather than
an availability or safety conclusion.

Deep non-compact Lookup of a directly entered public IPv4 or IPv6 address can
also expose a separately attributed version-1 `reverseDns` observation. It
runs one five-second PTR query, retains at most eight normalised hostnames, and
keeps success, partial, not-found, unsupported, and error states distinct.
Private, loopback, link-local, multicast, documentation, and otherwise
special-purpose addresses are rejected before resolution. PTR data never enters
availability or Risk and is omitted from Fast, compact, Bulk, monitoring, and
browser-local stores. A published PTR name is routing context, not proof of
hosting control, ownership, intent, or maliciousness.

The current deep TLS profile extends the retained leaf-certificate
projection with the signature algorithm and OID, a capped extended-key-usage purpose list,
fixed subject-alternative-name class counts, and classified Authority
Information Access presence counts. It retains at most 100 SAN entries, 16
purpose OIDs, and 32 AIA locations. DNS and IP SAN values remain separately
bounded as before; email, URI, directory-name, registered-ID, other-name, and
unclassified SAN values are counted but never retained. AIA locations are
classified as HTTP, HTTPS, or other and immediately discarded without being
followed. Missing metadata stays neutral and does not by itself make the TLS
observation partial. Version-1 TLS observations remain valid inputs for
scan-local certificate relationships. The current version and bounds come from
the [network-evidence contract](../lib/lookup-network-evidence-bounds.mts).

After deep availability collection completes, Lookup prefers the public address
used by the successful TLS connection. If no eligible TLS address was retained,
it falls back deterministically to a successful public A result and then a
successful public AAAA result. Lookup can perform one logical IP RDAP
enrichment for that address through the existing bootstrap, safe-fetch,
response-cap, failover, and cache boundary. The normalised `networkContext`
retains the selected address and evidence source, registered network name and
holder, handle, up to 16 CIDR ranges, address range, country, network type, RDAP
database update time, and bounded source provenance. It excludes raw IP RDAP
data and published contact details.

This source describes a registered network associated with one point-in-time
endpoint. CDNs, reverse proxies, load balancers, shared hosting, and
location-dependent DNS can mean the address is not the origin host. The source
never decides domain availability, Risk, or ownership. It is omitted from fast
and compact requests, non-domain lookup enrichment, Bulk, monitoring, and
browser-local compact stores. Unsupported, not-found, partial, and failed IP
RDAP states remain explicit and neutral. Because collection starts after deep
endpoint evidence is available, a cache miss can add the bounded IP RDAP
latency to the Lookup.

The Lookup interface keeps primary assessment, source-health information, and
material registry comparison warnings expanded. Long RDAP and WHOIS records
and secondary DNS, HTTP, page, passive-posture, technology, TLS, and
observed-network cards start collapsed with their headings, states, and bounded
summaries visible. This is presentation only: expanding a card makes no request
and does not change the response or export contract.

## Network-source observation envelope

New network-derived evidence can add a version-1 `observation` envelope (or,
for DNS compatibility, expose the same envelope fields on
`availability.dns`) with:

- Established source status: `success`, `partial`, `not_found`, `skipped`,
  `error`, `unsupported`, or `not_applicable`.
- Canonical `observedAt`, optional measured `durationMs`, and `source`.
- `scanMode` only when the existing `fast` or `deep` mode applies; otherwise
  it is `null` rather than an invented profile.
- Explicit `complete` and `truncated` booleans.
- Bounded, control-safe `limitations` and shallow source diagnostics.

The envelope is additive and never replaces a source's existing payload or
compatibility fields. Readers distinguish absent envelopes (legacy data),
supported version 1, malformed values, and unsupported future versions. An
absent envelope must not cause an otherwise valid legacy record to be rejected
or rewritten. Each source's payload and diagnostic contract remains separate.

## Browser-local common evidence envelope

The browser-local investigation layer has a separate version-1 common evidence
envelope for projecting retained evidence into typed
entities, observations, relationships, artefact references, and analyst
assertions. This is not the network-source envelope above and it does not add a
second persistent database.

The relationship adapter reads the bounded retained-relationship collection. It
preserves the authoritative collection and upstream relationship-evidence
schema versions, source and observation time, collection depth when known,
completeness, truncation, derivation, and stated limitations. Deterministic
typed identifiers allow the existing disposable investigation projection to
feed local search and graph consumers. Empty artefact-reference and assertion
arrays reserve those typed boundaries without inventing records.

The adapter performs no writes or network requests. It reuses the owning
collection normaliser, refuses malformed and unsupported future schemas,
enforces entity, observation, relationship, reference, limitation, record, and
serialised-byte caps. The IndexedDB collection and workspace archive remain
authoritative; the in-memory envelope is disposable.

## Capability discovery

The generated [privacy and data-flow catalogue](privacy-data-flow-catalogue.md)
and [JSON](privacy-data-flow-catalogue.json) list the static privacy boundaries
for capabilities, CLI commands and portable formats. These are static references,
separate from the version-1 `/api/capabilities` runtime response.

Authenticated clients can request `GET /api/capabilities`. Version 1 returns a
server-authoritative runtime identifier and a bounded feature list using
`supported`, `disabled`, `unavailable`, or `local_only`. Each entry identifies
its execution location and only the existing `fast`/`deep` modes it actually
supports. Optional scheduled monitoring and distributed budgets report their
effective configured, disabled, unavailable, or supported state rather than a
hard-coded capability claim.

Hosted feature status is derived from the same environment policy enforced by
Express and each direct Netlify Function. A disabled top-level network feature
returns HTTP `503` with `errorCode: FEATURE_DISABLED`, the requested `feature`,
and the effective `disabledBy` feature. Dependency shutdown is explicit: for
example, disabling DNS intelligence also disables the DNS-dependent posture
audit. Frontend controls are advisory reflections of this report, not the
enforcement boundary.

The optional version-1 `controls.concurrency` object reports the active
operation classes and their per-session and per-runtime ceilings. The default
uses `mode: in_memory`, `distributed: false`, and a `process` or
`serverless_instance` scope. An explicitly configured shared REST provider
uses `mode: redis_rest`, `distributed: true`, and `scope: deployment`.
Incomplete or invalid shared-provider configuration uses `mode: unavailable`,
never silently falls back to local enforcement, and causes network-heavy work
to fail closed. Older version-1 reports without `controls` remain valid.

The nested `controls.concurrency.usage` object reports whether durable usage
accounting is `disabled`, `unavailable`, or
`distributed_fixed_windows`. Usage model version 1 uses
`windowModel: utc_epoch_fixed`, publishes the configured global 24-hour and
30-day ceilings, and lists only explicitly configured feature ceilings. These
are application controls rather than live counts or provider billing metrics.
Older version-1 reports without `usage` remain valid.

Consumers must reject malformed or unsupported future reports conservatively;
the browser labels capability status unavailable without hiding otherwise
usable local tools. Runtime limitations distinguish process-local Express
state from per-instance serverless state and must not be presented as globally
enforced usage accounting.

When concurrency is exhausted, network endpoints return HTTP `429`, a
short `Retry-After` value, and `errorCode: NETWORK_CONCURRENCY_LIMITED` with a
bounded operation class and `session` or `runtime` scope. An unavailable
configured provider instead returns HTTP `503`,
`errorCode: NETWORK_BUDGET_UNAVAILABLE`, and `provider` scope. These are
temporary application-control responses, not upstream registry results or
evidence about the queried domain. Current endpoint denials also include the
server-derived `operationFeature` and `operationFeatureModelVersion: 1`.
Version 1 distinguishes fast/deep ordinary Lookup, fast/deep compact Bulk,
direct RDAP, registry-scoped nameserver search, direct WHOIS, fast/deep
availability, Certificate Transparency, and domain-posture requests. The
feature identifies the selected collection contract, not the client interface:
a custom client can request the compact response used by Bulk.

When a configured fixed-window allowance is exhausted, the endpoint returns
HTTP `429`, `errorCode: NETWORK_USAGE_LIMITED`, a bounded `Retry-After`, and a
`limitScope` of `global_daily`, `global_30_day`, `feature_daily`, or
`feature_30_day`. The response includes `usageWindow` (`24_hour` or `30_day`),
`usageModelVersion: 1`, and the same server-derived operation attribution. The
30-day window is fixed and UTC-epoch-aligned; it is not a calendar month,
rolling window, or hosting-provider billing statement.

Unexpected Express and Netlify failures use the same bounded public error
boundary. Unified Lookup preserves `errorCode: LOOKUP_FAILED`; other unexpected
lookup-family failures use `errorCode: INTERNAL_ERROR`. Both return the generic
message `Internal server error` and never expose exception messages, stack
traces, filesystem paths, upstream internals, or secrets. Expected validation,
authentication, policy, rate-limit, operation-budget, unsupported, partial,
and not-found responses retain their existing specific messages and codes.

## Diagnostics versions 7 and 8

Fast and compact responses retain `diagnostics.version: 7` and their existing
shape. Deep non-compact responses use `diagnostics.version: 8`. Version 8
retains the version-7 source fields, adds the optional `diagnostics.reverseDns`
source state for IP lookups, and adds `diagnostics.timing`:

```json
{
  "version": 1,
  "totalMs": 2400,
  "sources": [
    {
      "source": "rdap",
      "outcome": "fulfilled",
      "durationMs": 700,
      "completedAfterMs": 700
    }
  ]
}
```

Timing retains at most ten fixed source identifiers, including `reverse_dns`.
Millisecond values are
non-negative integers capped at 120,000 and every source is recorded only
after its promise settles. `durationMs` measures that branch;
`completedAfterMs` is its settle offset from the unified request start.
Branches overlap, so their durations are not additive. `fulfilled` and
`rejected` describe promise settlement only. They do not replace the
source-specific `success`, `partial`, `not_found`, `unavailable`, `skipped`,
or error state and are never inputs to availability or Risk.

Version 7 retains the version-5 source fields, including the optional
separately attributed registrar RDAP child and static
`diagnostics.registryAccess` context, and adds optional `diagnostics.network`
provenance introduced in version 6. When the optional security.txt action
runs, it adds `diagnostics.securityTxt` with source state, endpoint, HTTP
status, observation time, completeness, and truncation.
The registry-access object records a documented machine-access constraint or
the absence of an IANA-published service for the suffix. It is static context
only, performs no network work, is omitted from compact Bulk responses, and is
never consulted by availability or scoring. Consumers that do not recognise
the represented diagnostics version must fail conservatively rather than
reinterpret a disabled, skipped, unsupported, or failed source as upstream
absence. The source objects use explicit status values:

- RDAP: `success`, `partial`, `not_found`, `unsupported`, `disabled`, or `error`.
- WHOIS: `complete`, `partial`, `unsupported`, `skipped`, `disabled`, or `error`.
- Availability: `complete`, `not_applicable`, `disabled`, or `error`.

RDAP diagnostics may include the selected endpoint, transport (`https` or
`http`), upstream HTTP status, fetch time, and up to three bounded endpoint
attempts. Each attempt records endpoint, transport, status, outcome, selected
state, and a control-safe detail of at most 240 characters.
Registrar diagnostics may include its status, endpoint, HTTPS transport,
upstream status, fetch time, and one bounded attempt. Registrar `not_found` is
diagnostic only and never an availability signal.

The nameserver-search response uses schema
`whoisleuth.rdap-nameserver-search`, version 1. It always sets
`lowerBound: true`, identifies the canonical nameserver and selected registry
suffix, and preserves `success`, `partial`, `no_results`, `unsupported`,
`rate_limited`, or `unavailable`. It inspects no more than 800 returned objects,
retains no more than 200 unique in-scope domains, and exposes local or
registry-declared truncation, invalid omitted rows, bounded notices, endpoint
attempts, observation time, and limitations. Raw RDAP search payloads and
published contacts are discarded. `no_results` means only that the selected
registry returned no match for that bounded request; it is not evidence that
the nameserver is unused elsewhere.

Observed-network diagnostics may include status, selected address, address
family, whether the selection came from TLS or DNS fallback, IP RDAP endpoint,
transport, upstream status, fetch time, and up to three bounded endpoint
attempts. IP RDAP `not_found`, missing bootstrap coverage, and transient errors
are source states only. They never change the domain's availability result.

WHOIS diagnostics may include query time, authoritative hop, failed hop, and
conflicting hop. For a live domain publication the registry hop supplies the
query time. Neither the discovery query nor a later registrar query can date
that publication. Older saved records may have only the discovery time.

Live registration dates require a valid registry RDAP fetch time or WHOIS
registry query time no later than that collector's completion. Registrar
RDAP has a separate cutoff, even when the registry responded first. A missing,
invalid or later time makes an otherwise complete result partial. It does
not change the authority of the reply or the domain's registration state.
The brief, readable report and replay retain that qualification. A timestamp
rejected at collection cannot become valid just because a later export
contains it in the list of WHOIS hops. The raw fetch time can remain
in a private Lookup, but it cannot date a graph edge, reporting route,
DNS recheck, registration recovery or domain-control observation after
the collector rejects it. A registrar catalogue match uses the time of
a publication identifying that registrar for the domain, not that of
a later website response.
Truncation also keeps RDAP partial in progress, receipts and diagnostics.
A shortened notice or omitted link does not hide an intact creation or
expiry date that agrees with the registration decision. The CLI brief,
Lookup and Bulk can show that date. Full Lookup can also show the registry's
last change in the summary and activation timeline when the event, domain
and source clock are intact. The inspector keeps the selected publication
and its observation time with each date, even when two sources publish
the same value. The last change provides context only. A shortened
event list, conflicting dates or an invalid time still withhold it. Strict
checks still report the partial source, and it cannot establish a
prior-registration comparison.

For creation and update events, a calendar date later than the UTC
observation day is context only. A registry may use another time zone.
The normalised midnight is not a published event time. An explicit offset
is checked against the observation as an instant.

When RDAP establishes registration but is partial, the Deep compact HTTP
response can carry `whoisDates`: the matched domain and usable creation or
expiry dates from a complete WHOIS publication. Browser Bulk uses them for
missing dates without changing registration authority or retaining the raw
reply. Fast responses, CLI Bulk output and CLI checkpoints omit this field.

Non-compact Lookup responses and successful source refreshes from
`/api/rdap`, `/api/whois` and domain `/api/availability` include `generatedAt`
as the server's upper bound. This never replaces a source observation time,
including for cached replies. The browser measures elapsed review time from
receipt of a live Lookup and records refresh request times separately.
The receipt time stays in memory when switching console pages in the same
tab. Evidence ages, reporting guidance and catalogue review deadlines use
that review clock. The investigation brief, evidence JSON, readable report,
claim passport, acquisition decision packet, registration disclosure plan,
DNS rehearsal, capsule and its plain or encrypted package use the same
clock, including timestamps in filenames. This is not an independently
verified timestamp.
Older results without a receipt use device time, no earlier than the
server time when available.

A Case checkpoint cannot use a source dated after the Lookup response.
Website snapshots use the latest usable observation among the included
website, DNS and TLS sources. A registry reply or the local save time cannot
substitute for a missing website observation. The local save time is kept
separately.

A partial chain can still contain useful published values. Field
comparison uses those values but does not treat a missing field in a
partial chain as proof that WHOIS omitted it. If an onward referral fails,
a complete, non-conflicting registry reply can still establish registration
dates. The overall chain remains partial.

`unsupported` means no service was published through the applicable IANA
discovery source; it is not a failed query or evidence that the domain is absent.
A WHOIS admission decision records `queryProfile: "not-issued"`, its explicit
`unsupported` or permission-gated `skipped` state, and a neutral detail instead
of a transport error. No socket or observation time is invented. The live
envelope has no parsed publication for either state. A fulfilled RDAP discovery
with no matching service likewise returns `status: "unsupported"` and detail,
not an error. Rejected bootstrap discovery, transport failures and partial
referral chains keep their failure states; RDAP HTTP 404 remains `not_found`.
Portable evidence retains these existing status values and registry-access
context, with null parsed data and an empty chain for an uncollected publication.
Historical exports keep their original recorded states.

Stable source error codes include `RDAP_UPSTREAM_FAILED`, `RDAP_UNSUPPORTED`,
`WHOIS_UPSTREAM_FAILED`, `AVAILABILITY_CHECK_FAILED`, and `FEATURE_DISABLED`.
A disabled source was deliberately not queried and must not be interpreted as
upstream absence, failure, redaction, or evidence about the domain.

Deep domain availability includes `deepScanComplete: false` when deployment
policy skipped RDAP, WHOIS, DNS intelligence, or website probing. The live
response may still contain useful enabled-source evidence, but browser-local
watchlist and case baselines conservatively treat that capture as non-deep so
skipped values cannot erase or contradict an earlier complete deep snapshot.

## Normalised RDAP data

An object-bound HTTP 404 is a negative answer even without a JSON explanation
([RFC 7480 §5.3](https://www.rfc-editor.org/rfc/rfc7480#section-5.3)). Existing
response-byte, encoding and final-object checks still apply. Cleartext HTTP
answers remain usable but cannot receive high-confidence availability: the
transport does not authenticate the response.

All supported RDAP object types share these bounded fields:

- `objectClassName`, `language`, `port43`, and `parentHandle`.
- `conformance` and `conformanceTruncated`.
- `links` and `linksTruncated` (HTTP(S) links only).
- `notices`/`remarks`, their bounded registered `type` values, and their
  corresponding `*Truncated` flags.
- `serverTruncated` and bounded, deduplicated `serverTruncationReasons` when a
  typed notice or remark uses an RFC 9083 registered object/result-set
  truncation value.
- `statuses` and `statusesTruncated`.
- `events`, `eventsTruncated`, and deterministic `lifecycle`.
- `redactions` and `redactionsTruncated`.
- `entitiesByRole`, `entitiesTruncated`, and `truncatedEntityRoles`.

Lifecycle selection does not trust upstream array order. Registration uses the
earliest valid `registration` event; expiration, last-change, transfer,
deletion, reregistration, and reinstantiation summaries use the latest valid
event of their respective type. The bounded original event list remains
available for provenance. Every raw lifecycle summary has an additive
`*DateIso` companion containing a canonical UTC ISO-8601 timestamp, or `null`
when the upstream value cannot be normalised. `lifecycle.databaseUpdatedDate` separately exposes
the latest valid `last update of RDAP database` event as the server's own data
freshness claim; `databaseUpdatedDateIso` is its canonical companion, not the
application's fetch time.

The event inventory is limited to 100 entries. When the server or local
normaliser reports an incomplete inventory, the retained dates are for
inspection only. They cannot establish a change, enter a Case as complete
evidence, or decide a prior-registration review. Compact results withhold
those dates and the associated age and expiry counts. The same checks apply
to a repeated availability value and to incomplete WHOIS fields. Creation
and update times cannot follow the source observation or capture, and a
source observation cannot follow its export. A future expiry is valid.

Server-declared truncation is distinct from local normalisation caps. Only the
registered typed notice/remark values set `serverTruncated`; prose containing
the word "truncated" does not. Local `*Truncated` flags continue to report data
that exceeded this application's display/storage bounds. Neither state is an
availability or Risk signal.

### Domain objects

Domain parsing additionally exposes:

- `domain`, `unicodeDomain`, registry `handle`, and registrar IANA ID.
- Bounded nameserver names and glue addresses through `nameservers` and
  `nameserverDetails`.
- `nameserversTruncated` and `nameserverAddressesTruncated`.
- DNSSEC delegation/zone state, bounded `dsData`, and `dsDataTruncated`.
- Bounded IDN variant groups and `variantsTruncated`.
- Primary compatibility contacts (`registrar`, `registrant`,
  `administrative`, `technical`, `billing`, and `abuse`) plus the complete
  bounded role inventory.

Entity contact fields come from either jCard (`vcardArray`) or a JSContact card
(`jscontact_card`, as defined by the RDAP JSContact Internet-Draft, revision 27).
A JSContact card must be a version 2.0 `Card`; only the profile's name,
organisation, email, phone and address properties are read, with the jCard
bounds, and localizations are not retained. Such an entity is marked
`contactSource: "jscontact"`. An entity that publishes both representations is
marked `"conflicting"`: neither is read or merged, while its handle, roles,
identifiers and links remain. jCard entities stay unmarked. One response must
use one representation for every entity, so when entities in the same response
(including nested ones) use both, the record is marked
`contactRepresentationsMixed: true` and each contact-bearing entity is marked
`"mixed_response"` with its contact values withheld. `jscontact` and `noJcard` are
listed with the other conformance values as published; a missing `noJcard` on
one resource is not a statement about server support.

The publisher of an abuse contact does not decide whose contact it is: a registry
answer often lists its registrar's abuse desk under the registrar entity. Each
domain abuse contact therefore records its holder in `abuseContactOf`:

- `"publisher"`: listed directly on the domain, so it belongs to the service that
  published the answer.
- `"registrar"`: the entity itself, or else the entity that directly lists it,
  names the registrar and no other party, and it is the only registrar in a fully
  read answer.
- `"unresolved"`: it belongs to another party, such as the registrant or a
  reseller, the answer names several registrars or one without details, or
  entities were left unread.

Records written before the field existed do not have it, and a missing holder is
not inferred. IP and ASN contacts are not marked. The contact itself stays
readable in every case.

A response route needs an established holder. A registry answer offers its own
contact as a registry route and its registrar's contact as a registrar route; a
registrar answer offers either one as a registrar route. Each route keeps the
source and time of the answer that published it, never those that the registry
interpretation or another source records.

An answer supports a route only if it identifies the domain, is complete and not
truncated, does not contradict itself, and has a time of its own that was accepted
at collection and is not after it. In a WHOIS record, a failure or conflict at
another server does not limit what the publishing server answered. Any other
answer is left out first, so it can neither hide nor contest a valid contact.

An email address or telephone number that the remaining answers list for both the
registry and the registrar establishes neither, so it offers no route to either.
This holds in one answer or across several, in any order, and for every address
that a contact lists, not only its first. The same applies to one that an answer
also lists for an unresolved holder, within that answer. A `mailto:` or `tel:`
link, the letter case of an email address and visual telephone separators do not
make another destination. A telephone number keeps its `+` and extension, and no
country code is inferred, so an international and a national form are different.
This comparison does not change how a contact is displayed. Email and telephone
are checked separately, and other addresses are kept.

Reviewed registrar guidance also needs a complete, dated answer that names the
registrar, and does not restore an address that the registry lists as its own. A
contact that offers no route stays readable in its own publication and is not
counted as an escalation route. Actions already saved in a Case keep the recipient
type that was recorded.

Glue values must match their published IPv4/IPv6 family. DS entries are retained
only when key tag, algorithm, digest type, and an even-length hexadecimal digest
are all valid; malformed neighbours do not remove valid records.

### IPv4 and IPv6 network objects

Network parsing additionally exposes:

- `handle`, `name`, `startAddress`, `endAddress`, `country`, and `networkType`.
- Valid, address-family-matched `cidrs` from the CIDR0 extension and
  `cidrsTruncated`.
- Primary organisation and abuse contacts selected from the bounded role
  inventory.

The endpoint response is accepted only when the requested address lies within
the returned start/end range. A successful response for a different range or
object class is rejected and the next bounded bootstrap endpoint is attempted.

### Autonomous-system objects

ASN parsing additionally exposes:

- `handle`, `name`, `startAutnum`, `endAutnum`, `country`, and `autnumType`.
- Primary organisation and abuse contacts selected from the bounded role
  inventory.

The response is accepted only when the requested ASN lies within the returned
autnum range.

### RDAP normalisation limits

The principal collection limits are:

| Collection | Limit |
|---|---:|
| Response body | 2,000,000 bytes |
| Bootstrap endpoints attempted | 3 |
| Top-level links | 20 |
| Status values | 100 |
| Events | 100 |
| Notice or remark blocks | 12 |
| Descriptions per notice/remark | 6 |
| Description text | 800 characters |
| Server truncation reasons | 8 |
| RDAP entities traversed | 100 |
| Nested entity depth | 6 |
| Entities retained per recognised role | 5 |
| vCard entries per entity | 100 |
| JSContact entries per card map | 32 |
| Repeated values per contact field | 8 |
| Entity links | 10 |
| Redaction entries | 100 |
| IDN variant groups | 20 |
| Names per variant group | 50 |
| Domain nameservers | 200 |
| Glue addresses per nameserver | 20 |
| DS records | 50 |
| CIDR0 entries | 200 |

The `*Truncated` fields disclose when relevant upstream input exceeded these
normalised limits. Invalid values are discarded without discarding valid
neighbours. Full Lookup can expose transient raw publications for inspection.
Current evidence exports retain the supported minimised projection, not raw
RDAP or WHOIS bodies or expanded contacts.

## Normalised WHOIS data

WHOIS starts at the IANA root and follows a bounded registry referral chain.
Parsing and authority checks accept both LF and protocol CRLF line endings;
retained response text is unchanged, and embedded controls remain rejected.
One chain shares a 25-second deadline; each hop has a 12-second DNS/connect/body
ceiling, tries at most three validated public addresses, and caps its response
at 200,000 bytes.

Each hop records `queryProfile` and `responseEncoding` provenance. The IANA root
and any referral after the first registry hop receive the canonical plain
domain. A suffix-specific, fixture-backed adapter may format only the first
query sent to the registry that IANA referred; it cannot select the endpoint,
extend the referral depth, or affect existence authority.
The current response profile is UTF-8 only, decoded after complete bounded
receipt so split multibyte characters are preserved. Invalid UTF-8 makes that
hop unavailable; encodings are not guessed, and independent RDAP evidence is
unaffected.

`parseWhoisChain` exposes compatibility scalars and normalised structures:

- `registrationStatus`: `registered`, `not_found`, or `inconclusive`.
- `chainStatus`: `complete` or `partial`.
- `notFound`, `notFoundSource`, `authoritativeHop`, `failedHop`, and
  `conflictingHop`.
- Domain/registry identifiers, registrar metadata, reseller, lifecycle dates,
  DNSSEC, statuses, and nameservers when published.
- Bounded registrant, administrative, technical, billing, and registrar-abuse
  contacts in `contactsByRole`, while retaining existing primary scalar fields.
- `fieldsTruncated`, naming the normalised fields whose content or collection
  exceeded local limits.
- `abuseContactHops`, the chain position of the answer that published the
  registrar abuse `email` and `phone`, recorded separately. `0` is the IANA
  answer. `null` means that the answer did not establish this domain or a time
  accepted at collection. Older records do not have the field.

The IANA root hop supplies delegation/referral information and never supplies
the queried domain's registrant or existence decision. Positive authoritative
registry evidence is not overridden by a failed, throttled, or contradictory
later registrar hop. Rate-limit and temporary failure responses remain
inconclusive rather than becoming availability evidence.

An abuse contact in the IANA answer stays readable but offers no response route,
and one from an answer that names the domain replaces it. Each WHOIS route carries
the query time of the answer that published the contact, so a contact found only
at the registrar never takes the registry's time. A contact without an established
position and accepted time offers no route.

WHOIS scalar values are capped at 1,000 characters unless a narrower
field-specific limit applies. Nameservers are capped at 200 and statuses at
100. Control-bearing values are rejected.

Raw `createdDate`, `expiryDate`, and `updatedDate` strings remain available at
their compatibility locations and in `lifecycle`. Additive `*DateIso`
companions use the same deterministic parser as availability analysis, support
the documented ccTLD formats, and are `null` for invalid or unsupported input.
Availability likewise retains its raw creation/expiry values while publishing
`createdDateIso` and `expiryDateIso`; compact consumers may store the canonical
form without losing full-Lookup provenance.

## RDAP/WHOIS comparison

Domain comparison normalises harmless differences in case, punctuation,
timestamp precision, status formatting, nameserver order, and set order while
retaining the original display values. Lifecycle comparisons prefer canonical
ISO companions when present and fall back to legacy raw-value normalisation.
Each field is classified as one of:

- `equivalent` or `conflict` when both sources provide comparable values.
- `rdap_only` or `whois_only` for a genuinely unpublished opposite value.
- `rdap_redacted` or `whois_redacted` for explicit privacy/redaction markers.
- `rdap_unavailable` or `whois_unavailable` when a source failed, was
  unsupported/skipped, or returned no matching object.
- `rdap_incomplete` or `whois_incomplete` when a value was not observed in a
  partial source response.

The comparison includes `sourceHealth`, preserving the original diagnostic
status and the derived `complete`, `incomplete`, or `unavailable` condition.
Source unavailability is not counted as a registry conflict or a source-only
publication difference.

## HTTP observation provenance

Deep availability analysis reuses its existing SSRF-protected homepage request
to publish a bounded `availability.http` object. The shared request engine
validates and pins every redirect hop; HTTP provenance does not trigger another
request. Its version-1 observation envelope distinguishes successful, partial,
error, and policy-skipped collection.

The type-specific payload includes the sanitised request and final URLs, up to
five redirects, response status, HTTPS or cleartext transport, presence-only
tokens for selected security headers, other selected bounded metadata,
declared content length, captured body bytes, and whether the retained body
prefix was capped. It also records cross-origin redirects and HTTPS-to-HTTP
downgrades as context. Query strings and fragments are not retained, response
bodies and selected security-policy values are never included, and overlong
paths fall back to bounded origin-only provenance. Failed HTTPS/HTTP attempts
remain distinct from proof that no site exists.

Selected security headers are observations only. Deep full Lookup transiently
interprets bounded Content-Security-Policy, Strict-Transport-Security,
Referrer-Policy, and Set-Cookie attributes from that same selected response. It
can also reduce a CSP meta policy from the already-captured homepage to fixed
qualification metadata. The page policy qualifies an inline-script header
finding only when it is fully parsed inside the explicit document head before
any script; later, malformed, or capped policies remain non-authoritative. It
retains only fixed policy finding identifiers, bounded policy and cookie counts,
component health, and limitations. Complete response or meta policies, cookie
names and values, paths, domains, nonces, hashes, and reporting endpoints are
discarded. Header absence and policy findings are not maliciousness or
vulnerability verdicts and do not contribute to Risk scoring. A response can
still establish web-service activity when its body is unavailable for HTML
inspection.

The selected response can also carry nested `deliveryMetadata` version 1.
This reduces Content-Encoding, Cache-Control, Age, ETag, Last-Modified, and
Expires to fixed states, allowlisted tokens, bounded seconds, and
presence/validity markers. Raw header and validator values are discarded, and
no compression ratio is derived. These point-in-time declarations do not prove
cache storage, transfer savings, delivery-provider identity, performance,
privacy, or safety.

Eligible captured HTML can carry nested `pageIdentity.publicationMetadata`
version 1. The shared bounded document parser retains only fixed robots and Twitter
Card declaration classes, heading counts, image alternative-text categories,
and conservative explicit-head static blocking candidates. Raw declarations,
titles, handles, URLs, image text, and resource paths are discarded. Partial
captures remain partial; these observations are not indexing, accessibility,
performance, identity, ownership, safety, or maliciousness conclusions.

## Evidence export and privacy boundary

Lookup evidence uses schema `whoisleuth.lookup-evidence`. Exact v1 version 26,
supported v2 versions 27–32, and current version 33 form its complete durable reader
boundary. Version 27 added bounded homepage publication and delivery/cache
metadata and the privacy-minimised registration projection. Version 28 adds a
bounded registrar-standing projection from the checked-in IANA registrar-ID and
current-year ICANN compliance-notice catalogues. Version 29 adds the explicit
DNS, TLS and web observation hostname. Registration identity stays separately
attributed; readers preserve the registrable-domain scope of older captures.
Version 30 adds attributed form destinations. Version 31 retains the WHOIS
registration classification separately from collection completion. Version 32 attributes the lifecycle to its publication and
interprets pending deletion alongside redemption and pending restoration.
Its comparison and insights must both follow the current derivation.
Versions 26–31 keep their original registry-insight derivation when replayed.
Version 33 adds `timeStatus` to each RDAP and WHOIS diagnostic, including
the optional registrar diagnostic. `accepted` means the time passed its
own collector's cutoff. `legacy` identifies a retained timestamp for
which the original collector did not record that check. `missing` and
`rejected` carry no publication time. Check the source against its
original capture boundary when present, before checking the export clock.
If an otherwise valid source time falls after the export, `after_export`
retains that discrepancy in `reportedAt` for display only. The source
remains partial, its observation time stays empty and the export time
does not move. Individual WHOIS hop times remain
separate context. In older exports, a partial source with a timestamp
but a cleared diagnostic cannot date a recovery, expiry or DNS change.
Other observation families use the same bounds. Schema 33 records exceptions
under `diagnostics.clockIssues`, keyed by source. A rejected clock carries
only `timeStatus: rejected`. A source later than the export can carry
`timeStatus: after_export` and a canonical `reportedAt` for context only.
Neither case supplies an observation time. Collection outcomes remain
distinct from whether an observation can be dated. Registrar standing
depends on both reviews and is withheld as a unit if either is too late.
These checks do not treat certificate validity, registration events or
publisher update dates as collection clocks.
Other historical reader shapes
and unreleased checkpoints are unsupported.

The document can contain query context, explicitly projected diagnostics,
normalised sources, registry comparison, separately attributed authoritative
DNS comparison, local certificate-warning comparison, lifecycle and
publication-quality summaries, passive posture and technology indicators,
security.txt, reverse-DNS, network, structured-identity, credential-surface,
HTTPS service-binding, page, HTTP, DNS, and TLS evidence when the selected
Lookup represented them. Missing, partial, unavailable, direct no-data, and
failed observations remain distinct and do not change availability or Risk.

Versions 27–33 exclude raw RDAP payloads, expanded RDAP and WHOIS
contacts, vCards, entity inventories, attributed contact routes, request and
response headers, cookies, session and credential fields, URL credentials,
queries, and fragments. Positive source allowlists retain only reviewed
publication fields, while `registryContactsExcluded: true` records deliberate
contact omission without asserting that the source published no contact. Exact
v1 version 26 may contain public registry contact data and should be
reviewed before sharing. The file is generated locally and remains the user's
responsibility after download.

Registrar standing is keyed only when the normalised registration publications
provide one unambiguous numeric IANA ID. Lookup checks each retained
registrar-role entity and each of its public IDs, plus repeated WHOIS registrar
IDs. Leading zeroes do not distinguish IDs. Conflicts and incomplete
identifier inventories cannot decide standing or a change of registrar.
Multiple registrar entities make the name ambiguous, even if an older
Lookup also lists a single name. Such an observation cannot establish a
registrar change or an absence. A separate WHOIS publication can still
report its own name. Portable files omit the role inventory, so a missing
name alone cannot establish ambiguity. Historical documents can still be verified against
their recorded scalar ID; a conflicting retained identity is not promoted
again in replay. IANA accreditation status and ICANN
compliance actions remain separately attributed, dated and source-health aware.
They are operational provider context, not a registrar reputation score or
evidence that the target is malicious, safe, owned or controlled.

The same single IANA ID can match the checked-in registrar reporting-route
catalogue (`packages/investigation/registrar-reporting-routes.mts`). Each entry
records the registrar's own reporting page, a review date and a recheck deadline;
an entry past its deadline is withheld rather than shown. A matched route is
added to the Console's response routes and terminal Lookup output as a separately
attributed recipient. It is evaluated when displayed, is not part of the Lookup
response or exported evidence schema, and never replaces or reorders a route that
RDAP or WHOIS published. `npm run registrar:routes:check` validates the catalogue,
the offline source-health report flags it when a recheck is due, and
`npm run registrar:routes:review` lists the entries to reread. The CLI's offline
`registrar-route` command shows the same routes.

The IDN analysis carries its own `mappingVersion`. Mapping version
`tr39-18.0.0-bounded-ascii-v3` is a bounded, generated projection of Unicode
18.0.0 UTS #39 confusables plus the previously reviewed compatibility set.
Only single-code-point, IDNA-valid additions from approved scripts are eligible,
and per-letter and total caps apply before the mapping is checked in. The full
Unicode table is not part of the runtime bundle. Mapping changes can alter
which domains share a visual skeleton, so exported analyses must retain the
mapping version when present.

The local CLI `export` command can convert one bounded version-1, version-2 or version-3
`whoisleuth.cli.lookup` domain document into the same evidence schema without
making another request. CLI conversion retains the source material already in
that saved document but cannot add browser-only profile context, so its optional
IDN analysis is `null`.

The optional CLI Markdown and self-contained HTML renderings share one bounded
human-readable view of that JSON contract rather than defining additional
evidence schemas. Both escape upstream strings, disclose omitted list values,
and exclude raw RDAP JSON and full WHOIS responses. HTML adds no scripts,
forms, active links, or external resources and includes a restrictive embedded
Content Security Policy. The numbered contents match the included sections,
including optional registry evidence. Use heading navigation or Find to move
between them. Printed comparison tables repeat the column headings.
The versioned JSON package contains the complete
supported minimised evidence projection, not the original source payloads.
The Console's readable Markdown download uses a strict known-field projection
of the typed Lookup response. It is created entirely in the browser, makes no
network request, writes no browser-local record, and excludes raw registry and
provider payloads, WHOIS response bodies, expanded contacts, scripts, and
remote assets before formatting. Domain reports retain the shared registry,
WHOIS, lifecycle, Risk, and limitation summary. IP reports present normalised
network registration and bounded reverse-DNS context when collected. ASN
reports present normalised routing registration fields without inventing
reverse-DNS evidence. The separate JSON action retains the richer schema
contract described above.
When supported evidence retains a `diagnostics.registryAccess` object,
both readable formats include its bounded
suffix, WHOIS and RDAP access profiles, and limitation in collection
diagnostics. This remains collection context only and cannot decide
registration, availability, ownership, safety, or maliciousness. The readable
formats also include the bounded observed network registration and its
origin-host limitation when that source is present.

Supported evidence can also retain the bounded normalised security.txt source
from an explicitly requested deep Lookup. It excludes the response body and
does not make publication an authorisation, availability, or Risk signal.

Lookup evidence is a downloadable report contract, not a browser-local case
storage schema. Consumers must check `schema` and `schemaVersion`; an unknown
future version must not be silently interpreted as an older version.

Bulk responses, watchlists, and case snapshots retain compact derived evidence
only. Expanded contact inventories, raw RDAP JSON, raw WHOIS bodies, and endpoint
response payloads do not enter those browser-local stores. Exact public and
current Case and watchlist formats are listed in the
[portable compatibility reference](portable-domain-contracts.md).

## Compatibility rules

- New normalised fields are additive.
- Existing compatibility scalars and arrays retain their established meaning.
- Missing fields remain valid because registries publish different subsets.
- Malformed neighbours do not invalidate valid data.
- Cap flags describe normalised output completeness; they do not modify the raw
  evidence source.
- Fast mode remains WHOIS-free; its positive-only DNS-delegation fallback does
  not classify an absent delegation as availability. Compact mode remains
  raw-source-free.
- Unsupported future stored/exported schema versions must not overwrite local
  data.
