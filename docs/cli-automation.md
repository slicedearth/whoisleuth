# Automate output and act on results

[CLI guide](cli.md)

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
  For `monitor-tick`, `started` means the command has begun, not that a
  request was sent. If the plan, state or checkpoint cannot be used, expect
  `started` followed by `failed` without any item events. A tick reports
  completion only after releasing its file locks.
  On a recorded inconclusive attempt, `ok` is false even
  when its Lookup returned a response. A Lookup using a source cache with no
  accepted edition emits a warning event and continues with bundled data.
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
  without a lookup. New reports require hard links for atomic publication.
  For a new report from a network-capable command, the CLI checks support
  with a temporary empty file and link in that folder before collection.
  Plans skip this probe. Choose a private folder on a compatible drive if
  the check fails. This does not guarantee the final save. A new report never
  replaces a file that appeared during collection; a replacement refuses a
  detected change to the selected file.
- `view --json` and `monitor-once --json` write JSON on one line when the
  indented form would be too large to open again. If that is too large as well,
  the command fails and an existing file is unchanged.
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
If its time was refused, or is later than the brief, the source is shown as
partial and undated, and its answer does not establish an absence.
Conflicting values remain separate and include both the value state and source
state. Registration facts, including published DNSSEC status, belong to the
registrable domain. A publication that does not name the domain, or is incomplete for
a value, does not supply that fact. Service collection keeps its own observed hostname.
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

Convergence uses one latest observation per observer. If reports at that
time disagree, the observer cannot establish agreement. The review keeps
the conflicting reports and does not substitute an older answer. Observations
dated after the review cannot establish convergence or change readiness.
For each record set, the earliest post-change observation must be at least
as recent as the last baseline observation. Overlapping windows cannot
establish a change. A scheduled milestone can be in the future; its actual
observation, like a preflight or zone observation, cannot.

Domain-control review version 3 keeps renewal reminders separate from observed
configuration: `due` and `not_due` describe the chosen review date, not DNS or
registration changes. Incomplete evidence remains `partial` even when a reminder
is due. Terminal and JUnit summaries report due reminders separately. Previous
review and monitor checkpoints retain their original versioned interpretation.

---

[CLI guide](cli.md)
