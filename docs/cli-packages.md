# Check portable evidence files

[CLI guide](cli.md)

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

---

[CLI guide](cli.md) · Next: [Exchange workflows and manage indicators](cli-workflows.md)
