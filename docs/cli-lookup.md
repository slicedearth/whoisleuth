# Run and compare Lookups

[CLI guide](cli.md)

### Compare saved answers

For a first offline comparison, download **both** saved Lookup files from
[Quick tasks](https://www.whoisleuth.com/cli#quick-tasks). In their folder, run:

```bash
whoisleuth view earlier.json --browse
whoisleuth diff earlier.json later.json --browse
whoisleuth diff earlier.json later.json --json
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

Run `whoisleuth` and choose **v**. Type the path to a local file or drag it into the
prompt. One enclosing pair of quotes is accepted. The launcher does not
run shell syntax. The launcher checks the first four bytes to choose the evidence
ZIP or JSON reader, regardless of the filename. The reader then verifies the
file using its usual size and format checks. Or try one of these offline
checks from the folder containing the examples:

```bash
whoisleuth verify-artifact -- ./earlier.json
whoisleuth verify-artifact --package -- ./synthetic-claim-review.zip
```

The ZIP is a separate [claim review example](cli-packages.md#portable-evidence-files).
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
evidence ZIP (see [portable evidence files](cli-packages.md#portable-evidence-files)).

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

For a readable report, start with a private CLI domain Lookup. These
exports run offline:

```bash
whoisleuth export lookup.json --html --output report.html
whoisleuth export lookup.json --markdown --output report.md
```

HTML is self-contained. Source states and comparison results keep their
text and distinct border patterns in monochrome print. Markdown lists each
source under the field being compared. A successful source is not a safety
verdict. Review targets, paths and source details before sharing. Keep JSON
for replay or structured processing.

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

A Deep domain Lookup can use one reviewed KEV or registrar edition.
Pass `--source-edition FILE --source-digest sha256:…` with the independently
recorded digest. An invalid or stale edition stops before collection. This
does not add requests or automatically download a newer catalogue.

To maintain a local source cache independently of Lookups, run or schedule:

```bash
whoisleuth sources sync kev known-exploited-cache.json
whoisleuth lookup example.test --deep --source-cache known-exploited-cache.json
```

SSLBL stopped adding certificates on 3 December 2026. Deep Lookup now checks
the bundled archive locally for historical context only. A miss is inconclusive.
Remove any scheduled `sources sync sslbl` command: it exits 4 without making
a request or modifying your cache. Existing evidence exports, editions and
cache files remain readable. A stale edition cannot establish a change.

To recheck a retained leaf certificate without repeating the Lookup, use `whoisleuth view private-deep.json --source-cache certificate-cache.json --previous older-cache.json --json`. The earlier cache is optional; a reviewed `--source-edition FILE --source-digest sha256:…` can replace the selected cache. The report distinguishes TLS observation time from publisher, edition and review times. A new listing requires comparable publisher editions and the same observed leaf SHA-1. No match is not a safety verdict; no file, risk score or live source is changed.

To compare two SSLBL editions across several saved Lookups, use `whoisleuth certificate-editions first.json second.json --source-cache current-sslbl.json --previous earlier-sslbl.json --json`. It reads 1 to 12 private saved Deep domain Lookups in the order given (8 MiB each, 32 MiB in total) and admits each edition once. Each observation is newly listed, no longer listed, unchanged or unassessed, from its exact retained leaf SHA-1 only. A leaf needs a measured TLS time no later than its saved file and the review; an undated or later time, and unavailable, stale, out-of-order or inconclusive evidence, stays unassessed. A file that cannot be read is reported by its position or edition slot without its path. Hostnames and fingerprints are omitted unless you add `--include-identifiers`, and file paths are never shown. The single-file `view` review is unchanged.

Use an absolute file path in an OS scheduler. A daily schedule is sufficient.
Leave at least five minutes between KEV requests. Sync checks
only the named publisher set, sends no investigation data and keeps the last
accepted edition on a failed or held check (exit 4). It records an attempt in
the selected KEV cache even when no edition changes. A recent attempt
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

---

[CLI guide](cli.md) · Next: [Specialist checks and local tools](cli-specialist.md)
