# WHOISleuth CLI guide

The CLI runs on your computer. It doesn't send your commands to the hosted
console. Start with a [local practice run](#first-commands), then
[compare two saved Lookups](cli-lookup.md#compare-saved-answers) or
[check the mail servers in a fictional Case](https://www.whoisleuth.com/examples#mail-claim).
For your installed version, run `whoisleuth --help` or add `--help` to a
command. See the [CLI reference](cli-reference.md) for file formats and limits.

## Installation

Use npm and Node.js 24 or later. Every 3.x release installs on Node.js 24; see
[which Node.js to choose](#choose-a-nodejs-version). Install once:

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

## First commands

Try a Lookup plan after installing the CLI. No domain is queried:

```bash
whoisleuth example.test --plan
```

The plan lists sources and request limits. A bare target **without** `--plan`
starts collection. For machine-readable output, add `--json`.
Use `whoisleuth commands --common` for the most common tasks.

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
- [Identify a saved file](cli-lookup.md#identify-a-saved-file) before choosing a reader.
- [Find a command](#command-groups) by task, format or flag.
- [Move a Lookup to the browser](cli-lookup.md#move-a-lookup-to-the-browser) without sharing the original.
- [Check a package](cli-packages.md#portable-evidence-files) and reproduce a claim.
- [Read exit codes](cli-reference.md#exit-codes) for scripts and automation.

For a saved-file exercise, put the downloads together without changing their
names. In macOS or Linux, run `cd "$HOME/Downloads"` if they are in your usual
Downloads folder. In Windows PowerShell, use `cd "$HOME\Downloads"` for the
same default folder. If you saved them elsewhere, put that folder's path in
quotes after `cd` instead. Use `pwd` (macOS or Linux) or `Get-Location`
(PowerShell) to check where the terminal is looking. Put file paths with spaces
in quotes, too.

## Choose how to read results

Run `whoisleuth` in an interactive terminal. Move through the groups with
the arrow keys or type a task to filter the list. The position counter
appears while filtering. Press **Enter** to open the selection, or type a
shortcut followed by **Enter**. **Esc** cancels and **q** then **Enter** exits.

The footer shows the equivalent next command with placeholders, not your
answers. For Fast and Deep Lookup, this is the offline plan. Collection
still needs your confirmation. A matching command from the catalogue opens
its help without running it.

Choose **b** for a quoted command preview. Start with **1** Lookup, **2** view
or **3** diff, or type another command or search term. Choose a shell and
enter arguments. The draft shows which arguments you supplied and lists
selected flags without repeating paths, targets or free text.

Type an available flag to add it, or **undo** to remove the last selection.
At the option prompt, press **Enter** for a quoted preview. **Esc** or
**q** cancels. Nothing runs until you deliberately run the resulting command.
Your input and the final preview appear on screen; do not type secrets.

- **Explain a flag:** `whoisleuth commands --explain --browse` lists compatible
  commands, dependencies and conflicts without making a request.
- **Read once:** `lookup`, `view` and `diff` accept `--linear` for one labelled
  item at a time, or `--plain` for compact text with no terminal decoration.
  Pick one presentation. Use `--json` instead for structured data.
- **Browse:** after opening evidence with `--browse`, press **:** to find a
  panel or local action. Type to filter, use the up and down arrows, then
  press **Enter** to select or **Esc** to close. These actions change only
  the view. Use **b** to go back, **/** to search displayed evidence and
  **?** for help. A search match in brackets is not a finding.
- **Compare:** in a terminal, carets (`^`) underline the differing span in
  comparable Lookup fields. In the browser, wide terminals show both sides
  together; narrow ones stack them. An active match takes priority over
  carets on that pair. A shortened value may have no underline. Read the
  field status and source limitations, and distinguish observation times
  from file creation times.
- **Return later:** the [file guide and shortcuts](https://www.whoisleuth.com/resources#files)
  explain what each reader accepts. The installed [Lookup guide](cli-lookup.md)
  includes an offline comparison.

## Lookup and local tools

### 1. [Run and compare Lookups](cli-lookup.md)

- <a name="compare-saved-answers"></a>[Compare saved answers](cli-lookup.md#compare-saved-answers)
- <a name="identify-a-saved-file"></a>[Identify a saved file](cli-lookup.md#identify-a-saved-file)
- <a name="collect-a-live-result"></a>[Collect a live result](cli-lookup.md#collect-a-live-result)
- <a name="browse-and-compare-files-offline"></a>[Browse and compare files offline](cli-lookup.md#browse-and-compare-files-offline)
- <a name="reading-portable-evidence"></a>[Reading portable evidence](cli-lookup.md#reading-portable-evidence)
- <a name="reading-a-saved-lookup-comparison"></a>[Reading a saved Lookup comparison](cli-lookup.md#reading-a-saved-lookup-comparison)
- <a name="recover-a-failed-save"></a>[Recover a failed save](cli-lookup.md#recover-a-failed-save)
- <a name="rendered-pages"></a>[Rendered pages](cli-lookup.md#rendered-pages)
- <a name="choose-a-retained-source-edition"></a>[Choose a retained source edition](cli-lookup.md#choose-a-retained-source-edition)
- <a name="move-a-lookup-to-the-browser"></a>[Move a Lookup to the browser](cli-lookup.md#move-a-lookup-to-the-browser)

### 2. [Specialist checks and local tools](cli-specialist.md)

- <a name="specialist-reviews-and-local-tools"></a>[Specialist reviews and local tools](cli-specialist.md#specialist-reviews-and-local-tools)
- <a name="local-read-only-tool-adapter"></a>[Local read-only tool adapter](cli-specialist.md#local-read-only-tool-adapter)
- <a name="offline-bimi-certificate-and-logo-checks"></a>[Offline BIMI certificate and logo checks](cli-specialist.md#offline-bimi-certificate-and-logo-checks)
- <a name="can-i-remove-an-endpoint-or-roll-over-a-signing-key"></a>[Can I remove an endpoint or roll over a signing key?](cli-specialist.md#can-i-remove-an-endpoint-or-roll-over-a-signing-key)
- <a name="verify-a-planned-dns-change"></a>[Verify a planned DNS change](cli-specialist.md#verify-a-planned-dns-change)
- <a name="offline-certificate-log-and-timestamp-proofs"></a>[Offline certificate-log and timestamp proofs](cli-specialist.md#offline-certificate-log-and-timestamp-proofs)
- <a name="offline-dns-root-trust-anchor-publication"></a>[Offline DNS root trust-anchor publication](cli-specialist.md#offline-dns-root-trust-anchor-publication)
- <a name="monitoring-workload-and-selected-warning-data"></a>[Monitoring workload and selected warning data](cli-specialist.md#monitoring-workload-and-selected-warning-data)
- <a name="choose-source-settings-and-review-local-lists"></a>[Choose source settings and review local lists](cli-specialist.md#choose-source-settings-and-review-local-lists)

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
whoisleuth commands --find takedown
whoisleuth commands --json
whoisleuth manual | man -l -
```

Root help and `commands --common` list the same commands in the same
purpose groups. On narrow terminals the request label stays with its
command. Set `NO_COLOR=1` to turn off colour without losing these labels.
The offline heading describes help itself. A command labelled `network unless --plan`
can contact sources without asking for confirmation when you run it.
In `lookup --help`, the indented usage lines belong to one command.
Read **Boundary** for what it sends, what stays local and what it retains.
Run `whoisleuth commands` for the full list.
Use **--find** for a task, such as `takedown`, `phishing`, `renewal`, `what
changed` or `still live`, or for words in the command descriptions, file formats
and options. A matching task is shown under its command.
Quote multiple words to require all of them. A term starting with `--` must
match a complete flag. If the list is empty, remove a word or another filter.
The text list shows when a request is possible. For example, `doctor` needs
`--network` to go online, whereas `lookup` needs `--plan` to stay offline.
In the JSON catalogue and `--mode network` filter, network includes commands
that can make requests, even if a particular invocation stays offline.

`bulk --plan` counts distinct lookup targets after normalisation and reports
invalid rows, repeated lines and alternate forms of the same target separately.
The input limit still applies to unique lines. A plan makes no lookups.

For a guided choice run `whoisleuth` in an interactive terminal:

- In the interactive list, use **↑** and **↓** to move. The position in the
  heading appears when the list is filtered or too tall for the window.
  **Equivalent** previews the selected command with placeholders, not your input.
- Pick **i** Investigate, **r** Respond, **a** Assure or **u** Utilities.
  Use **n** and **p** for the next and previous pages, a number for that
  command's help, or **Enter** to go back. **q** exits the launcher.
- **s** searches the catalogue. **v** verifies a file you select.
- **1–9** on the main menu open the usual shortcuts. You can correct a mistyped
  number or Lookup target twice. Check the proposed plan: only **y** or **yes**
  starts collection. **q** exits the menu.

The website command reference separates **Conditional network** from
**Network required**. Its **Network-capable** filter includes both. Check the
command's options for the exact boundary: `doctor` runs offline by default.

## Workflow guides

### 3. [Choose sources and collection boundaries](cli-collection.md)

- <a name="collection-boundaries"></a>[Collection boundaries](cli-collection.md#collection-boundaries)
- <a name="compare-selected-resolvers-and-archive-records"></a>[Compare selected resolvers and archive records](cli-collection.md#compare-selected-resolvers-and-archive-records)
- <a name="watch-a-brand-keyword"></a>[Watch a brand keyword](cli-collection.md#watch-a-brand-keyword)
- <a name="selected-network-directory-context"></a>[Selected network-directory context](cli-collection.md#selected-network-directory-context)
- <a name="message-and-link-intake"></a>[Message and link intake](cli-collection.md#message-and-link-intake)
- <a name="local-ip-location-database-review"></a>[Local IP-location database review](cli-collection.md#local-ip-location-database-review)
- <a name="contextual-reviews"></a>[Contextual reviews](cli-collection.md#contextual-reviews)
- <a name="registrar-reporting-routes"></a>[Registrar reporting routes](cli-collection.md#registrar-reporting-routes)
- <a name="message-header-review"></a>[Message-header review](cli-collection.md#message-header-review)

### 4. [Manage local Cases](cli-cases.md)

- <a name="output-and-automation"></a>[Output and automation](cli-cases.md#output-and-automation)
- <a name="local-case-files"></a>[Local case files](cli-cases.md#local-case-files)
- <a name="start-a-working-file"></a>[Start a working file](cli-cases.md#start-a-working-file)
- <a name="record-an-assessment-and-recheck"></a>[Record an assessment and recheck](cli-cases.md#record-an-assessment-and-recheck)
- <a name="compare-a-response-with-recorded-deliveries"></a>[Compare a response with recorded deliveries](cli-cases.md#compare-a-response-with-recorded-deliveries)

### 5. [Check portable evidence files](cli-packages.md)

- <a name="portable-evidence-files"></a>[Portable evidence files](cli-packages.md#portable-evidence-files)
- <a name="reproduce-a-claim-from-a-package"></a>[Reproduce a claim from a package](cli-packages.md#reproduce-a-claim-from-a-package)
- <a name="how-the-picker-works"></a>[How the picker works](cli-packages.md#how-the-picker-works)
- <a name="check-which-observations-are-comparable"></a>[Check which observations are comparable](cli-packages.md#check-which-observations-are-comparable)
- <a name="exchange-folders-and-encrypted-packages"></a>[Exchange folders and encrypted packages](cli-packages.md#exchange-folders-and-encrypted-packages)

### 6. [Exchange workflows and manage indicators](cli-workflows.md)

- <a name="exporting-a-fixed-workflow-for-review"></a>[Exporting a fixed workflow for review](cli-workflows.md#exporting-a-fixed-workflow-for-review)
- <a name="resuming-a-fixed-workflow"></a>[Resuming a fixed workflow](cli-workflows.md#resuming-a-fixed-workflow)
- <a name="choose-inputs-for-the-next-step"></a>[Choose inputs for the next step](cli-workflows.md#choose-inputs-for-the-next-step)
- <a name="reuse-a-collection-without-extracting-files"></a>[Reuse a collection without extracting files](cli-workflows.md#reuse-a-collection-without-extracting-files)
- <a name="managed-indicator-revisions"></a>[Managed indicator revisions](cli-workflows.md#managed-indicator-revisions)

### 7. [Automate output and act on results](cli-automation.md)

- <a name="formats-and-exit-behaviour"></a>[Formats and exit behaviour](cli-automation.md#formats-and-exit-behaviour)
- <a name="act-on-a-policy-result"></a>[Act on a policy result](cli-automation.md#act-on-a-policy-result)
- <a name="configure-local-output-and-inspect-source-health"></a>[Configure local output and inspect source health](cli-automation.md#configure-local-output-and-inspect-source-health)

## Troubleshooting and updates

If the command is not found, check `node --version` and `npm --version`, then
reopen your terminal. Check the local runtime with `whoisleuth doctor`.

Update and verify an existing installation with:

```bash
npm install -g --ignore-scripts @slicedearth/whoisleuth-cli@latest
whoisleuth --version
whoisleuth doctor
```

The package and application share one semantic version. The package requires no
dependency lifecycle scripts. From a repository checkout, replace `whoisleuth`
with `node bin/whoisleuth.mts`; maintainers can verify the exact package closure
with `npm run cli:package:check`.

On Windows, if PowerShell blocks a script launcher, use `npm.cmd`, `npx.cmd` or
`whoisleuth.cmd` without changing execution policy. For example, create
and reopen a fictional Case offline in PowerShell or Command Prompt:

```powershell
whoisleuth.cmd case open --domain example.test --output "Review copy.json"
whoisleuth.cmd case show "Review copy.json"
```

Use `--output` where supported to write UTF-8 directly. Windows PowerShell
5.1 can write UTF-16 with `>`. If you have an original, keep it unchanged
and save a separate UTF-8 copy; changing the encoding changes the digest.
Choose a private output folder on a drive that supports hard links for new
reports. On Windows, new files inherit the folder's
access rules; a Unix file mode does not make a shared destination private.

For a failed save, see [recovery options](cli-lookup.md#recover-a-failed-save). To collect
rendered pages, you need the [separate companion](cli-lookup.md#rendered-pages).

### Choose a Node.js version

The package accepts Node.js 24 and later, and no 3.x release will raise that
minimum. The minimum only says what can run the CLI. It does not promise that the
Node.js project still fixes security problems in that version.

- **Tested:** each release is tested in full on Node.js 24, a long-term support
  version. The installed package also gets a shorter check on Node.js 26.
- **Allowed, but not tested:** npm also installs the CLI on other versions after 24.
- **Security support:** the Node.js project sets the dates. Look them up in its
  [release schedule](https://nodejs.org/en/about/previous-releases).

Use the newest update of a long-term support version that still gets security
fixes, and move to the next one before its support ends. An older Node.js can still
run the CLI after that date, but nobody fixes new problems in it.

### What stays the same in 3.x

A script that works with 3.0.0 keeps working with later 3.x releases:

- Commands, options, accepted values and number ranges stay. A default does not
  change, and no earlier command line needs a new option.
- A command that makes no requests stays offline.
- JSON keeps its schema, version and fields, and CSV keeps its columns in the same
  order. Files that 3.0.0 can read stay readable.
- `--output` still keeps an existing file unless you add `--force`. Exit codes keep
  their meaning.

A later release can add commands, options, values, JSON fields and CSV columns
after the last one. A new default or JSON version waits for 4.0, or needs an option
that you choose. So ignore JSON fields that you do not know, and read `schema` and
`version` first. Do not match help text or terminal wording, because both can change.

Results can still differ, because sources, bundled data and corrected mistakes change
what a command finds. A security fix can also refuse input that was accepted before.

Watchlist files are one example. `watchlist-review export`, an approved
`monitor-tick --json`, browser exports, backups and monitoring plans all write
version 9 in every 3.x release, even if the browser stores its lists in a newer way.
If a list ever holds something that version 9 cannot express, the export stops and
names the field. It does not leave the value out.

### Check scripts after an upgrade

If you have scripts that were written for 2.14.0 or 3.0.0, list what changed since
that release:

```bash
whoisleuth doctor --upgrade-from 2.14.0
whoisleuth doctor --upgrade-from 3.0.0 --json
```

The report covers every release after the one you name, and each entry says which
release made the change. Each entry names the commands, new options, output versions
and exit statuses that changed. It describes the earlier and current behaviour, says
what to do, and gives an example that makes no requests. If nothing changed, the
report says so. The entries are in three groups:

- `update`: a script that uses this can break.
- `check`: the same field, file or exit status can now mean something else.
- `added`: new, so no earlier script depends on it.

The report is built into the package. It runs none of the examples, makes no
requests, and does not look for or read your scripts or saved results. The common
file options still apply: `--config` or `--profile` reads a configuration file, and
`--output` writes the report to the file you name.

The report lists differences that were confirmed between the releases. It is not
a comparison of every limit that applies while a command runs, such as file sizes and
record counts.

Other releases are refused with exit `2`, and so is adding `--network`,
`--summary-json` or `--quiet`. The JSON has the schema
`whoisleuth.cli.upgrade-report`, and is the same each time for one installed release.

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
If verification cannot produce a report, exit **3** leaves standard output
empty. Check standard error for the reason, even with `--json`. For example,
request a fresh copy for invalid JSON or a duplicate key. For a failed
integrity check, compare with the original export before relying on the file.
Opening a file with `view` does not verify its integrity.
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
