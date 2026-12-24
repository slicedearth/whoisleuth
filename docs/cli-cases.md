# Manage local Cases

[CLI guide](cli.md)

## Output and automation

### Local case files

Case backups can also retain typed per-sighting encounter/capture declarations:
channel, device class, declared country code, whether a reviewed path was
supplied, and a local capture-file reference. Missing historical declarations
stay unknown. These private fields survive ordinary Case and workspace backups
and internal Case packs; reports and trusted/public packs omit them.

Manual response scope is explicit and offline. `case incident-link` takes
`{"url":"https://example.test/reported-page"}`; use its retained ID to bind
`responseObjects` on `case action`. Each object contains `kind`, `identifier`
and `incidentTargetId` (null for the case domain or an associated hostname).
New URL objects must match that exact retained link. Exact historical identities
already retained in response records remain selectable after a link edit or
removal; they are not rebound to its replacement. An action may bind up to 20
objects; missing historical scope stays unknown.

`case action-event` takes `{"id":"action-id","transition":{...}}`, using
the same reviewed, authorised and manually submitted workflow as the console.
After submission, a typed `objectOutcome` such as `removed`, `restricted`,
`suspended`, `delisted`, `restored` or `disputed` requires explicit event
`responseObjects`: a partial receipt never applies to all objects by default.
Acknowledgement is a workflow event, not independently observed remediation.

A self-initiated correction uses a new `case action`, with `originActionId`
identifying the original action and `responseObjects` selecting a subset of that
delivery's exact objects. Its `correction` block identifies one delivery event,
packet digest/version and profile, plus the purpose (`correction` or
`retraction_request`), reason, previous and corrected statements, and retained
evidence-pin IDs. This is separate from `amendment`, which still requires an
actual provider-request event. The correction must match a retained typed packet
receipt on the selected delivery; a historical free-text digest alone is
insufficient. The usual recipient, authority and disclosure review then applies
to the new draft. The original packet and delivery remain unchanged.

`case recheck-question` saves `statement` and `recheck` comparison conditions.
Pins, questions and recheck input can retain one `responseObject`; exact-object
non-reproduction requires matching complete baseline/current evidence, a later
observation and comparable conditions. Hostname similarity is insufficient.
Independent removal, restriction, suspension, delisting, transfer and restoration
use those same comparison requirements. Disputes and warnings retain procedural
source attribution separately; provider claims are not independent observations.
`case close-object` requires one `responseObject` and the usual typed closure
reason/evidence links. It leaves the case and other objects unchanged.
All these JSON operations require `--input`, `--output`, deliberate file
replacement and the existing digest/lease checks. No report or request is sent.

#### Start a working file

Create a working file, inspect its case IDs, then append a note:

```sh
whoisleuth case open --domain example.test --title "Review the selected form" --output cases.json
whoisleuth case show cases.json
whoisleuth case note cases.json --note-file note.txt --output cases.json --force
```

Use `--case-id` when the file contains several cases. `open` reuses the selected
case; `--new-incident --title "Another incident"` creates a distinct ID for the
same domain. It does not open a browser or collect anything.

`pin`, `link`, `withdraw-link`, `assess` and `recheck` read a selected JSON file with `--input`:

```sh
whoisleuth case pin cases.json --input pin.json --output cases.json --force
whoisleuth case link cases.json --input relationship.json --output cases.json --force
whoisleuth case assess cases.json --input assessment.json --output cases.json --force
whoisleuth case recheck cases.json --input recheck.json --output cases.json --force
```

For `link`, use `fromPinId`, `toPinId`, `kind` (`derived_from` or
`shared_source`) and `basis`. `withdraw-link` takes the relationship `id` and
`reason`; its original declaration remains in the file. `case show` lists the
identities and `--json` includes the full history. A popularity rank recorded
from browser Bulk appears as analyst context with the list's SHA-256; it is not
evidence, and public `case-pack` output leaves it out.

A pin describes the supplied observation, not a new collection. For example:

```json
{
  "label": "Selected page observation",
  "value": "A form was retained in the supplied capture.",
  "source": "Analyst supplied capture",
  "observedAt": "2026-09-01T12:00:00.000Z",
  "completeness": "complete",
  "sourceState": "complete",
  "observationHostname": "example.test"
}
```

Supply an observation time only when known; use `null` otherwise. Describe
partial or unavailable evidence honestly. IDs and creation times are allocated
locally. Unknown fields, truncated values and unsupported formats are rejected.

#### Record an assessment and recheck

An assessment includes a reviewed disposition and reason, a summary, a rationale,
and evidence relationships. Replace `selected-pin-id` with an ID from `case show`:

```json
{
  "disposition": "suspicious",
  "reviewReasonCode": "other_reviewed",
  "summary": "Review the apparent credential request",
  "rationale": "The supplied observation needs independent corroboration.",
  "evidence": [{ "pinId": "selected-pin-id", "stance": "supports" }]
}
```

Each fact selects one retained `pinId` or a new `pin` object. Stances are
`supports`, `contradicts` or `unresolved`; at least one must support the decision.
Counterevidence and unresolved evidence remain linked, not discarded. Assessment
summary and rationale use single-line text; note files can contain paragraphs.

A recheck input contains `state`, `observedAt`, `completeness`, `source` and
`comparisonSummary`, with optional limitations and follow-up time. For example,
use `state: "unavailable"` and `completeness: "partial"` when a supplied capture
did not complete. `not_reproduced` requires a saved recheck question from the
case's console workflow, its exact `recheck` context, the target
`observationHostname`, a complete later observation where a baseline exists,
and `conditionsMatch: "comparable"`. It never means global removal or takedown.

Mutations require an explicit output path and write the complete current case
export. They never prune old evidence to fit. Input formatting may use up to
16 MiB; the canonical store remains limited to 4 MiB and 500 cases. `show --json`
can export a selected subset to a **different** path. Ordinary case imports also
allow 16 MiB for formatting and export metadata; the stored-data limit remains
4 MiB. Case packs retain their separate 25-case selection and 4-MiB source-file
limits, and include generated reports within the bounded import allowance.

`show` reports the exact file digest. Add `--expect-file-digest sha256:<digest>`
to reject a file changed since that review. Source/output locks and atomic
replacement also detect changes during execution. After an interrupted process,
inspect its adjacent `.workflow.lock` before deliberately removing it. Validation
or conflict failures leave the case file unchanged and return 2. Filesystem
publication failures return 3.

Working files contain private analyst content and file references, not attachment
bytes. Use `case-pack` for a reviewed audience projection and a separate evidence
package for selected original files. Nothing is uploaded or reported automatically.

#### Compare a response with recorded deliveries

To see what changed since a packet was sent, compare it with the packet prepared
now. `--receipt-digest` takes the packet digest recorded on the delivery receipt
and checks the baseline first:

```sh
whoisleuth case compare sent-packet.json --input current-packet.json \
  --receipt-digest <64-hex receipt digest>
```

If you kept the sent packet in an evidence package, first use
`verify-artifact --package --json` to identify its entry, then select it explicitly:

```sh
whoisleuth case compare sent.zip --manifest-entry artifact-2 \
  --receipt-digest "$RECEIPT_DIGEST" --input current-packet.json
```

Set `RECEIPT_DIGEST` to the digest from the recorded delivery. For an encrypted
baseline use the `.wlep` file and `--passphrase-file ./passphrase.txt` for both
commands. The package and selected packet are checked without extracting files;
the comparison's baseline file digest identifies the packet bytes, not the ZIP.

To compare two recorded deliveries, provide each receipt digest. The second
packet can be standalone JSON or an explicitly selected entry from a separate
ZIP or WLEP package:

```sh
whoisleuth case compare first.zip --manifest-entry artifact-2 \
  --receipt-digest "$FIRST_RECEIPT_DIGEST" --input second.wlep \
  --comparison-manifest-entry artifact-1 --comparison-receipt-digest "$SECOND_RECEIPT_DIGEST" \
  --comparison-passphrase-file ./comparison-passphrase.txt --json
```

Either side can be encrypted with its own passphrase file. The report adds a
`comparisonReceipt` result only when the second digest was supplied.

`case compare` also accepts two exports of one Case. Changes are grouped into
claims and evidence, recipient and disclosure scope, and issuance details such
as the generation time. Only fields, record IDs and change states are printed;
add `--show-values` to include the values. Add `--browse` to navigate and search
the same groups in an interactive terminal (press `?` for keys). For scripts,
omit `--browse` and use `--json` for the versioned `whoisleuth.cli.case-compare`
report. An entry only in the baseline is absent
from the comparison copy, not deleted from the Case. A packet that does not
match its supplied receipt is reported without comparing and returns 4; an unreadable or
mismatched pair of files returns 2. A matching digest identifies the packet
recorded for the delivery, not its receipt by the recipient.

---

[CLI guide](cli.md) · Next: [Check portable evidence files](cli-packages.md)
