# WHOISleuth CLI guide

The CLI runs on your computer. It doesn't send your commands to the hosted
console. Start with a [local practice run](#first-commands), then
[compare two saved Lookups](#compare-saved-answers) or
[check the mail servers in a fictional Case](https://www.whoisleuth.com/examples#mail-claim).
For your installed version, run `whoisleuth --help` or add `--help` to a
command. See the [CLI reference](cli-reference.md) for file formats and limits.

## Installation

With Node.js 24 or later and npm, install the CLI and check the local runtime:

```bash
npm install --global --ignore-scripts @slicedearth/whoisleuth-cli
whoisleuth doctor
whoisleuth lookup example.test --plan
```

The install downloads the package. The next two commands run offline.
Expect a runtime report, then a plan listing sources and limits. If you see
“command not found”, check `node --version` and `npm --version`, then reopen
your terminal. To try the help without a global install:

```bash
npm exec --yes --ignore-scripts --package=@slicedearth/whoisleuth-cli -- whoisleuth --help
```

Update and verify an existing installation with:

```bash
npm install --global --ignore-scripts @slicedearth/whoisleuth-cli@latest
whoisleuth --version
whoisleuth doctor
```

The package and application share one semantic version. The package requires no
dependency lifecycle scripts. From a repository checkout, replace `whoisleuth`
with `node bin/whoisleuth.mts`; maintainers can verify the exact package closure
with `npm run cli:package:check`.

On Windows, if PowerShell blocks a script launcher, use `npm.cmd` or
`whoisleuth.cmd` without changing execution policy. For example, create
and reopen a fictional Case offline in PowerShell or Command Prompt:

```powershell
whoisleuth.cmd case open --domain example.test --output "Review copy.json"
whoisleuth.cmd case show "Review copy.json"
```

Use `--output` where supported to write UTF-8 directly. Windows PowerShell
5.1 can write UTF-16 with `>`. If you have an original, keep it unchanged
and save a separate UTF-8 copy; changing the encoding changes the digest.
Choose a private output folder. On Windows, new files inherit the folder's
access rules; a Unix file mode does not make a shared destination private.

For a failed save, see [recovery options](#recover-a-failed-save). To collect
rendered pages, you need the [separate companion](#rendered-pages).

## Before your first command

The [CLI quick tasks](https://www.whoisleuth.com/cli) include downloadable examples.
[Search commands](https://www.whoisleuth.com/cli/commands) for syntax, option
explanations and defaults. Command-section links can be bookmarked. Its option guidance and
installed help derive from the same command definitions.

Not sure which interface to use? The [installation-mode comparison](https://www.whoisleuth.com/cli#choose-mode)
covers the hosted console, filesystem-local application, CLI and capture companion,
including request origin, storage, offline use and distribution. The optional
application and capture archives are separate from the public CLI package.

The generated [privacy and data-flow catalogue](https://github.com/slicedearth/whoisleuth/blob/main/docs/privacy-data-flow-catalogue.md)
lists the network, recipient, retention and export boundary for every command.

- [Try the CLI offline](#first-commands) with fictional evidence.
- [Identify a saved file](#identify-a-saved-file) before choosing a reader.
- [Find a command](#command-groups) by task, format or flag.
- [Move a Lookup to the browser](#move-a-lookup-to-the-browser) without sharing the original.
- [Check a package](#portable-evidence-files) and reproduce a claim.
- [Read exit codes](cli-reference.md#exit-codes) for scripts and automation.

For a saved-file exercise, put the downloads together without changing their
names. In macOS or Linux, run `cd "$HOME/Downloads"` if they are in your usual
Downloads folder. In Windows PowerShell, use `cd "$HOME\Downloads"` for the
same default folder. If you saved them elsewhere, put that folder's path in
quotes after `cd` instead. Use `pwd` (macOS or Linux) or `Get-Location`
(PowerShell) to check where the terminal is looking. Put file paths with spaces
in quotes, too.

## First commands

Inspect the installed command set and plan one Lookup before collecting:

```bash
whoisleuth --help
whoisleuth commands --common
whoisleuth doctor
whoisleuth lookup example.test --plan --json
```

### Compare saved answers

For a first offline comparison, download **both** saved Lookup files from
[Quick tasks](https://www.whoisleuth.com/cli#quick-tasks). In their folder, run:

```bash
whoisleuth view synthetic-lookup-earlier.json --browse
whoisleuth diff synthetic-lookup-earlier.json synthetic-lookup-later.json --browse
whoisleuth diff synthetic-lookup-earlier.json synthetic-lookup-later.json --json
```

The first command opens a terminal reader. Use **←** and **→** to switch
panels. Type **/** followed by a term, then press **Enter**. The pointer
marks the matching row; **n** and **N** move between matches. Press **b**
to switch back to your previous position and **q** to leave the reader.

In the second command, press **f** to see just the differences. Search for
`192.0.2.22` to jump to the new address. The same example in plain text
(omit `--browse`) includes:

```text
A records [different]
  Left:  192.0.2.10
  Right: 192.0.2.22
  Source: DNS evidence
```

**What changed?** The IPv4 address changed. The combined address list also
shows this change, so two changed rows do not mean two separate incidents.
The IPv6 address stayed the same. **What remains unknown?** Both registration
labels say “registered”, but the files lack enough assessment evidence to
compare them. Press **f** again for unresolved rows. The last command prints
the same comparison as JSON for scripts. None of these commands rechecks the domain.

### Identify a saved file

Run `whoisleuth` and choose **v**. Type the path to a local file without
shell quotes. The launcher checks the first four bytes to choose the evidence
ZIP or JSON reader, regardless of the filename. The reader then verifies the
file using its usual size and format checks. Or try one of these offline
checks from the folder containing the examples:

```bash
whoisleuth verify-artifact -- ./synthetic-lookup-earlier.json
whoisleuth verify-artifact --package -- ./synthetic-claim-review.zip
```

The ZIP is a separate [claim review example](#portable-evidence-files).
Read **Artifact** for the format and **State** for the result. For example,
`structure_valid` means the file fits its format; it does not establish who
made it or whether the contents have changed.

| What you have | Next step |
| --- | --- |
| `saved_lookup` | Keep the private original. Use `view` to read it or [export a replay copy](#move-a-lookup-to-the-browser). |
| `lookup_evidence` | Read the portable copy with `view`. Use `diff` with another export of the same target, not a private original. |
| A workspace backup | Use `inspect-archive` to review its sections without importing anything. |
| An unrecognised file | Check its origin and format version. Renaming it will not convert it. |

### Collect a live result

The following commands contact sources as soon as you run them. Replace
`example.test` with the intended target. Use `--plan` first to see what would
be requested. Only the interactive launcher asks you to confirm the plan.

```bash
whoisleuth lookup example.test
whoisleuth lookup example.test --deep
whoisleuth lookup example.test --deep --summary
whoisleuth lookup example.test --deep --browse
whoisleuth lookup example.test --deep --markdown --output lookup.md
```

Pasted URLs normally select only their hostname. To collect one particular
page, use `whoisleuth lookup 'https://portal.example.test/review' --deep --exact-url`.
This sends the path and query to the website, without the fragment. Review
retained paths and page-derived text before sharing the result.

### Browse and compare files offline

Reopen a private saved Lookup without collecting again, or browse a retained
comparison interactively:

```bash
whoisleuth view lookup.json --browse
whoisleuth diff earlier.json later.json --browse
```

The launcher offers both offline actions, and an offline claim check for a local
evidence ZIP (see [portable evidence files](#portable-evidence-files)).

Use the arrow keys to change panels, `/` to search, `?` for help and `q` to close.
Omit `--browse` for ordinary output or add `--json` for scripts. Comparison panels
retain source uncertainty; an unavailable value is not an observed absence.

At 97 columns or more, comparisons put related values side by side. Narrower
terminals stack them. **b** switches between the last two locations, including
panel, search and comparison focus. Closing the browser forgets both.

Start with at least 40 columns and 12 rows. If the window shrinks, enlarge it
to resume the same view or press `q` to leave. Collection continues while the
view is hidden. Run `whoisleuth doctor` in that terminal to check browsing support.

#### Reading portable evidence

The same commands browse portable Lookup evidence exports, including browser
downloads, as separate panels: the declared target, sources with their own
observation times, facts and unresolved items. For two exports of one target,
observed changes, collection differences, interpretation differences and
not-comparable rows stay in separate panels. An export time shows when the file
was made, not when its evidence was observed.

#### Reading a saved Lookup comparison

In a `diff --browse` review of saved Lookups, `f` cycles All, Differences and
Unresolved rows.
The Overview keeps every total in each view, and an empty Differences view says
how many rows are unresolved rather than implying the files are equivalent.

For two saved Lookups of the same domain, comparison freshness is relative to
the right-hand observation, not today's network state. Text and browser output
show the state and age as of that capture beside the observation dates.

JSON includes `freshnessReference` with `basis: "right_saved_lookup"` and the reference time
in `at`; the top-level `generatedAt` is when the comparison ran. The nested
`left.generatedAt` and `right.generatedAt` are the saved capture times. The reference
is absent for different domains and in older saved diff reports. Text lists
unchanged field names separately from differences and unavailable evidence;
JSON also contains the retained values for the unchanged fields.

A and AAAA comparisons require a recorded outcome for each family. Historical
Lookups with only an overall DNS status retain their addresses, but cannot
establish that an address set changed or stayed the same.

The [CLI quick tasks](https://www.whoisleuth.com/cli) offer a matching pair of
fictional saved Lookups to try both commands without collecting a domain.
For that pair, JSON reports `state: "current"` and `ageDays: 0` as of the
later capture on 23 August 2026 UTC, regardless of when you run the comparison.

### Recover a failed save

On Windows, `--force` briefly retries a denied replacement while both files
remain unchanged (up to seven attempts, 1,275 ms of scheduled waits). A denial
can mean that the file is in use or that access is restricted. Check the
folder permissions and close applications using the file.

For a terminal session, add `--recover-output` before you start. For example:

```powershell
whoisleuth.cmd lookup example.test --json --output "Review.json" --force --recover-output
```

If saving fails, choose **r** or **retry** when offered, **s** or **save** to
enter a new file path without shell quotes, or **Enter** to cancel (exit 130).
Unrecognised choices can be corrected, up to three answers in total. You get
one more save from the completed result, with no repeat collection. A retry
cannot replace a file that changed while you decided. A new path never
inherits `--force`. The original evidence policy exit still applies after a
successful save. Omit `--recover-output` in scripts.

### Rendered pages

Rendered-page collection uses the separate [optional capture companion](https://github.com/slicedearth/whoisleuth/tree/main/packages/web-capture#install-a-local-candidate),
not the main CLI. It can be installed from a verified local archive; browser
installation and each authorised capture remain explicit actions.
In the Case, choose the shell you will use before copying the command.
The PowerShell version invokes the installed companion through Node so
the URL does not pass through a batch file.
An optional local navigation plan selects up to four subsequent URLs within the
same total collection limits. The companion records each step separately and
supports explicit capture selection for offline comparison.

### Choose a retained source edition

A Deep domain Lookup can use one deliberately selected reviewed source edition.
Pass `--source-edition FILE --source-digest sha256:…` with the independently
recorded digest. An invalid or stale edition stops before collection. This
does not add requests or automatically download a newer catalogue.

To maintain a local source cache independently of Lookups, run or schedule:

```bash
whoisleuth sources sync sslbl certificate-cache.json
whoisleuth sources sync kev known-exploited-cache.json
whoisleuth lookup example.test --deep --source-cache certificate-cache.json
```

To recheck a retained leaf certificate without repeating the Lookup, use `whoisleuth view private-deep.json --source-cache certificate-cache.json --previous older-cache.json --json`. The earlier cache is optional; a reviewed `--source-edition FILE --source-digest sha256:…` can replace the selected cache. The report distinguishes TLS observation time from publisher, edition and review times. A new listing requires comparable publisher editions and the same observed leaf SHA-1. No match is not a safety verdict; no file, risk score or live source is changed.

To compare two SSLBL editions across several saved Lookups, use `whoisleuth certificate-editions first.json second.json --source-cache current-sslbl.json --previous earlier-sslbl.json --json`. It reads 1 to 12 private saved Deep domain Lookups in the order given (8 MiB each, 32 MiB in total) and admits each edition once. Each observation is newly listed, no longer listed, unchanged or unassessed, from its exact retained leaf SHA-1 only. A leaf needs a measured TLS time no later than its saved file and the review; an undated or later time, and unavailable, stale, out-of-order or inconclusive evidence, stays unassessed. A file that cannot be read is reported by its position or edition slot without its path. Hostnames and fingerprints are omitted unless you add `--include-identifiers`, and file paths are never shown. The single-file `view` review is unchanged.

Use an absolute file path in an OS scheduler. A daily schedule is sufficient;
do not run multiple certificate downloads within five minutes. Sync checks
only the named publisher set, sends no investigation data and keeps the last
accepted edition on a failed or held check (exit 4). It records an attempt in
the selected SSLBL or KEV cache even when no edition changes. A recent attempt
or unchanged source exits 0; an invalid existing file exits 2 without checking
the publisher. Lookup reads one selected cache locally; it does not refresh it.
An empty cache uses bundled data with a notice. A stale or unverifiable edition
stops before collection.

`whoisleuth sources sync registrar registrar-edition.json` and
`whoisleuth sources sync infrastructure range-edition.json` prepare candidates
and print their SHA-256 digest. They may leave the file untouched if there is no
change to review. Review the exact file and keep its digest separately. Apply
it using `--source-edition FILE --source-digest sha256:…` for registrar data or the campaign
cohort review's local range picker for infrastructure. A digest is an integrity
check, not a publisher signature.

### Move a Lookup to the browser

To continue a CLI Lookup in the browser, save the private original and create
its separate replay file:

```bash
whoisleuth lookup example.test --deep --json --output lookup.json
whoisleuth export lookup.json --output evidence.json
```

Export validates the original; browser replay validates the exported file.
Saved Lookups must bind an explicit observation hostname to the submitted
host and registration evidence to its registrable domain. Historical Lookups
without an explicit observation hostname retain their apex scope.
Use `verify-artifact` separately when you need its structured verification
report or a trusted checksum comparison. Interactive collection can instead
save the same private format with `--browse --save-lookup lookup.json`.

Keep `lookup.json` as the private CLI original. In Lookup in the console, open **Replay
exported evidence**, select `evidence.json`, check its digest and source states,
then create or update a browser-local case. The private CLI document is not a
browser replay format; the separate evidence export excludes raw registration
payloads and expanded contacts. Neither file is uploaded. Case classification, exact incident links and response
actions remain deliberate analyst steps. Ordinary case files also support the
offline CLI workflow below.

The reverse also works. `view` reads one Lookup evidence export and `diff`
compares two for the same target, whether they came from `export` or from
**Export evidence JSON** in browser Lookup. Both use the same validation as
browser replay; `diff` keeps observed changes separate from collection and
interpretation differences. An optional leading UTF-8 byte order mark does not
alter the evidence, but remains part of the file checksum. The two exports are
compared as left and right in the order given, because an export time does not
show when each source was observed. Published nameservers are compared as
complete sets from the same registration source, not as ordered display text.
Partial publications and DNS fallbacks are not comparable as registry changes:

```bash
whoisleuth view evidence.json
whoisleuth diff first-evidence.json second-evidence.json
```

To compare a saved Lookup with an evidence export, run `export` on the saved
Lookup first.
When several incident cases share a domain, select the intended case before
retaining replay evidence. Case packs preserve each current case ID separately;
trusted and public packs exclude analyst-entered incident titles.
Every audience retains tags, decision summaries and rationale as well as domain
evidence and case, pin and decision IDs. Public does not mean anonymous.
Browser Lookup evidence can be verified or packaged in the CLI. `brief`,
`export`, `compare`, `registry-doctor` and `source-report` instead require a
saved CLI Lookup; they do not reconstruct it from a browser export.

## Specialist reviews and local tools

### Local read-only tool adapter

Use `whoisleuth mcp --preview-summary lookup.json evidence.json` for a local
review of selected file identities, potential disclosure categories and the upper
bound on directed Lookup comparisons. It prints no paths or evidence values.
Digests can link matching files, so keep the summary private.

Use `whoisleuth mcp --preview lookup.json evidence.json` for exact local tool
responses as JSON lines, including plan modes and comparison directions. Treat
those results as sensitive. Neither preview starts a session, contacts a provider
or grants consent; choose one preview format at a time.

A compatible MCP client can inspect deliberately selected evidence over local
stdio. Configure it to launch the installed executable with these arguments:

```bash
whoisleuth mcp --stdio --allow-model-disclosure lookup.json evidence.json
```

The five tools list selected file identities, inspect minimised Lookup facts,
verify artefacts, compare retained domain observations and prepare collection
plans. They cannot collect, write, run commands, select new files or open a
network listener. Selection is frozen at startup; restart to select changed
bytes. Each file is limited to 8 MiB, with eight files and 16 MiB combined.
Protocol messages are capped at 32 KiB; tool output is capped at 64 KiB and
comparison rows are paginated. Stop the client session to release the evidence.

**Local does not mean private from the connected assistant.** Its client can
send returned evidence to its model provider. Select only files you intend to
share. Only selected typed facts are returned. Raw publications, reporting
contacts (including CAA values), free-text identities and page data, and Case
notes are excluded, but target names and selected evidence remain
sensitive. Tool read-only annotations describe behaviour; the restricted
handlers and fixed file selection enforce it. Local stdio support depends on
the client; this is not a hosted connector or a sandbox for the client itself.

### Offline BIMI certificate and logo checks

```bash
whoisleuth review-evidence bimi-input.json --json --strict-exit
```

The version-1 `whoisleuth.bimi-certificate.input` document contains `domain`,
`certificatePem` (leaf first, then intermediates), `trustAnchorsPem` (your
explicit CA trust basis) and optional `logoSvg`. Keep the selected originals.
PEM inputs are limited to 256 KiB each, SVG to 32 KiB and the complete input to
512 KiB. The chain contains at most six certificates and three trust anchors.

The review separately checks path validation, validity time, exact DNS name,
BIMI purpose, general mark-policy declaration, signature/key strength, embedded
logo digests and an optional selected-logo match. Compressed embedded logos are
bounded before accumulation. Core passive SVG Tiny PS checks do not claim full
Relax NG conformance. No AIA, CRL, OCSP, logo or certificate URL is fetched and
no ambient trust store is used; mailbox display and revocation remain unchecked.
Exit 4 under `--strict-exit` means at least one requested check did not pass.
The same local file review is available in Brands → Tools → Review current
settings, without running the networked settings review.

### Can I remove an endpoint or roll over a signing key?

```sh
whoisleuth review-evidence releases.json --strict-exit
whoisleuth review-evidence rollover.json --json --strict-exit
```

Both reviews read one local JSON file. No DNS or service request is made.
Add `--json` for individual rows. A valid review that does not pass its gate
exits 4 with `--strict-exit`.

For client releases, download the example in **Brands → Tools → Client
releases and recovery**. The 512 KiB limit includes any embedded inventory.
Set `schema` to `whoisleuth.release-dependencies.input`, `version` to 1 and give a
service alias, exact target hostname and `all_releases` or `supported_releases`
policy. The latter excludes only versions known to have left support. A listed
upcoming version or one with unknown support still blocks retirement. Number
the releases consecutively and check evidence dates are in order. Supply
each version's observation time, support interval (or null), coverage and
host/role pairs. An optional `cycloneDx` entry takes a 1.6 `bom` and a
`selection` of `{ref, role}` objects. Each ref selects one top-level service
by `bom-ref`. Use only necessary data.
Review missing releases and unknown support before retiring a host. A gate
passes only for complete in-scope inventories without a reference. Optional
DNS or HAR sightings are separate from version declarations.

To simulate losing a recovery factor, run
`whoisleuth review-evidence recovery-routes.json --strict-exit` with the
inventory used in **Brands → Tools → Client releases and recovery →
Recovery drill**. Supply `whoisleuth.recovery-drill.input` version 1 (128 KiB),
aliases `target` and
`lost`, and 2–40 `accounts`. Each account has a unique `id`, a `kind` (tenant,
identity, registrar, mailbox or alternative), `checked` and `until` dates,
a declared `state` (available, blocked or unknown) and `routes`. List up to
six alternative routes of up to six required aliases each. Use an empty
list for an independent factor. Strict mode returns 4 unless the lost
alias lies on a declared path and a current route remains. No account
is contacted. Use aliases only: command output includes the names you give.

For a two-provider DNSSEC rehearsal use `whoisleuth.dnssec-rollover.input`,
version 1. Provide `at` (UTC), `owner`, `record` (A, AAAA or NS), a reviewed
`parent` DS trust anchor and its `parentTtl` in seconds. Supply two `providers`,
each with a distinct alias `id`, `keys` (the zone DNSKEY response) and
`answer` (the requested record response). Each response is null if unavailable,
otherwise `{observedAt, ttl, wire}`: UTC time, cache lifetime in seconds
(0–604800) and a base64 DNS message up to 16 KiB without a TCP prefix.
Use direct signed answer sets. Both key sets must authenticate against the
supplied parent, and each must validate both answers within the recorded
windows. A failed or untested pair prevents a pass. This does not test live
propagation or establish the parent independently.

### Verify a planned DNS change

```bash
whoisleuth review-evidence rehearsal.json --against-lookup later.json --json --strict-exit
```

Select a saved DNS change rehearsal of up to 128 KiB and a later private domain
Lookup or portable Lookup evidence file. The report compares Before, Planned
and Observed nameservers and DS values for the same registration domain.
Re-exporting older evidence does not refresh it. Registry RDAP, recursive NS
and each sampled authoritative NS answer are separate. Portable evidence may
omit direct samples; a private saved Deep Lookup can retain them. Direct
parent queries and recursive DS are unavailable in ordinary Lookup.
`--strict-exit` returns 4 when required NS observations or intended registry
DS do not match or cannot be verified. It requires at least one direct sample
per intended nameserver and all retained samples for those servers to match.
A Deep Lookup samples at most four nameservers and two addresses per server.
A larger nameserver plan cannot pass with one Lookup. The report distinguishes
no retained direct sample and an unreachable address from a complete answer
that differs from the plan. An unreachable address remains unverified even
if another address matches. Direct parent evidence and recursive DS are not
required. The inputs are read locally,
never rewritten, submitted or refreshed. Review output before sharing. In the
console, **Changes since an earlier recheck** admits the same private saved
domain Lookup with the same reader rules, locally.

To also compare the rehearsal's intended MX set, add `--check-intended mx`:

```bash
whoisleuth review-evidence rehearsal.json --against-lookup later.json --check-intended mx
```

The MX check uses only the later Lookup's resolver MX answer for the exact
rehearsal hostname. It shows the intended and observed records, source and
observation time, and reports matches, differs or not verified. Priorities are
compared where the rehearsal specifies them. Only a complete, explicit
negative resolver outcome is shown as no MX records; a missing, partial,
stale, conflicting or other-hostname answer stays not verified and is not an
observed absence. An answer conflicts when retained derived mail fields
disagree with it, such as a `0 .` answer with `hasNullMx: false`; a file that
omits those derived fields is compared on the answer it retains. Null MX
must be `0 .` on its own, in both the intended and observed sets. A matching MX
set does not prove that mail is delivered.
JSON adds a separate top-level `intendedChecks` array; `result` and the
`--strict-exit` NS and DS outcome are unchanged, and the array is absent when
the option is not used. The browser Lookup offers the same comparison under
Web and DNS evidence → Verify a planned DNS change.

A cutover script can make the MX comparison an exit gate with
`--require-intended mx`, which needs `--check-intended mx`:

```bash
whoisleuth review-evidence rehearsal.json --against-lookup later.json \
  --check-intended mx --require-intended mx --strict-exit --json
```

The command then returns 4 unless the MX check is `matches`. A difference and a
not-verified result both fail, and the report keeps their separate state and
reason; the check also carries `"required": true`. `--require-intended` does not
change the NS and DS result. Without `--strict-exit`, an NS or DS failure still
does not change the exit status; with both options, both gates must pass.

### Offline certificate-log and timestamp proofs

`review-evidence proof.json --json --strict-exit` also accepts these version-1
inputs. Keep the original material separately; reports contain digests and
independent check outcomes, not the original bytes.

For guided file selection, run `review-evidence --assist-proof ct` or
`review-evidence --assist-proof timestamp` (also available in the interactive
launcher). Prompts go to stderr; JSON output remains separate. CT review takes
base64 leaf/key/log-ID files and the original proof/STH JSON. The declared log
ID must be selected independently; it is not invented from the key. Timestamp
review takes the original artefact, CMS token DER, selected anchor PEM, optional
CRL DER files, expected policy and optional nonce. No input file is rewritten.
The browser offers the same selected-file workflow under Lookup’s offline
evidence section, with cancellation and a digest-only review download.

- `whoisleuth.ct-inclusion-proof.input`: `protocol: "rfc6962-v1"`,
  `leafInputBase64`, `leafIndex`, `auditPath` (base64 SHA-256 nodes),
  `signedTreeHead` with `tree_size`, `timestamp`, `sha256_root_hash` and
  `tree_head_signature`, plus deliberately selected `logKeySpkiBase64` and
  `logIdBase64`. Unsigned 64-bit values may be canonical decimal strings.
  Inclusion, key identity, the signed tree-head signature and time ordering are
  separate checks. Input is limited to 512 KiB, a 256 KiB leaf and 64 proof nodes.
- The same schema with `protocol: "c2sp-static-ct-v1"` reviews a Static CT
  log: `expectedOrigin` (the scheme-less submission origin you selected),
  `checkpoint` (the signed note text), `leafInputBase64` (a Merkle tree leaf
  carrying its leaf-index extension), `leafIndex`, `logKeySpkiBase64`,
  `logIdBase64`, and either `auditPath` or up to 32 `tiles` of
  `{ level, index, hashesBase64 }`. The checkpoint origin must equal the selected
  origin and exactly one note signature must match the selected key; the
  signature does not cover the origin name. The review output is the same
  inclusion review. It shows inclusion in that one log at that checkpoint, not
  certificate trust, hostname control, current deployment, coverage of other
  logs or safety.
  The browser proof form offers the same Static CT review; name each hash tile
  file by its level and index, such as `0-1234`. A full tile at the right edge
  is usable for an earlier checkpoint; only that checkpoint's prefix is read.
  This supports RFC 6962 v1, not RFC 9162 v2, log qualification or consistency.
- `whoisleuth.timestamp-token.input`: non-empty `artifactBase64`,
  `tokenDerBase64` (the CMS token, not a timestamp-response envelope),
  `expectedPolicyOid`, `trustAnchorsPem`, optional `expectedNonceHex` and
  `crlsDerBase64`. The complete input is limited to 12 MiB, artefact to 8 MiB,
  token to 256 KiB, certificate/CRL to 128 KiB, six CMS certificates, three
  anchors and six CRLs. SHA-256/384/512 imprint, RSA PKCS#1 or supported ECDSA
  signatures (RSA keys from 2048 to 8192 bits), critical sole timestamping
  purpose and one ESSCertIDv2 reference are checked. The selected CA path and
  supplied CRLs are evaluated at the
  signed time, including declared accuracy. Missing revocation stays incomplete;
  OCSP, delta/indirect CRLs, legacy-only ESS binding and other unsupported
  critical profiles do not pass.

No log, issuer, CRL, OCSP or timestamp-authority request is made, and no ambient
trust store is consulted. A passed review means the supported checks matched
the selected trust material, not evidence truth, current platform trust or a
legal assurance. Incomplete or mismatching checks return 4 with `--strict-exit`.

### Offline DNS root trust-anchor publication

Use the published [root trust-anchor files](https://www.iana.org/dnssec/files)
you obtained independently. The reference date must include a timezone:

```bash
whoisleuth review-evidence root-anchors.xml --anchor-at 2026-08-21T00:00:00Z --json
```

This reads the RFC 9718 XML directly. It reports the listed DS digests, each
declared interval, and any supplied DNSKEY-to-DS binding. An interval includes
its start but not its end. It does not identify the key actually signing or
establish resolver trust. For exact-byte signature verification:

```bash
whoisleuth review-evidence root-anchors.xml --anchor-at 2026-08-21T00:00:00Z \
  --anchor-signature root-anchors.p7s --anchor-ca trusted-ca.pem \
  --anchor-ca-sha256 "$EXPECTED_CA_SHA256" --json --strict-exit
```

The fingerprint must identify one independently trusted CA certificate's DER
bytes; do not trust the CA embedded in the signature or treat a digest copied
from a file of unknown origin as independent trust. The signature, CA pin,
signer purpose and certificate path at review time are separate checks.
Only the bounded single-signer RSA/SHA-256 detached profile is supported.
Each file is limited to 64 KiB and remains unchanged. Strict mode returns 4
when signature checks or eligible publication checks are incomplete; it
does not assert that revocation or live signing was checked. No files are
downloaded, installed as trust anchors or carried into a DNS request.

### Monitoring workload and selected warning data

`whoisleuth.monitoring-plan.input` version 2 contains `watchlists` in the
existing watchlist-store or export format, `purpose` (`registration` for Fast
or `configuration` for Deep) and `intervalHours` (6, 12, 24 or 168).
`review-evidence plan.json --json` previews distinct targets, overlapping
memberships and planned Lookups per week. Omit `--json` to also see nominal
capacity against the local daily quota and an aligned-weekly-check scenario.
These are not predictions of due times or catch-up work. Optional `targetPolicies` entries
contain an exact active `domain`, `purpose`, `intervalHours` and `priority`
(`p1`–`p4` or `unassigned`); `maxLookupsPerDay` bounds local attempts. Version 1 remains readable
with its global settings. Request counts, storage and cost remain unestimated.
The browser’s Watchlist History view offers the same settings and a plan download.

`whoisleuth monitor-tick plan.json` previews planned workload offline. Add
`--preview-state --state monitor-state.json` to inspect an existing matching
state file. It shows which groups are due, held by a lease, waiting or backing
off, the initial dispatch choice, and remaining UTC-day attempts. It
prints no hostnames, observations or lease tokens, takes no lease and writes no
file. This is a snapshot, not a prediction of further dispatch or completion.
State preview cannot be combined with network approval or file output.

To execute one local
cycle, use `monitor-tick plan.json --state monitor-state.json --approve-network
--json --output observations.json`; add `--events` for JSON Lines progress on
standard error in place of the summary line. Each invocation starts at most two serial
Lookups within the existing 24-second deadline. Invoke it again with the same
plan/state to resume; it does not install a daemon or operating-system schedule.
At most 100 distinct registrable domains are admitted. The daily attempt quota
must cover at least one attempt per selected target and counts attempts before
collection, including cancellation. Priority orders equal-due groups and targets
within a group; older due work remains first. It never chooses a deeper mode or
shorter cadence. Collection uses no optional paid provider or Brand-based score.

The private state file contains compact evidence, cursor/lease ownership, quota
counts and a configuration digest. Changes to purpose, cadence, priority or
membership require a deliberately new file; keep the original evidence. Do not
run copied state files concurrently. An interrupted lease expires after 75
seconds; a local run idle for 48 hours expires with the existing failure backoff.
Completion times describe the monitoring group, not independent source clocks.
The first actual cycle establishes its own baseline. Output is an ordinary
Watchlist export that can be imported in the browser; no hosted setting changes.

`whoisleuth.selected-service-context.input` version 1 contains `targets` (up to
2,000 plain hostnames/IPs), `role` (`research_scanner`, `dynamic_dns` or
`shared_service`), `warningListJson` (the original MISP-compatible JSON text)
and `provenance` (optional `sourceUrl`, `revision`, `licence`). Only `hostname`
and `cidr` lists are supported: at most 50,000 entries and 6 MiB. CIDR reviews
also have a one-million-comparison processing budget. Plain hostname entries
match the exact name and descendants; leading-dot entries match descendants
only. Matching uses DNS boundaries, never substrings or regexes.

The report retains the original-list digest, selected provenance and publisher
version/date. Undated and over-30-day lists remain historical context and return
4 under `--strict-exit`. A match never suppresses evidence or changes Risk.
Source/licence declarations are not authentication. Browser relationship and
campaign views offer the same explicitly selected local-file review; nothing
is uploaded or saved. No additional warning lists are bundled automatically.

#### Choose source settings and review local lists

Registration source states are independent: `unsupported` means no RDAP or
WHOIS service is published for the target, while `skipped` means no query was
issued in that mode or under the registry access policy. Neither is a transport
failure or a domain-absence finding. Standard terminal output explains these
non-query outcomes; JSON and evidence exports retain their separate states.
`--strict-exit` does not fail solely because a protocol is unsupported or skipped,
but continues to report genuine failed or partial sources.

Process selected local input:

```bash
whoisleuth bulk domains.txt --csv-with-metadata
whoisleuth discover example.test --preset common --jsonl
whoisleuth verify-artifact lookup.json --json --strict-exit
whoisleuth compare lookup.json --json
whoisleuth mail-headers message.eml --json
whoisleuth brief lookup.json
```

`discover --popularity-list tranco.csv` marks candidates found in a ranked list
you have downloaded, adding a `popularity` section with each rank and the SHA-256 of the list file to
`--json` output; browser Discover reports the same digest for the same file. The
`entries` count is the number of valid ranked rows; `rejectedLines` includes oversized rows.
The list is read locally, never fetched, and not copied into output; a rank is context, not a safety verdict.

One strict domain, IP address or ASN can occupy command position as Lookup
shorthand. URL-like or ambiguous input requires the explicit `lookup` command.
Only `bulk` accepts multiple targets.

For a downloaded plain-domain feed, use
`whoisleuth domain-feed review nrd7 feed.txt --select term:example --json`.
Repeat `--select exclude:literal` to veto a literal substring before the result
bound, including for exact-host selections. At most 20 positive and 20 negative
terms of 3–80 characters are supported; at least one positive term or exact host
is required. Matching uses canonical ASCII/punycode text without token, typo,
confusable or regular-expression expansion. These offline selectors do not infer
saved browser campaign identity or default priority.
This is an offline literal match, not a feed download or target Lookup. The
[candidate-review guide](https://github.com/slicedearth/whoisleuth/blob/main/docs/brand-candidate-review.md#review-a-domain-feed) covers
source attribution and the separate Watchlist handoff.

`discover` accepts a brand label or registrable domain (the part you register,
not a child name such as `shop.example.test`). The `--tlds` option sets the
domain endings, including multi-part suffixes (for example, `co.uk,com.au`).
To print just names with lookalike letters and digits such as `o` and `0`, try
`whoisleuth discover exampleshop.example --families ascii_homoglyph --tlds example --domains`.
Generation does not collect candidate evidence; use `discover-scan` only after
reviewing its separate network plan. Subdomains and URLs are not generation seeds.

## Command groups

The installed catalogue groups commands under Investigate, Respond, Assure and
Utilities, with each command's inputs, output and network boundary.

Filter the canonical index without running the selected commands:

```bash
whoisleuth commands --group investigate
whoisleuth commands --group respond --mode offline
whoisleuth commands --find "compare saved lookups"
whoisleuth commands --find --browse --mode offline
whoisleuth commands --find JSONL
whoisleuth commands --json
whoisleuth manual | man -l -
```

Root help lists common commands. Run `whoisleuth commands` for all of them.
Use **--find** for words in the command descriptions, file formats and options.
Quote multiple words to require all of them. A term starting with `--` must
match a complete flag. If the list is empty, remove a word or another filter.
The text list shows when a request is possible. For example, `doctor` needs
`--network` to go online, whereas `lookup` needs `--plan` to stay offline.
In the JSON catalogue and `--mode network` filter, network includes commands
that can make requests, even if a particular invocation stays offline.

For a guided choice run `whoisleuth` in an interactive terminal:

- Pick **i** Investigate, **r** Respond, **a** Assure or **u** Utilities.
  Use **n** and **p** for the next and previous pages, a number for that
  command's help, or **b** to go back.
- **s** searches the catalogue. **v** verifies a file you select.
- **1–9** on the main menu open the usual shortcuts. You can correct a mistyped
  number or Lookup target twice. Check the proposed plan: only **y** or **yes**
  starts collection. **q** exits the menu.

The website command reference separates **Conditional network** from
**Network required**. Its **Network-capable** filter includes both. Check the
command's options for the exact boundary: `doctor` runs offline by default.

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
`doctor` is offline unless `--network` is selected.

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

### Portable evidence files

Package selected files without changing their bytes, then verify the ZIP offline:

```sh
whoisleuth manifest evidence.json screenshot.png --workflow "Evidence review" \
  --package --output evidence.zip
whoisleuth verify-artifact evidence.zip --package --json --strict-exit
whoisleuth manifest evidence.json screenshot.png --workflow "Evidence review" \
  --folder ./evidence-project
whoisleuth verify-artifact --folder ./evidence-project --json --strict-exit
```

Packages admit the 128-file, 64-MiB original selection plus one bounded case
export, with a separate manifest allowance. Original-file limits remain unchanged.
`verify-artifact` uses the same exact ordinary case reader as `case show`,
without repairing content. Package verification also reports original-reference
completeness for each case file; `--strict-exit` returns 4 when a referenced original is missing.
An ordinary case JSON file alone provides structural validity, not a checksum.
For each independently verified response packet in the package, the report also
compares declared files with other verified entries by SHA-256 and byte length.
JSON includes these advisory results under `package.packetFiles`, in packet
reference order, without printing evidence labels or values. A packet format
with no file inventory has a `null` comparison. A packet reference that does
not match does not change the package state or `--strict-exit` behaviour.
Packages use generated entry names, not original paths. Ordinary ZIPs and folders
are private and unencrypted; packaging does not redact selected files. The report distinguishes
file identity, supported source formats, opaque content, exact capsule/source
links, declared image derivation and capture-manifest attachment matches.
Image derivation reports an immediate-parent digest and byte length, editing
method and operation kinds, not proof of transformation. Parent inclusion matches
another selected manifest entry by exact byte digest and size; an unselected case
attachment reference does not count. Parent pixels are optional; absent declarations
leave editing history unknown. Include the capture manifest and
its screenshot/DOM-digest files together to check their declared bytes; original
filenames are not needed to establish a match. It does not import files or establish source truth, signature trust or a
trusted timestamp. Unsupported or rejected entries produce a partial report;
`--strict-exit` returns 4. Without `--package` or `--folder`, `manifest` produces a
standalone JSON manifest; exact version-2 and version-3 manifests remain readable.

#### Reproduce a claim from a package

To check whether one retained claim can be reproduced from the copy you received,
select one Case evidence pin and the Case original you expect to support it:

```sh
PIN_ID='replace-with-pin-id'
ORIGINAL_ID='replace-with-original-id'
whoisleuth verify-artifact review.zip --package \
  --claim-pin "$PIN_ID" --claim-file "$ORIGINAL_ID" --json
```

At a terminal, `--pick-claim` lets you choose both from an ordinary local ZIP
instead of copying identifiers:

```sh
whoisleuth verify-artifact synthetic-claim-review.zip --package --pick-claim
```

Start with the [mail example](https://www.whoisleuth.com/examples#mail-claim).
Select **Open the example ZIP in the gallery**, then **Download example**.
The gallery calls this **Evidence package with one claim to check**. Use
the same `synthetic-claim-review.zip` in the browser and terminal.
Choose **1**, then **1**. Look for `Claim check: Reproduced from this copy`.
The file lists the same two mail servers (MX hosts) as the Case for the same
domain and time. That's different from the package check: a verified ZIP can
still contain a claim that its files don't support. The [illustrated
walkthrough](https://github.com/slicedearth/whoisleuth/blob/main/docs/illustrated-walkthrough.md)
shows how to check the same file in the console.
If the menu doesn't appear, use a terminal without `--json` or `--quiet`.
In a script, supply both identifiers instead.

#### How the picker works

It reads the package once and lists, on stderr, the Case observations a claim
check can compare (supported field, observed hostname and time). Under each,
a line names its Case in this package (its position, domain and a shortened
title) and how many originals that Case references and the package carries, so
identical observations in different Cases can be told apart. Observations whose
Case references no original are counted rather than listed, and at most 100 of
the rest are listed. After you choose one, the originals its Case references are
listed, each marked as in the package and within the size limit, too large, or
not in the package; `b` goes back to the observations. Being present is not
being supported: an original is read as Lookup evidence only after you choose
it. Nothing is paired for you, even when only one choice exists; `q` or an empty
answer cancels with exit 130 and no report. If the package has no eligible
observation, or the eligible observations' Cases reference no original, no claim
check runs: stderr says so, and the ordinary package report and exit status
follow. Otherwise the check uses the same package bytes, and its report is the
same redacted result as an explicit selection. `--pick-claim` requires a
terminal and cannot be combined with `--json`, `--quiet`, the explicit flags,
folders, BagIt or encrypted packages.

Repeat `--claim-pin` to check up to five distinct pins from one Case against
the same original. The original is interpreted once. A group returns
`claimReproductions` in selection order, with no combined verdict; one pin
keeps the existing `claimReproduction` result. Use `--claim-pin=-pin` or
`--claim-file=-original` for an identifier beginning with a hyphen.

Both flags take Case identifiers, not file paths. They are in the Case review
file carried by the package or folder, which is an ordinary Case export: the pin
is `cases[0].evidencePins[].id` for the MX observation, and the original is
`cases[0].attachments[].id` for the saved Lookup evidence export. `--claim-file`
is compared exactly with those Case attachment IDs and never opens a path. A
stored ID may itself contain a slash; a value that matches no ID selects no
original, and the result is `evidence_not_referenced`. The report does not repeat
either identifier, in JSON or terminal output, and does not print values from
the evidence. Its `field` is a supported claim identifier, or `null` for an
unsupported pin.

#### Check which observations are comparable

Supported observations are MX hosts (`dns.mx`) and the separate A (`dns.a`) and
AAAA (`dns.aaaa`) address results that Case checkpoints record. An address claim
must be a complete, non-empty set of canonical addresses of its own family, and
is compared only with a complete answer for that family in the original file
at the exact hostname and source observation time; addresses are normalised, so `2001:DB8:0::1` equals
`2001:db8::1`. A negative, failed, partial or missing answer is not an observed
absence and cannot contradict a claim, one family never stands in for the other,
and older free-text address pins are not compared. A TLS leaf certificate claim
(`tls.certificate_sha256`) compares only the leaf certificate SHA-256 from a
TLS observation that succeeded and states it is complete and untruncated, at the
exact hostname and source time. The handshake's server name (SNI) must agree
with the Lookup's own observation scope; it never establishes a scope that the
Lookup does not. A public-key (SPKI), SHA-1, issuer or chain value never stands
in, and a matching fingerprint does not verify certificate trust. The original must match its Case
reference by SHA-256 and byte length and must be a supported Lookup evidence
export. An original whose recorded size exceeds the 5 MiB Lookup evidence limit
is reported as too large for claim comparison if the original is present in
the copy, without reading it for the claim. An omitted original is reported as
omitted, regardless of the size recorded in the Case.
Package verification still checks that file's digest and size separately, so the
package result can be `verified` while the claim cannot be reproduced. A retained value shortened
to the 1,000-character stored limit is incomplete rather than compared, including
an older value at that limit that did not record the shortening. The check compares only the exact observed hostname and source observation
time. The result, under `claimReproduction`, is `reproduced`, `inconsistent` (a
complete answer for the same hostname and time lists different values) or
`cannot_reproduce`, with a reason. A Case does not record which file a pin came
from, so your selection is the only association. No file is chosen by name or
order, and a pin identifier held by more than one Case in the copy is reported as
ambiguous. An original omitted or redacted from the copy is not a contradiction.
The redacted report omits hostnames, times and values. The result does not change
the package state or `--strict-exit`, and a reproduced value does not establish
accuracy, currentness, delivery or safe sharing.

#### Exchange folders and encrypted packages

For [BagIt 1.0](https://www.rfc-editor.org/rfc/rfc8493.html) interchange, use
`--bagit` with `--package` or `--folder` on both commands:

```sh
whoisleuth manifest evidence.json screenshot.png --workflow "Evidence review" \
  --bagit --package --output bag.zip
whoisleuth verify-artifact bag.zip --bagit --package --json --strict-exit
whoisleuth manifest evidence.json --workflow "Evidence review" --bagit --folder ./bag
whoisleuth verify-artifact --bagit --folder ./bag --json --strict-exit
```

BagIt output contains unchanged files under `data/`, SHA-512 payload and tag
manifests, and the existing source-declaration manifest as a tag file. It is
unencrypted and cannot be combined with `--passphrase-file`. Verification also
accepts SHA-256. It checks every manifest, reports absent files and unsupported
algorithms, and never downloads `fetch.txt` locations. A valid result establishes
declared byte integrity, not source-format validity, authenticity or factual
accuracy. Unchecked tags remain explicit; reported entry names are generated.

The bounded reader accepts UTF-8 tags, safe relative paths up to 1,024 UTF-8
bytes and 16 levels, and the same payload byte/file allowances as evidence
packages. Tags have a separate allowance of 32 files, 512 KiB each and 2 MiB
combined. Symbolic links, special files, path collisions and unsupported ZIP
features are refused. BagIt itself does not impose these implementation limits.

For an encrypted ordinary package, supply a local passphrase file:

```sh
whoisleuth manifest evidence.json screenshot.png --workflow "Evidence review" \
  --package --passphrase-file ./package-passphrase.txt --output evidence.wlep
whoisleuth verify-artifact evidence.wlep --package \
  --passphrase-file ./package-passphrase.txt --json --strict-exit
```

The file contains one UTF-8 line of at least 12 characters, at most 1,024 bytes.
Keep it private and separate from the package. Neither command uploads it or
includes it in its report. Version-1 encrypted packages protect the entire ZIP,
including its manifest. Unlocking authenticates the container before validating
file identities. The report's package digest identifies the decrypted ZIP;
its input byte count identifies the encrypted file. Wrong passphrases, corrupted
containers and unsupported versions exit 3 without a verification report.
Encryption does not establish authorship, factual accuracy or redaction, and
does not apply to folder exports or separately downloaded JSON backups.

Folders contain `manifest.json` and generated `artifacts/artifact-N` files.
Creation requires a new destination and never replaces an existing folder.
Failed writes can leave partial private output; inspect or remove it before
choosing another destination. Verification rejects symbolic links, unexpected
trees and unlisted files. Its package digest and byte count describe the
canonical stored-ZIP representation, not filesystem metadata. These are
selected evidence exports, not complete workspace backups.

### Exporting a fixed workflow for review

Terminal plans and recipe explanations distinguish networked steps, offline
steps and declared reuse of earlier outputs. These are step and handoff counts,
not request totals or confirmation that a saved file is available. The planner
does not inspect files or caches; collection and evidence selection remain
deliberate actions. JSON exports keep their existing versioned fields.

Select one installed recipe and save its declared steps for review:

```sh
whoisleuth workflow-plan --explain domain-triage --json --output recipe.json
```

The document includes the subject requirement, command and argument examples,
network modes, required approvals, output artefact families and completion guidance.
To prepare the same recipe for a specific subject:

```sh
whoisleuth workflow-plan domain-triage example.test --json --output plan.json
```

Both commands plan offline. The files contain declarative steps rather than
shell history or executable scripts. Argument examples and approval fields
describe requirements; they do not record a completed review or grant approval.
These are review documents, not `workflow-run` checkpoints or custom recipe
imports. Run an installed recipe deliberately with its required inputs and
fresh approvals.

### Resuming a fixed workflow

Inspect a paused run without executing any step or rewriting its checkpoint:

```sh
whoisleuth workflow-run domain-triage example.test --resume run.json --preview --json
```

The preview separates validated complete and partial outputs, failed steps that
can be retried, unresolved inputs, pending upstream outputs and fresh approval
requirements. It does not open selected input files. Preview output goes to
stdout; approval, interactive and output-file flags cannot be combined with it.

All recipes listed by `workflow-plan --list` can run through `workflow-run`.
Planning remains offline. Execution emits a checkpoint; terminal output shows
retained steps, output identities, missing inputs and the next required action.
A partial collection
pauses for review; resuming keeps that observation and does not collect it
again. Later steps can finish without making the earlier evidence complete:
the run still exits with code 4. Validation, usage and export failures remain
failures and are retried on resume. Step diagnostics stay on stderr, separate
from checkpoint JSON. New network steps still need `--approve-network`.

New runs connect compatible earlier outputs for domain triage, registry review,
historical comparison and handoff linting. For a complete domain-triage hand-off:

```sh
whoisleuth workflow-run domain-triage example.test --approve-network \
  --json --output run.json
```

#### Choose inputs for the next step

Bindings accept Lookup outputs for export, diff, timeline, comparison, source
reports and briefs; evidence exports for verification; and case-pack output
for sharing review. Remaining placeholders use `--select` in order;
for example, `--select diff=previous.json` keeps the current observation as the
second input. Supply every input for an uncompleted step to use files instead,
or override a connection with `--use-artifact <step-id>:<input-number>=<earlier-step-id>`.
Input numbers start at 1 and refer to the fixed recipe's placeholders.
`diff` compares saved observations of the same or different domains; `timeline`
orders observations of one domain. Timeline v2 keeps adjacent comparisons and
adds a `scope_continuation` for fields whose previous matching hostname, homepage
or registration publication was further back. The observation indices identify both
endpoints; a difference describes that interval, not the intervening capture. DNS answer sets
must be complete for the relevant type. The MX configuration row compares
exchange names and priorities, ignoring order and duplicates. An explicit
negative answer is distinct from Null MX, a missing query or an inconsistent
mail summary. Web-derived fields require complete collection
for the relevant page or favicon; failed, partial and historical unknown collection
keep their values visible without establishing equality or change. Truncated
technology lists do not establish a change. Registry-published nameservers and
DNSSEC stay separate from service-host observations; DNSSEC publication is not
a validation result. A same-domain comparison does not treat a change of
publication source or an inconclusive registration result as a registry change.
Registration assessments require the same identified evidence source for a
conclusive comparison.
Source-health changes and persistent registration conflicts
remain visible, but a conflict alone is not a changed transition. Candidate and
domain-control intent inputs remain analyst selections. No external file is inferred
or extracted automatically.
`reconcile` lists each observation time and declared observer/vantage. It
compares eligible observations within one hostname or registration publication
when there is a single comparable group. Other observations remain visible;
two comparable groups are not pooled or chosen by input order. Distinct labels do
not verify independent collection; timing and shared caches can affect results.

`domain-control-flight-recorder` retains the last comparable complete observation
across failed or partial collections. A changed recovery records the interval
between complete source observations; it does not assign the change to the
recovery time. An approved window must contain that entire interval. Historical
report versions remain readable without acquiring this newer qualification.

#### Reuse a collection without extracting files

For example, registry review can reuse its collection without extracting files:

```sh
whoisleuth workflow-run registry-disagreement example.test --approve-network \
  --json --output registry-run.json
```

The evidence-handoff recipe pauses before any human-review declaration. Review
the selected material and the listed declarations, then use
`--confirm-review package` or `--confirm-review lint` for that particular step.
Confirmation applies only to the current invocation and is not inferred from
the checkpoint. A completed recipe means its commands ran, not that an
investigation is resolved or sharing is authorised.

Optional `--interactive` asks for missing paths or values on terminal stderr,
keeping checkpoint JSON on stdout or in the selected output file. A blank answer
pauses. Prompts do not grant network approval or confirm review. Redirected input
and unattended runs use `--select` instead. Resuming a checkpoint preserves its
recorded connections; new defaults are not applied to old checkpoints.

Checkpoint version 3 reads versions 1 and 2. Older installations reject version
3. Checkpoints retain exact output schemas, content digests and input bindings;
changed identities or completed inputs are rejected. Digests identify content,
not source authenticity, truth or freshness. The checkpoint can contain
selected local paths and evidence; review it before sharing.

Use `--json --output state.json` for a resumable file, and add `--force` when
replacing it. File output holds private adjacent `.workflow.lock` files for
the selected resume and output paths until publication. Another writer is
refused; changes to either file during execution prevent replacement. State
files must be regular files without symbolic or additional hard links.

For long filenames the adjacent lock may use a digest of the name so it
fits the same directory. Locks contain only a local process ID and are
removed after the run. Following
an interrupted process, confirm that its owner has stopped before removing its
abandoned lock. Locks have no automatic expiry. Shell redirection and external
editors do not participate in this cooperative file-ownership protocol.

### Managed indicator revisions

`indicator-set` uses the same file-backed revision model as Bulk. It performs
no collection or submission. A plan names the set, gives a review `basis` and
UTC `expiresAt`, and supplies `rows` plus an explicit `selectedDomains` list.
Rows use the normal Bulk eligibility rules, including available profile
context, a Suspicious or Confirmed abuse disposition and retained risk evidence.
Supply `officialDomains`, `allowlistedDomains` and `commonInfrastructureDomains`
where applicable; excluded candidates never become additions.

Example plan shape (fictional input; replace the evidence and expiry):

```json
{
  "name": "Reviewed candidates",
  "basis": "Reviewed the selected page observation",
  "expiresAt": "2026-10-23T00:00:00.000Z",
  "selectedDomains": ["candidate.example.test"],
  "rows": [{
    "domain": "candidate.example.test", "availability": "registered",
    "analystDisposition": "suspicious", "risk": 80,
    "profileContext": { "sourceState": "ready" }
  }]
}
```

```sh
whoisleuth indicator-set revise indicator-plan.json --json --output indicators-r1.json
whoisleuth indicator-set inspect indicators-r1.json
whoisleuth verify-artifact indicators-r1.json --strict-exit
whoisleuth indicator-set stix indicators-r1.json --output indicators-r1.stix.json
whoisleuth indicator-set misp indicators-r1.json --output indicators-r1.misp.json
```

The text view of `indicator-set inspect` lists the 30-day UTC review workload
and earliest upcoming deadline, separate from expired and withdrawn counts.
`--json` still emits the verified revision itself. No deadlines are scheduled
or applied to another system.

Before applying an exported dnsmasq or RPZ file elsewhere, use
`whoisleuth indicator-set impact rules.txt --inventory known-good.json`.
Supply a JSON array of unique `{"hostname":"status.example.test","role":"Status page"}`
rows. The offline preview reports exact and descendant matches for the exported
IPv4 sink rules, or potential exact and wildcard overlap in the RPZ zone. It
does not evaluate wildcard precedence, emulate a deployed resolver, check other
record types or change any configuration. Use `--json`
for local structured output; the matches may expose your inventory.

For a revision, run `whoisleuth indicator-set impact proposed.zone --previous
earlier.zone --inventory known-good.json` (on one line). It reports names that
gain or lose potential coverage and counts names whose coverage is unchanged.
Both exports and the inventory are limited to 1 MiB each. A generated zero-rule
export is valid for a comparison; blank or unsupported files are not treated as
empty policy. The original single-file output is unchanged.

Later plans embed the last manifest as `previous` and explicitly list `renewIds`
or `withdrawIds`. New domains still require reviewed rows and selection.
`reintroduceDomains` permits a previously withdrawn domain to receive a new
identity; it never revives the old one. Missing domains stay unchanged.
Renewal updates the review window and note, not the original observation.

Keep previous manifests and use separate output paths. File ownership checks
reject concurrent source/destination changes and refuse replacing the input,
even with `--force`. STIX and MISP operations always emit JSON. MISP expiry is
a review deadline, not automatic deletion; exports require separate recipient
review. Digests verify content, not authorship or an unavailable earlier chain.

### Formats and exit behaviour

Terminal text is the default. Commands expose JSON, JSONL, CSV, Markdown, HTML
or domain-only output only where declared by the installed registry. Redirected
and machine output contains no ANSI or transient progress text.

- `--summary` and `--verbose` change presentation, not collection.
  Verbose Lookup includes retained technology signals and library advisory
  identifiers. Their source times are separate; ages are measured at output
  generation, not at a later replay.
- `lookup --browse` provides an interactive terminal view; press `?` for keys.
- `--events` writes versioned lifecycle events to stderr as JSON Lines. In
  `bulk` and `monitor-tick` each settled target or Lookup attempt adds one
  record with its index and outcome only; no target or evidence is included.
  For `monitor-tick`, `ok` is false for a recorded inconclusive attempt, even
  when its Lookup returned a response.
- `bulk --jsonl --stream` writes each selected record to stdout as its target
  settles, in completion order. Records keep their input `index`; the default
  `--jsonl` output waits for the run and keeps input order.
- `bulk --resume` checks the saved result's target and rejects full Lookup
  profiles. A checkpoint preserves observations; it does not verify that
  their source details are authentic or current.
- `--strict-exit` and `--fail-on` expose selected evidence states to automation.
- `lookup --junit` reports retained diagnostic source states, not version or
  timing metadata. Nested diagnostic failures remain failures; target-bearing
  diagnostic paths are not copied into the XML. This is not a truth verdict.
- `--output` writes a private local file atomically and refuses an existing path
  unless `--force` is also selected. Use separate paths for reports, selected
  file inputs and retained state, including when replacing a report. Commands
  that explicitly update their source still use their own checks.
- Ordinary report destinations are checked before collection. A missing
  parent directory or a known existing file without `--force` stops the run
  without a lookup. This does not guarantee write access. A new report never
  replaces a file that appeared during collection; a replacement refuses a
  detected change to the selected file.
- Bulk and Discover scan use exclusive local file leases for their checkpoint
  and snapshot writes. A competing run cannot replace a checkpoint it did not
  open, and a detected external edit is kept. After an interrupted process,
  inspect any remaining adjacent `.workflow.lock` file and remove it only
  after confirming that its owner is no longer using it.
- `--recover-output` works with `--output` on `lookup`, `bulk`, `discover-scan`
  and `manual`, and with `lookup --browse --save-lookup`. It only affects the
  final file, never a checkpoint. It requires terminal input, output and
  stderr outside CI. Omit it in scripts; saving never prompts by default.

#### Act on a policy result

Lookup, Bulk and Discover scan evaluate `--fail-on` against every collected or
restored result, before output filters. A fulfilled lookup can still match
`source-failure` through its diagnostics. Quiet and event output do not change
the policy exit: matches return **4**, with diagnostics on stderr. Ordinary
collection/checkpoint failures and Lookup's separate `--strict-exit` still apply.

For `monitor-once`, `source-failure` also checks the current run's constituent
source diagnostics, even when the Lookup fulfils. `inconclusive` checks incomplete
requested comparisons independently of the headline: MX drift does not hide
unavailable nameserver evidence. Skipped or unsupported sources are not failed
requests; an unsupported requested comparison can still be inconclusive.
Unconfigured expectations and historical source failures do not match these
policies. `material-drift` continues to mean unexpected complete observation
changes in the flight recorder, not a desired-state mismatch or missing evidence.
Policy matches return **4** in JSON and quiet modes too, without adding diagnostic
fields to monitor reports or checkpoints. Without a policy, rejected Lookups
retain their existing failure exit; constituent-source states alone do not.

Domain-control review keeps registration evidence at the registrable domain and
DNS, TLS and web evidence at the observed hostname. It selects the newest eligible
evidence within each scope; a newer child-host capture cannot replace an apex or
sibling's service evidence. Separately declared delegation scope is retained.
Historical Lookups use their retained availability domain, or their original
registration scope when no hostname was retained, never the submitted query.
`monitor-once` accepts only registrable-domain targets and rejects an admitted
child target before any collection starts. A wrong-host collector response is a
failed Lookup, not an extra successful observation or a retargeted check.

For `danger`, export your Brand Profiles from Brands and explicitly select Deep
collection. The same Risk model and Brand comparisons used by the console
evaluate the collected evidence without extra requests:

```bash
whoisleuth lookup candidate.example --deep --brand-profile brand.json --fail-on danger --json
whoisleuth bulk domains.txt --deep --brand-profile brand.json --fail-on danger --errors-only --json
```

The selected file uses the existing versioned Brand Profile export format,
must provide one unambiguous valid profile with an official domain, and is bounded
by the existing Brand Profile import byte limit. If the export contains multiple
profiles, add `--brand-id <exact-profile-id>` from the selected profile's `id`
field; no first-profile default is chosen. Its private fields are not copied into
results or checkpoints or sent to sources. Restore it explicitly when resuming.
Danger matches report the scoring-model version and evidence quality. The
coverage report does not count an incomplete or uninspected page as a complete
credential review; this qualification does not change the model's weights. The
threshold prioritises review, not confirmed maliciousness. Fast collection,
missing Brand context or ineligible registration evidence cannot establish a
match; exit **0** does not establish low risk, complete coverage or safety.
`inconclusive` and `source-failure` remain independently selected policies.

#### Configure local output and inspect source health

Put `--` before a filename that starts with a hyphen, for example
`whoisleuth verify-artifact -- ./-evidence.json`. Choose `--palette light`
or `--palette dark` for your terminal. `--no-color`, `NO_COLOR` and redirected
output suppress colour.

Local configuration profiles can set presentation, Fast collection, bounded
concurrency and observer labels. They cannot add targets, enable Deep
collection, choose output paths or approve network work. Explicit command
options override profile defaults.

`source-report` summarises collector-owned health envelopes in saved Lookup
and Bulk output. Raw publications and extension fields are not interpreted as
diagnostics, and missing health metadata remains unmeasured. Its text view groups
collection states, sample counts and durations under each source. Observation
durations and Lookup timings stay separate; merged-report distributions describe
retained report statistics, not a new measurement of individual requests. Within
one run, exact canonical repeats of a validated Lookup document or Bulk-item
record count once toward source-health samples; document counts still describe
the supplied inputs. Merging target-free reports pools their reported samples
without deduplication because overlap cannot be determined, so repeated
observations may remain counted more than once. The existing JSON
`reportsMerged` field identifies this path when non-zero; it does not add fields
or alter the source-report v1 limitations list. Terminal output and the browser
review show a fixed overlap warning for reports pooled through this path.

After verifying a domain-control or Lookup-claim passport, `verify-artifact`
suggests the compatible offline `interchange-report` command. Suggestions use
example filenames and never run automatically. Other artefact families receive
guidance only when the suggested reader supports that format.

The text output of `brief` groups selected facts in an indented source tree.
Each source keeps its collection state and observation time, including sources
with no fact selected for the brief; that does not mean the source was empty.
Conflicting values remain separate and include both the value state and source
state. Registration facts, including published DNSSEC status, belong to the
registrable domain. Service collection keeps its own observed hostname.
Incomplete or unknown page collection does not establish the absence of
password fields or external form actions.
Use `--json` for the structured report, which includes `observationHostname`
(null if not recorded), facts, source health, unknowns and an action plan.

`mail-review` keeps failed input targets, incomplete DNS coverage and original
collection times visible. Source-output and review-generation times do not
stand in for missing observation times. `domain-change` and
`domain-change-packet` retain authority, resolver and certificate observation
times; previously published version-2 and version-3 packets remain verifiable.
Current DNS convergence and domain-change inputs use version 2. Each snapshot
declares `queries`, for example
`[{"owner":"example.test","type":"MX","state":"observed"}]`.
An `observed` query with no matching records means an empty answer; `partial`
and `unavailable` queries do not. Omitted queries are not queried. Version-1
inputs remain readable but establish query scope only for supplied records.
An expected empty set alone cannot establish an observed empty answer.

Domain-control review version 3 keeps renewal reminders separate from observed
configuration: `due` and `not_due` describe the chosen review date, not DNS or
registration changes. Incomplete evidence remains `partial` even when a reminder
is due. Terminal and JUnit summaries report due reminders separately. Previous
review and monitor checkpoints retain their original versioned interpretation.

## Exit codes

See the [exit-code table](cli-reference.md#exit-codes).
An exit code is the number a command gives your terminal when it finishes. On
the very next line, use `echo $?` on macOS or Linux, or `$LASTEXITCODE` in
PowerShell, to see the previous command's number.
A completed command can still contain partial sources; use the selected
command's strict-exit policy when automation requires complete evidence.

For scripts, use `whoisleuth verify-artifact evidence.json --json --strict-exit`.
An incomplete verification returns **4** with that option. Without it, **0**
means a report was produced, not that the artefact passed verification; inspect
the report's state and checks.
Unencrypted workspace archives retain mutable root metadata outside their
section digests, so they return 4 under `--strict-exit` even when all supported
section checks pass. Structure-only exports can pass their narrower contract;
strict exit is not a ranking of cryptographic assurance. `interchange-report`
separately describes import/export support and is not the full verifier inventory.

## Command details

Run `whoisleuth <command> --help` for exact arguments, input ceilings, network
effects and output formats. The packaged [CLI reference](cli-reference.md) gives
the longer-lived compatibility and evidence contracts, while the generated
[online command reference](https://www.whoisleuth.com/cli/commands) provides a searchable index.

## Safety and limitations

WHOISleuth is a defensive investigation tool, not an authorisation mechanism.
Operators remain responsible for permission, applicable law and provider terms.
Incomplete evidence remains explicitly qualified, and analyst assertions remain
separate from observed facts.
