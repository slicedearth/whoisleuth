# Selected-input indicators and internal containment

Message intake remains local and inert. It does not resolve indicators, open
links, consult reputation services, execute attachments or apply controls.

Calendar attachment URLs are supplied references, not inspected documents.
The report counts these and inline or unsupported attachments as unreviewed.
For URLs embedded in other links, the review shows the supplied origin and
encoded destination separately. Neither proves a redirect was followed.

For two to twelve selected EML files (16 MiB combined), open **Compare
forwarded email files** under the email input. The comparison groups only
byte-identical whole emails or attached emails read by the existing MIME
reader. It does not group similar subjects, shared non-email attachments or
recipients. Open one source file in the normal local review when ready;
comparison results and files are cleared when you close the comparison.

## Payment changes

In Lookup, open **Review a payment change** and select an earlier file you
already trust and the new request. The local comparison reads labelled BSB and
account pairs, IBANs and international callback numbers from extracted PDF or
plain text or a single-part EML body; for EML it also compares the outer Reply-To
domain. Multipart email bodies are not combined or compared; select the invoice
separately. The review names each source location without displaying its full
value. It does not OCR scans, review attachments, resolve contacts or verify account ownership.
Missing, incomplete and conflicting inputs are not treated as matches. Confirm
changes with an independently sourced contact, even if the sender looks familiar.
Closing the review clears the files and comparison; neither is saved.

## Check an original DKIM signature

After reviewing a selected EML, open **Verify an original DKIM signature**.
Supply an independently obtained public key declaration using the same input as
the [offline CLI verifier](cli.md#message-header-review). No DNS query is made.
Verification applies to the selected signature and exact original message:
reported receiver claims remain separate, and the signature check is not saved
with an intake report or Case. A key that cannot be obtained independently
does not become a failed signature. A verified signature does not approve
the sender's request or establish the key's current publication.

## Preview ARC header structure

After reviewing a selected EML, open **Preview ARC header structure**. Its
ARC-Seal, ARC-Message-Signature and ARC-Authentication-Results headers are
grouped by instance within each message part, using the same local parser and
limits as the review. Each instance shows whether it has one of each header, an
incomplete set or duplicates, and missing instances in the sequence are listed.
Headers without a readable instance, with an instance outside 1–50, with
unreadable tags or with an algorithm other than `rsa-sha256` are listed
separately as structure that could not be grouped or is unsupported. What the
headers report, such as a seal's `cv=` value and stated method results, sits
behind its own disclosure and is labelled as not verified. Results are read with
the same Authentication-Results reader as the review: only a method and result
at the start of a top-level clause count, so text inside comments or quoted
reasons is never a result, and a malformed or clipped clause is listed as a
structure issue instead of being read. A results header whose complete `i=`
first segment can be read, including one with a balanced comment, still counts
towards that instance even when the rest cannot, so a
second, malformed header makes the set a duplicate and neither header's results
are shown; a header whose instance cannot be read stays ungrouped and the
review is marked partial. When an instance's results include a method, method
version or result outside the preview, or more than the 16 listed, the listed
results are marked partial and the omitted values are not shown. No key is looked up,
no signature is verified, no sealer is trusted and forwarding is not inferred.
The preview keeps no header text and is not part of the intake report, its
download or a saved Case.

## Source-linked indicator review

Version 2 of `whoisleuth.message-intake` adds literal IPv4/IPv6 observations and
explicitly labelled MD5, SHA-1 and SHA-256 strings from selected plain text,
message body text, supported calendar fields and extracted document text.
Private and reserved addresses are valid textual observations, not permission
to contact them. A labelled hash string is a supplied claim, not proof that a
file has that digest. Bare opaque hexadecimal values are not interpreted.

Each indicator identifies its input/message/document part and page when known.
The review retains the source-byte and part digests separately. Identical values
from different parts remain separately attributed; repeated identical values
within one part are deduplicated. The UI can copy a source citation. Indicators
are not added to Lookup targets and do not become a risk score or finding.

Complete URL spans, address local parts, recognised credential-bearing lines,
message headers and QR payloads are not scanned for indicators. MIME HTML
extraction also excludes script and style nodes. Explicit plaintext is literal
supplied text: an IP inside a pasted code snippet can be an inert observation;
the code is never executed. Phone candidates have their own stricter markup
exclusions. HAR and identity-event imports keep their existing restricted
projections: no broad scan of their original fields occurs. Extraction is
limited to 512 observations, 4,096 candidate checks and 2,097,152 text code
units across an input. Reached bounds are partial coverage, never proof that
no further indicators exist.

Version-1 reports remain readable without invented indicator coverage. Their
original source digests do not acquire new observations retrospectively.

### Supplied phone candidates

Plain-text intake can also identify possible telephone numbers, including a
support number in a supplied snippet with no link. Candidates are review leads:
they do not authenticate a caller, identify an operator or establish wrongdoing.
No number is dialled, resolved or checked against a reputation service.

Review and select each observation deliberately before including it in a saved
review. Unselected candidates remain transient. The selected observation keeps
its original spelling, source digest and exact text range, not the surrounding
snippet. Text ranges use zero-based, end-exclusive UTF-16 code-unit offsets;
supplementary characters occupy two units. A declared source time is separate
from the local review time. Identify manual transcription or OCR-derived text
when that is how the supplied text was obtained.

When no web link was extracted, keep the standalone review or attach it to a
relevant Case; do not supply a substitute domain. **Show exact passages in the
selected original** checks the source digest before showing bounded text around
the applied ranges. The private passages are not included in a download, a
printed review or a saved Case. In the CLI, add `--locate-selected` to a plaintext
file review with version-2 selections to show the passages in terminal output.

The browser provides a shared declaration for selected occurrences. Open
**Declaration for candidate** to override a source label, role, observation time
or text basis for one occurrence. Apply or clear edits before saving or
downloading; only equivalent numbers with equivalent declarations share a group.

An advertised support contact and a sender or caller-ID claim describe different
roles; neither verifies ownership. International formatting can be compared only
where its prefix and supported separators permit a defensible normalisation.
National-format numbers, conflicting country context and unsupported characters
remain uncertain. Extensions are separate, not appended to the destination.
Dates, identifiers and unsupported forms must not be treated as verified numbers.

Selected numbers can still be private contacts. Review the selected content
before saving or sharing it. Ordinary public/trusted Case projections do not
include the private intake attachment; domain-focused interchange does not invent
a telephone mapping. A missing exported phone observation is not evidence that
none was supplied.

### Compare a displayed claim with a supplied destination

Use the intake's manual destination comparison when supplied ad, search or
screenshot material shows one destination and a separate source supplies another.
Identify each source, any known observation time, and whether its text is a claim,
transcription or supplied observation. The comparison uses the same safe hostname
parsing as an HTML link's displayed-host comparison.

Review the exact hostname and registrable boundary. A hostname such as
`store.example.test.attacker.invalid` is not `store.example.test`. Legitimate
tracking destinations can also differ. Missing, malformed or credential-bearing
input leaves insufficient evidence rather than inventing a redirect chain.

Exact entered URLs stay in the private transient view. Retained output uses the
minimised hostname/origin projection and supplied qualifications, not private
paths, query values or fragments. Comparing the pair never follows either URL
and does not establish that a redirect occurred.

## Optional distribution declarations

After reviewing input in Lookup or a Case, open **Declare distribution
context**. Supply a channel, non-sensitive source label and optional declared
time, reference, observer and vantage labels. Apply or clear changed declarations
before saving or downloading. These are analyst claims, not verified delivery,
capture conditions, network location or independent collection. The local review
time remains separate from a declared observation time.

The CLI accepts the same explicit declaration:

```sh
whoisleuth intake text selected.txt --intake-context context.json --json
```

```json
{
  "schema": "whoisleuth.intake-context",
  "version": 1,
  "context": {
    "channel": "sms",
    "observedAt": "2026-01-02T03:04:05.000Z",
    "sourceLabel": "Reported message",
    "reference": "CASE-17",
    "observerLabel": "Reviewer A",
    "vantageLabel": "Selected device"
  }
}
```

The separate context file is limited to 8 KiB; stdin is not accepted for it.
Use `null` for unknown optional values. Channels are `email`, `sms`, `messaging`,
`social`, `advertisement`, `website`, `document`, `other` and `unknown`.
Do not supply credentials, recipients, personal account identifiers or exact
URLs in labels. All declarations are included in the downloaded or deliberately
retained review. The Case summary pin contains counts and the report identity,
not the indicator values or declaration text. Retaining original input remains
a separate choice.

### Select phone observations in the CLI

First run `whoisleuth intake text selected.txt --json`. Standard error shows a
candidate count, the full source digest, UTF-16 ranges and uncertainty, but not
the numbers themselves. JSON output excludes unselected candidates. `--quiet`
suppresses this discovery guidance. Inspect the corresponding text in your
selected file before choosing a range.

A version-2 context file binds selections to those exact input bytes. For
example, a file containing `Support: +1 202 555 0107` followed by one LF newline
has this selection:

```json
{
  "schema": "whoisleuth.intake-context",
  "version": 2,
  "context": null,
  "review": {
    "sourceDigestSha256": "sha256:4ff4224ff4ed496fb67fa2ccb25f87b284d1d291f8e79b57646d6c32700eeb52",
    "phones": [{
      "start": 9,
      "end": 24,
      "declaration": {
        "sourceLabel": "Selected support snippet",
        "observedAt": null,
        "basis": "supplied_text",
        "role": "advertised_support_contact",
        "countryCallingCode": null
      }
    }],
    "destinationPair": null
  }
}
```

Run the earlier `--intake-context context.json` command to include that selected
observation. A changed file or incorrect range is rejected; obtain its current
digest and review it again. `context` can also carry the existing distribution
declaration. Version-1 context files remain supported.

## Selected internal containment handoff

In **Case → Response → Account and device recovery**, open **Prepare an internal
containment handoff**. Select retained next-step assertions and, independently,
their linked evidence pins. Choose security operations, identity response,
endpoint response or network response for tailored review guidance.

The preview displays the selected statements, rationale, recorded state,
times, pin values and source metadata. **Exact JSON disclosure** exposes the
complete download, including selected pin scope, provenance and recheck fields.
Supports, contradicts, unresolved and
unrecorded relationships remain distinct. A linked pin that is not selected is
not silently included; an unavailable referenced pin remains unavailable.
The handoff is limited to 20 requests, 40 pins and 128 KiB, with no silent
truncation. No original file bytes or unrelated Case notes, title, contacts,
recipient values, assertions or pins are included.

Review the audience disclosure before copy, download or explicit retention.
Internal and trusted audiences use the existing Case disclosure policy. Public
preview excludes internal requests and supporting pins and cannot produce a
containment export. Selected analyst text may still be sensitive: minimisation
does not provide anonymisation. Saving uses an ordinary retained Case file and
a source-hashed summary pin, not another task or state store.

The existing `review-evidence` CLI command accepts an equivalent selected input:

```json
{
  "schema": "whoisleuth.internal-containment.input",
  "version": 1,
  "caseExport": { "version": 18, "cases": [] },
  "caseId": "selected-case-id",
  "selection": {
    "audience": "internal",
    "recipientRole": "identity_response",
    "assertionIds": ["selected-next-step-id"],
    "evidencePinIds": ["selected-linked-pin-id"]
  },
  "disclosureReviewed": true
}
```

Replace the empty example with a supported ordinary Case export and exact
retained IDs after reviewing its selected content. The CLI does not write the
Case; `--strict-exit` returns 4 when selected supporting context is incomplete.
Output uses `whoisleuth.internal-containment` version 1 inside the existing
offline-review envelope. Neither external resolution nor a resolved Case closes
an open internal request. The handoff performs no assignment, notification,
blocking, credential change, isolation or other containment action.

## Containment rehearsal

In **Case → Response**, open **Rehearse a proposed containment control**. Select
retained exact objects as the reported targets, add up to 20 protected
references (an exact URL or hostname with a short label), then describe one
literal rule. The `host-url-path-v1` profile supports three layers, each limited
to what it can see:

| Layer | Sees | Scopes |
| --- | --- | --- |
| DNS resolver policy | The queried hostname only | Exactly this host, or the host and every subdomain |
| Connection host | The requested hostname; not HTTPS paths | Exactly this host, or the host and every subdomain |
| HTTP URL policy | Scheme, host, port and path | Exact URL, or a path prefix at a real segment boundary |

A path prefix of `/login` matches `/login` and `/login/verify` but not `/login2`;
a prefix ending in `/` does not match the bare path. Hosts are canonicalised and
paths are compared case-sensitively after dot-segment resolution; queries are
never evaluated. HTTPS inputs are tested against a path rule only when you
declare that the layer can read HTTPS paths.

The result leads with what needs action: protected references the rule matches,
reported objects it misses and inputs that cannot be tested, followed by the
intended matches and the references it does not match. Wildcards, regular
expressions, unknown scopes, unsupported layers, credentials and address
literals are never interpreted: they are reported as not assessed or cannot be
tested, never as a miss or a safe result. No result claims enforcement,
blocking or protection for traffic, paths or hosts you did not select.

For example, on `shared.example` a DNS resolver rule for the exact host matches
both the reported `/login/verify` page and a protected `/support/help` page. An
HTTP URL rule with the path prefix `/login` distinguishes the two selected
paths, without saying anything about other paths on the host.

The result names only the parts the profile admitted: host, scheme and port,
plus the path if you choose **Include exact paths**; otherwise each path is a
SHA-256 digest. A query is shown only as "query present". Rejected rule values,
unreadable references, credentials, queries and fragments are never included,
in the browser, a download, a retained copy or the command-line output. Digests
let a later review compare exact paths; they are not anonymisation for short or
guessable paths. Download the rehearsal, or confirm the review and **Save reviewed
proposal in Case**: it becomes an ordinary retained Case file with a summary
pin. A later change is saved as a new proposal; an earlier one is not rewritten.

### Private DNS exposure replay

Inside the rehearsal, **Replay private DNS exposure for a cohort** reads one
Zeek DNS JSON Lines excerpt (up to 500 rows and 384 KiB) for up to 20 exact
hostnames from the Case, its exact objects, pinned observations and, if you ask,
campaigns that include the Case domain. A time window is required. Each
hostname shows its matching rows, times, question types, response codes and
whether answer lists were recorded, plus sensor names from the `_system_name`
log-extension column for those cohort rows only. Exclusions are counted: rows
outside the window, unreadable rows and rows for unrelated hostnames; for the
whole excerpt only counts are kept, never another hostname's sensor or times.
Example rows and tallies are bounded so the result always fits its 96 KiB
file; anything trimmed is counted and shown as not listed or not kept.

Counts are rows, not people. A hostname with no rows was not seen in the
examined rows; that is not evidence of no exposure. DNS questions are not page
visits, sign-ins or compromise, and they never show which URL path was
requested, so a path rule is shown as **DNS rows cannot verify URL-path impact**.
The minimised result drops client identifiers, addresses, ports, connection
identifiers, answer values and unrelated rows, and the file is not retained.
It enters the rehearsal only after **Use these minimised rows in the rehearsal**.

### Independent outcome review

After saving a reviewed proposal, open **Review a containment outcome
independently** in the same section, read the retained proposals and select
one. Only rehearsal files saved with their own review summary are offered; a
file with the expected name alone is not treated as a reviewed proposal. For
each reported object, the review keeps three columns apart: what the proposal
planned, what was reported and what later observations show.

A report is linked to the proposal only when you record the action event with
the exact object in its scope and cite the proposal's **Local review summary**
pin as the event's evidence. Recorded deliveries, acknowledgements, containing
actions (removed, restricted, suspended or delisted, or a provider-reported
resolution) and other or contrary responses stay separate. Other scoped events
are shown as context, and events without a recorded object scope are counted
but not associated. Timing alone never links a report to a proposal, and events
recorded after the review time are left out of that review and counted separately.

Only a complete observation of the same exact object, with comparable recorded
recheck conditions, measured after the proposal was retained, after any linked
containing-action report and no later than the review, counts as independent
support. It is described as a later change, never as proof of enforcement or of
what caused it. Earlier or partial observations, those without recorded
conditions and host-level observations of a URL stay visible but unassessed.
Other proposals naming the same object are context only. The review and its
exports exclude observations made or recorded and proposals retained after the review
time. An earlier proposal and its reviews are never rewritten. An
acknowledgement never closes the Case, and the review changes no action,
request, closure or Case status. If the Case or its retained proposals change,
the loaded list and comparison are withdrawn until you read them again.
**Save outcome review in Case** retains it as another ordinary Case file.

### Command line

`review-evidence` reads the same evaluator offline:

```json
{
  "schema": "whoisleuth.containment-rehearsal.input",
  "version": 1,
  "caseExport": { "version": 24, "cases": [] },
  "caseId": "selected-case-id",
  "selection": {
    "reportedObjects": [{ "kind": "page", "identifier": "https://shared.example/login/verify", "incidentTargetId": "target-id" }],
    "protectedReferences": [{ "label": "Customer support page", "reference": "https://shared.example/support/help" }],
    "control": { "layer": "http_url", "scope": "path_prefix", "value": "https://shared.example/login", "httpsPathVisibility": "declared" },
    "exposure": null,
    "includeExactPaths": false
  }
}
```

Use a supported Case export and exact retained objects. `exposure` may hold a
downloaded `whoisleuth.dns-exposure-replay` version-1 result. Output uses
`whoisleuth.containment-rehearsal` version 1 inside the offline-review envelope;
`--strict-exit` returns 4 unless every selected input is distinguished.
