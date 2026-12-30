# WHOISleuth CLI

Investigate domains, IP addresses and ASNs from your terminal, review selected
local files, and prepare evidence for a browser or offline handoff. Networked
commands run from your computer; offline commands read selected local input.
The CLI does not use the hosted WHOISleuth login or workspace.

[CLI guide](https://github.com/slicedearth/whoisleuth/blob/main/docs/cli.md) ·
[Searchable commands](https://www.whoisleuth.com/cli/commands) ·
[Compatibility reference](https://github.com/slicedearth/whoisleuth/blob/main/docs/cli-reference.md)

## Install and update

Use Node.js 24 or later and npm. Install once:

```bash
npm install -g --ignore-scripts @slicedearth/whoisleuth-cli
```

Open the launcher in an interactive terminal:

```bash
whoisleuth
```

Type to filter, then press Enter to choose a task. To exit, type `q` and
press Enter. If your terminal shows help instead, run a command directly.

**Alternatively**, try the help without a global install:

```bash
npx --ignore-scripts @slicedearth/whoisleuth-cli --help
```

Both installation and npx can download the package. The help itself is offline.

Update an existing installation with
`npm install -g --ignore-scripts @slicedearth/whoisleuth-cli@latest`, then
check `whoisleuth --version` and `whoisleuth doctor` again. The package requires
no lifecycle scripts; its version follows the application version. If you have
scripts from release 2.14.0, `whoisleuth doctor --upgrade-from 2.14.0` lists what
changed and makes no requests.

## First commands

Browse the installed commands and plan a Lookup without collecting:

```bash
whoisleuth example.test --plan
whoisleuth commands --common
```

The plan lists sources and limits without querying the domain. Add `--json`
for machine-readable output. Without `--plan`, a bare target starts collection.

For a target you are authorised to assess, use Fast or Deep Lookup:

```bash
whoisleuth example.test
whoisleuth lookup example.test --deep --summary
```

Fast is registration-first; Deep adds the applicable DNS, website, TLS and
other declared sources. `whoisleuth <command> --help` explains that command's
inputs, request boundaries, output formats and exit policy.

`whoisleuth sources sync --help` shows how to keep public source data current
in a deliberately selected local file, independently of Lookup and without a
hosted workspace.

## Save, verify and continue in the browser

Save the private Lookup, then create its separate browser replay:

```bash
whoisleuth lookup example.test --deep --json --output lookup.json
whoisleuth export lookup.json --output evidence.json
```

Export validates the original; browser replay validates the exported file.
Use `verify-artifact` separately for its structured verification report or a
trusted checksum comparison. Reopen the private file with
`whoisleuth view lookup.json --browse`, or compare two retained observations
with `whoisleuth diff earlier.json later.json --browse`.

In the console's Lookup page, open **Replay exported evidence** and select
`evidence.json`. Review its digest and source states before retaining evidence
in a case. Keep `lookup.json` as the private CLI original; it can contain raw
registration responses and is not the browser replay format. The evidence
export excludes raw registration payloads and expanded contacts; replay does
not upload either file.

## Work with selected files

`review-evidence` also reviews supplied certificate-log inclusion proofs,
timestamp tokens, shared-service warning lists and watchlist workload plans
offline. Use the [CLI guide](https://github.com/slicedearth/whoisleuth/blob/main/docs/cli.md) for their versioned input formats;
`--strict-exit` returns 4 for incomplete proof or source checks. Planning does
not schedule collection.

```bash
whoisleuth bulk domains.txt --csv-with-metadata
whoisleuth mail-headers message.eml --json
whoisleuth verify-dkim message.eml selected-key.json --json --strict-exit
whoisleuth compare lookup.json --json
```

`domains.txt` contains one target per line. `message.eml` is a message file you
select for local review. `lookup.json` is the saved CLI document from the
example above. Bulk performs collection; the mail-header and comparison
commands in this example are offline.

Existing dnsx/httpx JSONL results can be converted without collecting again:

```bash
whoisleuth map-observations dns-results.jsonl --input-format dnsx-jsonl --json --output findings.json
```

Choose the corresponding producer in the console’s external-findings importer,
or import the converted file after reviewing its preview. Hostname, source time,
original-row digest and unknown collection quality remain attributed.

Optional read-only MCP access serves only explicitly selected local files over
stdio and requires disclosure acknowledgement. Offline BIMI checks use selected
certificates, explicit CA anchors and an optional logo. Resolver comparisons and
single-ASN directory context are separate opt-in network commands, not additions
to normal Lookup. The [CLI guide](https://github.com/slicedearth/whoisleuth/blob/main/docs/cli.md#local-read-only-tool-adapter)
covers their inputs, privacy and evidence limits.

Use `whoisleuth commands --group respond --mode offline` to find local case,
packet and handoff tools. The [case-file guide](https://github.com/slicedearth/whoisleuth/blob/main/docs/cli.md#local-case-files)
covers ordinary case files, JSON inputs and conflict handling. Output written
with `--output` is private and atomic, and existing files require explicit
`--force`. A completed command can still contain partial source evidence.

## Separate tools and security

The [rendered-capture companion](https://github.com/slicedearth/whoisleuth/tree/main/packages/web-capture)
and [filesystem-local application](https://github.com/slicedearth/whoisleuth/tree/main/packages/local-application)
are separate, locally assembled archives—not included in this CLI or published
as npm packages. Their guides cover installation and their distinct storage
and collection boundaries.

The package also includes `docs/cli.md` and `docs/cli-reference.md` for offline
reading. Report suspected vulnerabilities through the private channel in the
[security policy](https://github.com/slicedearth/whoisleuth/blob/main/SECURITY.md).

Copyright 2026 slicedearth. Licensed under
[AGPL-3.0-only](https://github.com/slicedearth/whoisleuth/blob/main/LICENSE).
