# Contextual evidence reviews

Cases → Evidence → **Specialist evidence reviews** offers incident-sequence, domain-history,
platform-object, storefront and connector reviews. Inputs stay in page memory until you
save or download. Saved reports use the existing Case attachment and evidence
summary controls; select the report file explicitly when preparing a response
packet. Switching tasks or Case sections preserves opened drafts; leaving the Case
discards them. Save the review in the Case, download its JSON, or print a summary.
Reusable inputs are a separate download. Storefront columns keep unreviewed fields
distinct from reviewed fields with no values; platform histories separate report
status, provider response and independent recheck. Sources and interpretation are
available beneath each review, with exact observation times and citation copying.

The CLI uses the same models:

```sh
whoisleuth review-evidence selected-input.json --json --strict-exit
```

Each input has `schema`, a supported `version` and `evidence`. Most inputs use
version 1; domain history also supports version 2 as described below. Unknown
versions and fields are rejected. Inputs are bounded to 16 MiB; each supplied context list permits
200 records. `--strict-exit` returns 4 for a partial contextual review. Neither
adapter contacts a destination or executes selected software.

## Incident sequence

Build an analyst-ordered sequence from retained Case pins, imported records and
reported actions. A retained pin supplies its own source, time, completeness and
limitations; unknown times stay unknown. Reordering is deliberate, and reversed
timestamps are flagged without rewriting the sequence. A displayed instruction
is not recorded as a person having followed it.

Schema: `whoisleuth.incident-sequence.input`. `evidence` is an array:

```json
{
  "schema": "whoisleuth.incident-sequence.input", "version": 1,
  "evidence": [{
    "id": "stage-1", "kind": "credential_entry", "basis": "reported_action",
    "description": "The reporter entered a password into the displayed form.",
    "occurredAt": null, "hostname": "example.test",
    "source": "Reporter interview", "reference": "interview-17",
    "referenceSha256": null, "completeness": "unknown",
    "limitations": ["Event time not supplied."]
  }]
}
```

Kinds cover messages, navigation, identity prompts, credential entry, consent,
browser instructions, clipboard events, local execution, payment, recovery and
other events. Basis is `retained_observation`, `imported_record` or
`reported_action`. Reference hashes identify the supplied record; they do not
authenticate its source. Save the reusable input with the review to continue
later. These stages never execute a command, submit a form or open a destination.

## Domain history and retirement

The Case view compares retained snapshots using the existing source, hostname,
scan-depth and model-version rules. Registration, DNS, mail and web changes are
shown alongside source-qualified certificate pins.
Registration and nameserver changes target the Case registration domain; mail
and web changes target the explicit observation hostname. Certificate pins keep
their own hostname, or an unknown target when none was retained. These targets
are preserved in review downloads, retained reports and print previews.
Equal-time observations are not ordered into a change sequence. Retired dependencies must involve the Case
domain or one of its hostnames. An expected window qualifies the review; it does
not approve a change automatically or establish transfer or takeover.
Review prompts connect comparable page, mail, delegation and registration changes
to the retained concern. Incomplete comparisons remain visible. A changed creation
date asks for reassessment of earlier decisions without asserting a new owner,
resetting a baseline or discarding history; expiry alone never establishes deletion.

Open **Retirement review checklist** for DNS-alias, recovery-email and retained
integration-reference prompts. Review the configuration you control, then use
the existing declaration form to record the affected hostnames, evidence family,
retirement time and source. The draft shows these details before you prepare a
review. Prefer a configuration or change-reference label; do not enter recovery
addresses, credentials or complete URLs. Reports with declared retired dependencies
include the same suggested next reviews in the browser and CLI. Suggestions do not
record checks as completed or establish takeover availability. Saving preserves
the source-qualified declaration, not confirmation that configuration was changed.

Schema: `whoisleuth.domain-history.input`. Its `evidence` contains:

- `caseExport`: an ordinary supported editable Case export, with `version` and
  `cases`; the exact existing Case reader rejects data loss or silent repair.
- `caseId`: the Case selected from that export.
- `declarations`: `expectedChanges` and `retiredDependencies` arrays; version 2
  also requires `registrationBoundaries`. Version 1 remains readable unchanged.

An expected change is `{family, start, end, reason}`. A retired dependency is
`{asset, dependency, family, retiredAt, source}`. Families are `registration`,
`dns`, `mail`, `certificate` and `web`; times are explicit ISO timestamps. The
reusable input download includes the selected Case and is not duplicated in
workspace storage when saving the report.

Version-2 registration boundaries are analyst declarations, not confirmed
registration epochs. Each has `{kind, occurredAt, source, rationale,
snapshotIds, evidencePinIds}`. Kinds are `registration_reported`,
`deletion_reported`, `reregistration_reported`, `transfer_reported` and
`review_boundary`. Supply an explicit ISO time and at least one exact reference
to a snapshot or evidence pin retained in the selected Case. References must be
unique; unavailable references fail rather than selecting a replacement.
Up to 40 boundaries and 20 references of each type per boundary are accepted.

The Case history form exposes the same declarations. Reports count retained
observations before and at/after a declared time without assigning ownership or
asserting that deletion, re-registration or transfer occurred. Earlier evidence,
decisions, exceptions and open follow-ups are not rewritten. Reports retain the
declared source and exact evidence references, and can be deliberately saved as
ordinary Case files. The reusable input remains a separate download containing
the selected Case, not an additional workspace copy.

Beside a dated exact-hostname sighting, select one saved domain history report
from the matched Case to compare its declarations with that evidence date. The
comparison checks the file’s saved byte length and digest and admits only
declared boundaries for the Case’s registration domain. It reads no other
saved attachment and does not save the comparison or update the source Case.

## Platform objects

Schema: `whoisleuth.platform-continuity.input`. `evidence` is an array:

```json
{
  "schema": "whoisleuth.platform-continuity.input",
  "version": 1,
  "evidence": [{
    "platformOrigin": "https://platform.example.test",
    "objectType": "extension", "objectId": "extension-17", "version": "1.0.0",
    "observedAt": "2026-09-22T00:00:00.000Z", "source": "Selected manifest",
    "report": "acknowledged", "providerOutcome": "provider_reports_resolved",
    "recheck": "not_checked", "recheckedAt": null
  }]
}
```

Object types include account, tenant, application, extension, package, page,
channel and post. Identity is scoped to platform origin and object type, not a
URL alone. Version is nullable. Report status is `not_reported`, `submitted` or
`acknowledged`. Provider outcomes and independent rechecks use the existing Case
response vocabulary. A recheck needs its own time; provider resolution does not
establish removal. Save or download the reusable input to add later observations.

## Storefronts

Schema: `whoisleuth.storefront-review.input`, version 2. `evidence` contains
`official`, `candidate`, `authorisedComparator: true`, `resellerStatus`,
`resellerSource` and `reference`. Version 1 inputs, without `reference`, remain
readable.
Reseller status is `authorised`, `not_authorised` or `unknown`; a non-unknown
declaration needs a source. Both observations use this shape:

```json
{
  "hostname": "shop.example.test",
  "observedAt": "2026-09-22T00:00:00.000Z", "source": "Selected capture",
  "brandNames": ["Example shop"], "contactDomains": ["example.test"],
  "policyHashes": null, "checkoutOrigins": ["https://checkout.example.test"],
  "paymentMethods": ["card"], "assetHashes": null
}
```

Null means not reviewed; an empty array means no values were recorded. Policy
and asset hashes are lowercase hexadecimal SHA-256. Checkout values are origins
only. Exact shared values are displayed without a combined scam score. Check
reseller, affiliate and regional-store authority before preparing a complaint.

`reference` is `null` or a third observation in the same shape: a known store on
the same platform or template, chosen by the analyst. For each category, values
the official and candidate share are split into those the reference also shows,
which may be template features of that example, and those only the official and
candidate share among the inspected examples. A category the reference did not
review stays unknown. One reference gives context, not proof of fraud or
authorisation.

The comparison labels each category by what the selected example shows. It does
not describe the whole platform:

- **Shared, also on the selected example**: every value the official and
  candidate share also appears on the reference, and any differing values do too.
- **Shared, not on the selected example**: the official and candidate share
  values the reference does not show.
- **Differences also seen on the selected example**: the official and candidate
  share no value, and every value that differs appears on the reference. This
  includes a value only one side recorded, where the other side was reviewed and
  recorded none.
- **Meaningful observed difference**: the official and candidate differ in values
  the reference does not show.
- **Could not compare**: a side was not reviewed, or neither recorded any values.
- **Not checked against an example**: no reference was supplied, or it did not
  review that category.

When a category has both a difference and distinctive shared values, the label
shows the difference. **Values behind this result** lists both. The labels are
display-only: the saved report, its schema and any scores are unchanged. They are
not calibrated against real storefronts and are not an accuracy measure.

## Connectors

Schema: `whoisleuth.connector-review.input`. `evidence` contains `current` and
nullable `previous` configuration objects, each with exactly one `mcpServers`
or `servers` map. Select that section rather than unrelated application settings.

```json
{
  "schema": "whoisleuth.connector-review.input", "version": 1,
  "evidence": {
    "current": {"mcpServers": {
      "remote": {"url": "https://connector.example.test/service"},
      "local": {"command": "npx", "args": ["--yes", "@example/connector@1.0.0"]}
    }},
    "previous": null
  }
}
```

The browser accepts the configuration itself. Reports retain names, endpoint
origins, executable basenames, recognised package identities, declared
capabilities and metadata counts. They exclude local paths, argument contents,
environment values, header values, authentication material and URL paths or
queries. Raw configuration is not saved with the report. Matching retained
metadata does not mean excluded values are unchanged. No command, connector,
tool, prompt or model is run; declarations are not negotiated capabilities or a
safety assessment.
