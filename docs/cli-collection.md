# Choose sources and collection boundaries

[CLI guide](cli.md)

## Collection boundaries

For an explicit inherited-policy and direct parent-delegation review, use
`whoisleuth posture example.test --include-inherited-dns --json`. Without that
option, posture collection keeps its existing exact-name scope. The extra
results distinguish recursive policy publication from sampled parent referrals;
they do not establish name existence, message authentication or DNSSEC validity.
The machine-readable posture document keeps its existing versioned fields;
the website's transient structured policy scope is not included in that export.

| Mode | Behaviour |
| --- | --- |
| Fast Lookup | Registration first. For domains, DNS delegation may be checked if RDAP provides no usable record. No WHOIS, website or TLS collection. |
| Deep Lookup | Explicit RDAP, WHOIS, DNS, website, TLS, registrar-RDAP and observed-network collection where applicable. |
| Compact Deep Bulk | Comparison fields from shared Lookup orchestration, omitting full-only collectors and response fields. |
| Offline | Reads only the named local artefact, stdin or built-in catalogue. |
| Authorised active | Requires its dedicated command and per-run owned-or-authorised acknowledgement. |

Networked commands run from the local machine and contact the sources named in
their focused help. They do not use the hosted login or hosted usage controls.
`lookup --plan` lists planned source families and disclosure targets before
collection. An example target such as `example.test` is reserved for practice;
the plan describes requests without sending them or saying they would succeed.
`doctor` is offline unless `--network` is selected. With `--upgrade-from`, it
runs no checks and gives a [fixed list of changes for scripts](cli.md#check-scripts-after-an-upgrade).

For troubleshooting that you intend to share, use
`whoisleuth doctor --summary-json > diagnostics.json`. This summary keeps numeric
CLI/Node versions, fixed check codes and public format identifiers from the command
catalogue. Those identifiers describe declared formats, not a compatibility test.
Targets, URLs, filenames, paths, user names, credentials, headers, timestamps and
free-form diagnostic details are omitted. Version prerelease/build metadata is
also omitted. Normal terminal and `--json` diagnostics can include error details;
inspect them before sharing. The summary does not enable network checks or upload
anything, and it has the same success/partial exit behaviour as the detailed report.

Deep Lookup reports IPv4 and IPv6 results separately, including empty answers,
NODATA, resolver-reported missing names and query failures. These outcomes remain
distinct in evidence exports; none alone establishes domain removal.

### Compare selected resolvers and archive records

For a separate resolver comparison, explicitly select both supported providers:

```sh
whoisleuth resolver-compare host.example.test --resolvers cloudflare,google --json
```

This sends A and AAAA questions over HTTPS to the selected resolvers, with four
requests maximum, no retries and a ten-second deadline. It does not contact the
target or run automatically in Lookup, Bulk or monitoring. Each question retains
its outcome. A single unbranched CNAME chain of up to eight names is followed
within each resolver's own answer and reported per resolver, so answers for an
aliased hostname remain comparable. DNAME, branching, looping or other-name
answers, truncation, missing negative proof and failed queries do not become
empty agreement. Exit `4` means some comparison evidence is incomplete;
different complete answers still exit `0`. Agreement is not authoritative truth,
local DNSSEC validation or a safety verdict. Provider privacy policies apply.

To see when the Internet Archive first and last recorded a domain's homepage:

```sh
whoisleuth archive-history example.test --json
```

This sends the domain in two requests, with no retries and a twelve-second
deadline, and keeps capture times and recorded HTTP statuses, not page content.
Exit `4` means a query failed or timed out; no capture is a complete answer. A
capture does not establish ownership or continuous operation.

To check whether a name was observed before its current registration, compare a
saved Lookup or evidence export with either or both results, offline:

```sh
whoisleuth prior-registration lookup.json --ct-results ct.json --archive-history archive.json
```

`ct.json` is written by `ct-search --json` and `archive.json` by
`archive-history --json`. An observation more than 48 hours before the registry
creation date suggests an earlier registration of the name; it does not identify
a previous or current owner, a transfer or intent, and no earlier observation
does not show that the current registration is the first. Browser Bulk review
and Lookup's web archive panel use the same comparison. `firstObservedAt` and
`lastObservedAt` in `ct-search` output are always log observation times. When
some certificates have no published log time, a match also carries
`firstValidFrom` and `lastValidFrom`; terminal output shows them as `Valid from`.
The comparison reports a validity start only as context, because it dates a
certificate rather than a public observation of the name, so it never shows an
earlier registration on its own.

### Watch a brand keyword

To watch a brand keyword for certificates naming domains you have not seen,
keep unfiltered JSON output and pass the previous file on the next run:

```sh
whoisleuth ct-search "example brand" --json --output ct-earlier.json
whoisleuth ct-search "example brand" --previous ct-earlier.json --json --output ct-current.json
```

`--previous` reads only an earlier ct-search output for the same keyword and
adds a `previous` section: registrable domains absent from it are not
previously listed, alongside continuing and no-longer-listed counts.
Use `--new-only` when you only want to view matches, hosts and issuance groups
involving those domains. Its filtered output cannot be reused as a baseline.
The earlier file is never modified and no state is written; a filtered,
mismatched or invalid file stops before any request. Not previously listed
means absent from the earlier bounded result, not newly issued, registered or
malicious, and a truncated result on either side leaves the classification
incomplete. Discover's certificate search keeps the same kind of per-query
history in the browser.

### Selected network-directory context

```sh
whoisleuth peeringdb-context AS64496 --permitted-use
```

This optional local command sends one ASN to PeeringDB and displays minimal
community-maintained network, scope, peering-policy and source-update context.
It makes one request, without contact expansion, retries, a cache or export file.
No directory entry means only that no matching entry was returned; a failed
request exits `4`, not a registration or reachability verdict. Directory text
with control, invisible or bidirectional formatting characters is reported as an
invalid response rather than displayed. Quiet mode retains that exit behaviour.
Normal lookups do not invoke it.

Before using it, confirm your operational purpose is permitted or you already
have the provider’s permission under its [acceptable-use policy](https://www.peeringdb.com/aup).
The acknowledgement grants no rights. The website retains its direct-source
pivot; this client does not enable hosted redistribution or bulk acquisition.

Plans are target-specific: Fast IP and ASN plans contain RDAP only; Deep IP
adds WHOIS and eligible reverse DNS, while Deep ASN adds WHOIS. Domain-only web,
TLS and selected intelligence do not apply to address or ASN targets.
Plans do not probe source health or measure remaining quota, cost, result fan-out
or exact request counts. CLI configuration profiles repeat supported settings;
optional selections made on the website do not transfer to a CLI command.
For completed website results, see [Source quality](https://github.com/slicedearth/whoisleuth/blob/main/docs/application-guide.md#lookup).

### Message and link intake

Use `intake email message.eml --json` for MIME email and nested messages,
`intake calendar invitation.ics`, `intake qr selected.png`, or `intake text`
with text on standard input. These commands never open a destination or execute
supplied content. Output compares displayed and actual hosts, retains reported
header authentication and interprets supplied authorisation parameters without
retaining URL tokens. The source hash identifies the original bytes.
Defanged schemes and hosts are accepted, including `hxxps[:]//host[.]example`.
Path, query and fragment characters keep their supplied meaning; text scanning
removes unmatched surrounding prose brackets, while explicit links remain exact.

Add a repeatable `--reported-action`, such as `entered_device_code` or
`granted_consent`, to include account-recovery guidance based on an explicitly
reported action. The report does not infer a stolen session from domain evidence.
`--strict-exit` returns 4 for a partial review. QR review supports still PNGs;
no decoded result is not proof that a symbol is absent.
Excluded links and unsupported QR payloads make the review partial, with
category counts rather than private payload text. Bare QR hostnames are not
automatically treated as URLs.

Current message-intake reports also retain bounded literal IPv4/IPv6 and
explicitly labelled MD5, SHA-1 and SHA-256 observations from supported body and
document text. Each observation links to its selected source part and digest;
it is not a Lookup target, file identification or threat verdict. Complete URLs,
message headers, QR payloads, HAR and identity-event fields are excluded from
this text scan. Historical version-1 reports do not acquire new observations.

Use `intake text selected.txt --intake-context context.json --json` to add an
explicit analyst-supplied distribution declaration. The separate context file
is limited to 8 KiB and cannot use stdin. Its channel, non-sensitive source
label and optional declared time, reference, observer and vantage labels are
included in the output, not verified as delivery or capture conditions. See
[selected-input indicators and declarations](offline-intake-context.md) for the
exact schema, privacy exclusions and extraction bounds.

Plain-text phone discovery reports only candidate counts, the source digest and
UTF-16 selection ranges to standard error; unselected numbers do not enter JSON
output. Use a version-2 `--intake-context` file to select exact ranges and declare
their source, basis, role and known time. The same optional file can supply a
displayed/destination pair for local hostname comparison. See the
[selection example](offline-intake-context.md#select-phone-observations-in-the-cli).
`--quiet` suppresses discovery guidance, and `--strict-exit` reports partial
phone coverage as well as other incomplete intake work.

To locate applied phone ranges in the exact original, use
`intake text selected.txt --intake-context context.json --locate-selected`.
The private passages are terminal-only and may contain nearby sensitive text.
Review them locally; they are not part of the JSON report.

### Local IP-location database review

`review-evidence query.json --mmdb selected.mmdb --json --strict-exit` reads
one analyst-selected database locally. It never downloads, updates or transmits
the database. A current query uses this input:

```json
{
  "schema": "whoisleuth.local-mmdb-query",
  "version": 2,
  "address": "192.0.2.1",
  "sourceLabel": "Selected local database",
  "databaseVersion": "Analyst-declared edition",
  "license": "Analyst-declared licence",
  "freshnessPolicy": {
    "maxAgeDays": 90,
    "rationale": "Quarterly research review; recheck before operational use"
  }
}
```

Replace the reserved example address with the public IP under review. Reserved
and private addresses are unavailable in current reviews. Select and justify an
age limit appropriate to the task; the example is not a default or an accuracy
guarantee. The policy requires positive whole days and a plain-text rationale
of at most 240 characters. The command's review time is compared with the
intrinsic build time; a future build, stale database, unsupported format/type,
miss or unusable record cannot supply current location context. Malformed
fields remain unknown, with partial coverage when other useful fields survive.

Current output retains SHA-256 of the exact read bytes, byte length, intrinsic
database type, build time, binary format and IP version. Analyst source, version
and licence labels remain separate claims. Only coarse network, country, region,
city and ASN attribution can be returned; no raw record or local path is included.
The existing version-1 review envelope contains the self-described
`whoisleuth.local-mmdb-review` version-1 result. Reject future result versions
rather than treating them as current evidence.

The file must remain a regular, stable file of at most 512 MiB. After the bounded
read and digest, one disposable worker limits synchronous parsing and lookup to
ten seconds, with bounded heap/stack and an 8 KiB result. This is not a ten-second
whole-command or filesystem deadline. Default exit 0 means a report was produced;
`--strict-exit` returns 4 for unavailable or partial current reviews. Version-1
queries retain their historical JSON shape and exit behaviour, without intrinsic
metadata or freshness admission; terminal output identifies that limitation.

### Contextual reviews

`review-evidence` reviews bounded source-qualified infrastructure snapshots and explicit earlier/later comparisons offline. See [infrastructure observations](infrastructure-observations.md) for supported inputs and how to interpret their outcomes.

`review-evidence` also accepts [contextual review inputs](contextual-reviews.md)
for source-qualified incident sequences, retained domain history, platform-object continuity, authorised storefront
comparison and connector provenance. These workflows are offline; partial
context reviews return 4 when `--strict-exit` is selected. Browser-generated
reusable inputs use the same validators.

Domain-history input version 2 adds analyst-declared registration, deletion,
re-registration, transfer or review boundaries linked to retained snapshot or
pin IDs. Version 1 remains supported with its original output. Boundaries prompt
reassessment; they do not establish ownership or discard prior evidence.

`review-evidence containment.json --json --strict-exit` accepts a
`whoisleuth.internal-containment.input` version-1 document containing a supported
case export, selected next-step assertion and linked pin IDs, internal or trusted
audience, recipient role and an explicit disclosure-review acknowledgement.
It exports only that selected handoff, never writes the case or performs a
control. Missing or unselected supporting context stays partial (exit 4 under
`--strict-exit`), and a resolved case or provider outcome does not close an open
internal follow-up. See [internal containment](offline-intake-context.md#selected-internal-containment-handoff)
for the complete input and audience limitations.

`review-evidence rehearsal.json --json --strict-exit` accepts a
`whoisleuth.containment-rehearsal.input` version-1 document: a supported case
export, retained reported objects, protected references, one literal host or
URL-path rule and an optional minimised DNS exposure replay. It reports matches,
misses and inputs that cannot be tested. Output names only admitted hosts,
schemes and ports, adds exact paths only when `includeExactPaths` is true, never
includes rejected input, credentials, queries or fragments, and never asserts
enforcement. Under
`--strict-exit`, anything other than a rule that distinguishes every selected
input returns 4. See [containment rehearsal](offline-intake-context.md#containment-rehearsal).

### Registrar reporting routes

`registrar-route` shows the reviewed reporting route for one registrar IANA ID,
with what the registrar asks reporters to include. Without an ID it lists every
catalogued route and its recheck date. The command is offline, and a route past
its recheck date is withheld. Abuse contacts published in RDAP or WHOIS remain
the primary routes.

```bash
whoisleuth registrar-route 1068
whoisleuth registrar-route --json
```

### Message-header review

`mail-headers` parses only the bounded header block from a selected message file
or standard input. It extracts domain-only identity, reported SPF, DKIM, DMARC
and ARC states, exact-domain alignment, and the bounded `Received` route in its
reported order. It makes no request and does not retain address local parts,
display names, subject, body, attachments, or raw header values in its output.
Authentication states are header claims, not an independent DNS or
cryptographic validation, and alignment differences can be legitimate.
Both `mail-headers` and `intake email` preserve individual authentication header
positions and service identifiers. Evaluate the receiver boundary yourself; to
record trust in one exact header, add `--trusted-auth-header 1:3` (message part 1,
header 3). Repeat for separate headers. This annotates the supplied claim without
validating it or extending trust to matching service names or nested messages.

Use `verify-dkim message.eml selected-key.json --json --strict-exit` to
check one outer signature independently against a selected public key. Supply
the original CRLF message (up to 16 MiB) and a JSON file (up to 4 KiB) containing
`signingDomain`, `selector` and `publicKeySpkiBase64`. The last value is
the base64 DER SubjectPublicKeyInfo, not a private key or a whole DNS record.
Use an independently sourced key and the exact domain and selector it belongs
to. For multiple signatures, choose `--signature-index` in header order.

The command supports whole-body RSA-SHA256 with 1024–4096-bit keys and simple
or relaxed canonicalisation. Partial-body signatures are explicitly unavailable.
It reports covered field positions, a message digest and separate header and
body results; it does not print message content or key material. A match
does not check DNS publication, signing policy, expiry, sender identity or
authorisation. There are no requests. Under `--strict-exit`, a mismatch or
unavailable check returns 4; otherwise exit 0 only means a report was produced.

`intake pdf selected.pdf`, `intake docx selected.docx` and `intake har selected.har`
use the same offline review as the browser. Document results include part hashes,
page references and extraction coverage. Encrypted documents require a separately
decrypted copy; no password is requested. HAR results preserve file order and
reported timings, with unavailable values distinct from zero, and list the hosts
contacted, grouped by registrable domain with the page's domain separated from
other domains. When the archive records no document request, `--page-origin`
selects one recorded origin as the page for the terminal summary, labelled as
your selection. Neither document resources nor recorded requests are fetched. Add `--strict-exit` for exit 4 when
coverage is partial, and `--json` for the minimised report.

`intake identity events.json --json` reads an Entra sign-in `value` array or an
Okta System Log array. To record a scoped comparison, wrap the selected provider
records in this input (timestamps require an explicit timezone):

```json
{
  "schema": "whoisleuth.identity-events.input",
  "version": 1,
  "provider": "entra",
  "events": [],
  "match": {
    "applicationId": "11111111-1111-4111-8111-111111111111",
    "tenantId": null,
    "actorLabel": null,
    "startedAt": "2026-01-01T00:00:00Z",
    "endedAt": "2026-01-01T01:00:00Z"
  }
}
```

Replace `events` with the selected records. Actor labels apply only within that
file; missing fields stay unavailable. The source hash identifies the complete
selected file, including an envelope when supplied. No provider API is contacted.

---

[CLI guide](cli.md) · Next: [Manage local Cases](cli-cases.md)
