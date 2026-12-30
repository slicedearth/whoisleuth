# Exchange workflows and manage indicators

[CLI guide](cli.md)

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
failures and are retried on resume. If a step fails, a `--json --output` file
still saves the completed steps and the failure, and the exit status is
unchanged. Step diagnostics stay on stderr, separate from checkpoint JSON. New
network steps still need `--approve-network`.

Supply a hostname, not a URL, for a domain or candidate step. An empty
resume file or a retained Lookup for a different hostname or collection
mode stops the workflow before it runs another step. Select the correct
checkpoint or start a new run without `--resume`.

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
conclusive comparison. Registration values are compared only when the RDAP or
WHOIS publication names the domain, states the value and is complete for it. WHOIS is used
when it names the domain and RDAP does not. Other values stay visible as not
comparable. Such a value, or a source that failed without one, does not end a
timeline interval.
Source-health changes and persistent registration conflicts
remain visible, but a conflict alone is not a changed transition. Candidate and
domain-control intent inputs remain analyst selections. No external file is inferred
or extracted automatically.

To see why two copies show a different registrar, date or set of nameservers,
add `--field`:

```sh
whoisleuth timeline first.json bulk-session.json case.json \
  --field expires --domain example.test
```

It accepts saved Lookups, Lookup evidence, Case exports and Bulk session
exports. Use a domain name, not a URL, with `--domain`. If there are more than
60 copies, the first stays the reference and each file gets a place before the
remaining copies are taken in order. The result counts the copies left out of
each file. Each copy shows its publication, the
values it passed over, whether its time is an observation or a receipt, and any
precision that was lost. The comparison says when a format did not record the
reason for a difference.

`reconcile` lists each observation time and declared observer/vantage. It
compares eligible observations within one hostname or registration publication
when there is a single comparable group. Other observations remain visible;
two comparable groups are not pooled or chosen by input order. Distinct labels do
not verify independent collection; timing and shared caches can affect results.

`domain-control-flight-recorder` retains the last comparable complete observation
across failed or partial collections. A changed recovery records the interval
between complete source observations; it does not assign the change to the
recovery time. In version 3, `incompleteObservations` counts intervening
captures, not necessarily observations inside the interval. New reports
separate source times inside, outside and unknown in the explanation.
An approved window must contain that entire interval. Historical
report versions remain readable without acquiring this newer qualification.
In a current saved Lookup, registration values are complete only if the
publication names the domain. Lookups saved before version 3 may leave the name out.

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
replacing it. Without `--json`, a run refuses to replace a saved workflow,
because a text report cannot be resumed. Checkpoint JSON is written on one line
when only that fits the size that a resume accepts. If the result could not be
resumed at all, the run fails without writing it to stdout or the file. File
output holds private adjacent `.workflow.lock` files for the selected resume
and output paths until publication. Another writer is refused; changes to
either file during execution prevent replacement. State files must be regular
files without symbolic or additional hard links.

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

---

[CLI guide](cli.md) · Next: [Automate output and act on results](cli-automation.md)
