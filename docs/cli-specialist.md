# Specialist checks and local tools

[CLI guide](cli.md)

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

### Check nameservers before a delegation

`whoisleuth review-evidence nameservers.json --strict-exit` accepts
`whoisleuth.nameserver-preflight.input` version 1: the `domain`, its
`intendedNameservers` (up to eight) and one observation for each that you
collected. An observation names its `source`, `observedAt` time and `state`,
with any `addresses`, `authoritative` answer, `servedNameservers`, `soaPrimary`
and `soaSerial`. The review makes no DNS or registry request.

The result is **ready** only when each nameserver answered with authority,
served the intended set and returned an SOA, and any name inside the domain has
a public address. Missing or partial evidence never counts as ready.

Version 2 of the result also reports what the names share. This is separate
from readiness and does not change the exit code:

- **Parent names** groups the names by registrable domain.
- **Addresses** says whether the supplied addresses are identical, partly
  shared or separate, and lists each shared address with its names. IPv4 and
  IPv6 addresses count separately, and different spellings of one IPv6 address
  count once.
- When an address is missing or an observation is partial, the result says for
  how many names the addresses are complete. It reports sharing as unknown
  unless a shared address was supplied.

Four names under one parent on one address can therefore be ready and still
depend on that one address. A shared parent or address does not show one
operator, one physical system or a certain failure, because one address can be
served from many places.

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
with its global settings. A plan from the browser holds the watchlist in the
same version 9 form as an export, so a CLI that does not know that version refuses it. Request counts, storage and cost remain unestimated.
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
--json --output observations.json`. For JSON Lines progress on standard error,
use `monitor-tick plan.json --state monitor-state.json --approve-network --json --events`
instead. This writes the observations to standard output. Each invocation starts at most two serial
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

#### Review local monitoring changes

The state file keeps every accepted change until you review it, even after the
checks around it have left the six-check history.

1. Run `whoisleuth monitor-review monitor-state.json` to see each changed domain,
   its values, when that domain itself was checked, what its latest check shows
   and the last run of each list. Add `--select <domain>` to see one domain;
   repeat it for more. This reads the file and makes no requests.
2. After reviewing the changes, run the command printed at the end, which adds
   `--acknowledge <review code>`. The code covers exactly the changes shown. If a
   later cycle or another review changed them, nothing is recorded and you are
   asked to show them again.

`--json` gives the same content as `whoisleuth.cli.monitor-review` version 1. The
review is saved in the state file under the same lock as `monitor-tick`, and the
Watchlist export carries the changes. A review made here does not mark anything
as reviewed in a browser or a hosted deployment. State files do not hold watch
reasons or conditions. After an import, the browser compares its own saved
conditions with the imported checks.

State files are now version 2. Version 1 files still open and are upgraded when
the next cycle or review is saved; earlier CLI versions cannot read the new file,
so keep a copy if you may need to go back. In an upgraded file, changes that had
already left the history cannot be recovered, and the review says from when its
record is complete.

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
is required. One command accepts 161 arguments and each selector uses two, so a
review has room for at most 78 selectors of all kinds. The context file and output
options use the same allowance. Matching uses canonical ASCII/punycode text without token, typo,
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

---

[CLI guide](cli.md) · Next: [Choose sources and collection boundaries](cli-collection.md)
