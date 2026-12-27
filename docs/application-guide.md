# Application guide

Choose a starting point:

| I want to… | Start here | Look for |
|---|---|---|
| Learn without running a lookup | [Illustrated walkthrough](illustrated-walkthrough.md) | The same mail server names in a Case and its original file |
| Investigate one name | [Lookup](application-lookup.md#lookup) | Which sources answered, when, and what still needs checking |
| Review a list | [Bulk](application-triage.md#bulk) | Rows worth opening, including incomplete results |
| Continue an investigation | [Dashboard](application-dashboard.md#dashboard) | Work needing attention and recent Cases |
| Share a finding | [Prepare a handoff](#prepare-a-handoff) | The exact evidence your recipient can check |

The console groups tools by what you want to do:

- **Investigate** collects and compares evidence.
- **Respond** records decisions and prepares response material.
- **Assure** reviews later observations, watchlists and owned-domain controls.

Network collection and external actions remain explicit. The generated
[privacy/data-flow catalogue](privacy-data-flow-catalogue.md) lists request,
recipient, retention and export boundaries.

- [Start work](#start-work): choose a tool and reading setup.
- [Review and compare](#review-and-compare): inspect queues and retained evidence.
- [Review links and files](application-intake.md#review-links-and-files): read supplied material locally.
- [Collect evidence](application-evidence.md#fast-and-deep-collection): choose what to request.
- [Cases and response preparation](application-cases.md#cases-and-response-preparation): turn observations into a record and plan a response.
- [Prepare a handoff](#prepare-a-handoff): check the recipient's actual view.
- [Resume and recover](#resume-and-recover): return to a context or saved checkpoint.

## Start work

Open [Dashboard](application-dashboard.md#dashboard) for saved work and first actions, [Lookup](application-lookup.md#lookup)
for a single target, or [Bulk](application-triage.md#bulk) for a list. [Brands](application-brands.md#brands) organises
candidate review, and [Workspaces and encryption](application-dashboard.md#workspaces-and-encryption)
explains where saved work lives and how to protect it.

| If you see… | Check this first |
|---|---|
| An empty Dashboard after changing browser or device | Open the original browser profile and workspace. Signing in doesn’t copy its saved Cases. See [Resume and recover](#resume-and-recover). |
| A result with missing sources | Check the selected [collection depth](application-evidence.md#fast-and-deep-collection) and each source’s state before repeating the request. |
| A claim you can’t reproduce from a ZIP | Check that the original is included and belongs to the selected observation. Start with the [worked example](illustrated-walkthrough.md). |

Open the colour theme button at the foot of the sidebar (under **More** on
a phone). **Reading density** defaults to **Comfortable**. Choose **Compact**
for denser rows
and full-width console workspaces, or **Spacious** for more room between
records. Turn off decorative effects for plain backgrounds
without scanlines or glows. The console command palette lists keyboard shortcuts
below its results, and **Show brief keyboard hints** adds hints beside the page
search for this visit. Its **Documentation** scope searches the public guides and
command reference, not your saved Cases.

The command reference's **Build this command** editor checks arguments against
the CLI's grammar and quotes them for Bash, zsh, sh or PowerShell. The editor
and Case capture share your shell choice until the page reloads. Long
PowerShell commands warn when they may exceed the Windows batch launcher’s
limit. Keep paths short and check the complete command before running it. Lookup's
**Continue in the CLI** starts with an offline plan for the current target and
depth; optional browser source selections do not carry over to the CLI.

Open the command palette with **Ctrl+K** or **⌘+K** (Command+K on Mac) to reach
current-page actions. **Workspace → Reading mode** temporarily hides the main
navigation and workspace controls on the current page. In Lookup, **Read wide**
on an evidence section does the same. Choose **Exit reading mode** to return.
Your layout and density choices stay intact.

Use the [file compatibility guide](https://www.whoisleuth.com/resources#files)
before opening an unfamiliar export. In the [keyboard reference](https://www.whoisleuth.com/resources#keys),
search by task and print just the matching shortcuts.

Public guides share documentation search, section navigation and print layouts.
In **Methodology**, **Analyst field cards** is a compact reference for scope,
source states, comparison and handoff; select **Print field cards only** before
**Print this guide** to print just the cards.

[Practise with fictional evidence](application-dashboard.md#practise-with-fictional-evidence) before
working with your own records.

## Review and compare

### Inspect a queue

Brand candidates, the Review Inbox, Bulk's Review view and the Case list share an
**Inspect** workflow. On wide screens the queue stays beside the current item; on
narrow screens one pane shows at a time. **Back to queue** returns without clearing
filters or selections, and Escape closes inspection when you are not editing.
Inspecting an item does not select it for a batch action.

### Record a decision or keep moving

In the Review inbox, **Record decision** saves without requesting a move.
**Save and review next** asks to open the following row after a successful
save. **Skip to next unresolved** moves forward without recording anything.
In Bulk, remove individual active filters above the results even with the
tools panel closed. In the desktop **List**, **Collapse row controls** hides
editing controls until you expand a row. Use the chevron for details and
actions, or select the domain to open it in Lookup.

### Check for earlier sightings

Before you create another Case, Bulk's Review view and the Brand candidate
inspector list saved Cases that already retain exactly the same hostname: as a
Lookup snapshot, evidence pin, incident link or imported claim, with the latest
observation date. Only identical hostnames match, and a match does not link or
merge the Cases or show that they share an operator.

### Compare registration dates

An exact hostname sighting with a date can also be checked against one
selected, saved domain history report from its matched Case. Open **Registration
context from saved evidence**, then **Compare with saved registration
boundaries** to see which declared dates the latest dated evidence precedes.
The same check is available beside matching hostnames in external intelligence
preview. Missing report bytes or undated evidence cannot establish the order;
a saved declaration is not a verified registration or ownership event.

### Change the presentation for this tab

Open **Workspace** in the header and choose **Layout for this tab**:

- **Analyst Desk** is the balanced default.
- **Evidence Bench** gives the evidence inspector more room and shows pinned
  checkpoints beside the current task on wide screens. In a Case, use
  **Subjects** for other incidents and saved observations, the centre to
  inspect evidence, and **Workpad** for notes, decisions and next actions.
  **Hide Workpad** gives the inspector more space without discarding a
  draft. Choose **Show Workpad** to resume. At smaller widths, switch
  between those panes without leaving the Case.
- **Field Journal** stacks the inspector and gives timelines a more spacious
  reading layout.

The layout lasts while the console is open in this tab and changes nothing else.
**Reference → Public homepage** opens the public site in a new tab. On a
phone, open **More** to find **Reference**.

### Review candidate patterns

Brand candidate **Explainable pattern groups** shows the candidates behind each
matching rule, with their review status, declarations and exceptions. Groups follow
the current filters and may overlap; **Inspect** opens a candidate and returns you
to the same group page. Every candidate also stays in the main queue.

### Organise Case tags

Case inspection is a read-only preview; **Open Case workspace** opens the editor.
In the Case list, **Organise Case tags** lets you select Cases across pages, preview
exactly which tags will be added or removed, then apply the change once. If any
selected Case conflicts or the change would remove stored evidence, nothing is
changed. If a save's outcome is unclear, reload and check the saved tags before
trying again.

### Compare retained observations

In **Retained change review**, choose a comparison. Its exact-row summary
separates changes in retained observations from changes in coverage and rows
that could not be compared. Choose a group to go to those rows, or show all
exact rows, including equivalent evidence. **Back to summary** returns to the
selected group without clearing report selections. Counts cover available rows only.
Select the rows you want and use **Download selected rows** for a plain-text
report of those values, their source states, times and limitations. Nothing is
selected for you. Selected values may still be private, so review the file
before sharing. The report is for reading,
not for importing, and it reflects the comparison on screen; reload to include
changes made elsewhere.

## Prepare a handoff

In a prepared response packet, **Recipient reading view** offers the full report,
a brief, the selected evidence and its timeline, all from the packet's own
contents; printing uses the full report and optional JSON appendix. **Compare
disclosures — analyst only** sets your ordinary Case report beside the recipient's
JSON so you can see what the recipient will not receive. It can show private
fields, so it is never printed or exported.

See [Cases and response preparation](application-cases.md#cases-and-response-preparation) for the
response workflow and [Reports, imports and exports](application-storage.md#reports-imports-and-exports)
for portable files.

## Resume and recover

**Pin checkpoint** in a Case evidence timeline keeps up to four references in the
current tab. Open **Workspace → Tab references → Pinned checkpoints** to reopen them
or set two from the same Case side by side. **Navigation trail** lists up to eight
recent Case and infrastructure views and returns you to each with its filters and
pages. **Favourites in this tab** keeps up to eight links to Case sections, Monitor
views, tools and reference pages; a favourite opens the current records rather
than a saved snapshot. All of these clear when you reload, lock, sign out or leave
the console, and a deleted Case shows as unavailable.

Review Inbox forms keep their drafts while you inspect other items; save a review
position to keep them across a reload.

Each recovery tool has its own job: a saved review position resumes your queue,
filters and selection in this browser; a pinned checkpoint revisits exact evidence
in this tab; a workspace backup moves saved records to another workspace. Finish
and save Case forms before a backup if their contents need to travel with it. See
[Browser-local storage and archives](application-storage.md#browser-local-storage-and-archives) for
backup, restore and original-file recovery.

## Task guides

### 1. [Resume saved work](application-dashboard.md)

- <a name="dashboard"></a>[Dashboard](application-dashboard.md#dashboard)
- <a name="workspaces-and-encryption"></a>[Workspaces and encryption](application-dashboard.md#workspaces-and-encryption)
- <a name="guided-investigations"></a>[Guided investigations](application-dashboard.md#guided-investigations)
- <a name="practise-with-fictional-evidence"></a>[Practise with fictional evidence](application-dashboard.md#practise-with-fictional-evidence)

### 2. [Investigate one name](application-lookup.md)

- <a name="lookup"></a>[Lookup](application-lookup.md#lookup)
- <a name="choose-what-to-collect"></a>[Choose what to collect](application-lookup.md#choose-what-to-collect)
- <a name="read-the-result"></a>[Read the result](application-lookup.md#read-the-result)

### 3. [Review links and files](application-intake.md)

- <a name="review-links-and-files"></a>[Review links and files](application-intake.md#review-links-and-files)
- <a name="trace-a-page-request-in-a-har-file"></a>[Trace a page request in a HAR file](application-intake.md#trace-a-page-request-in-a-har-file)
- <a name="compare-a-reported-sign-in"></a>[Compare a reported sign-in](application-intake.md#compare-a-reported-sign-in)
- <a name="check-expected-permissions-and-replay-observations"></a>[Check expected permissions and replay observations](application-intake.md#check-expected-permissions-and-replay-observations)

### 4. [Read and retain a Lookup](application-evidence.md)

- <a name="fast-and-deep-collection"></a>[Fast and Deep collection](application-evidence.md#fast-and-deep-collection)
- <a name="reading-the-result"></a>[Reading the result](application-evidence.md#reading-the-result)
- <a name="read-the-result-header-and-key-facts"></a>[Read the result header and key facts](application-evidence.md#read-the-result-header-and-key-facts)
- <a name="follow-a-website-destination"></a>[Follow a website destination](application-evidence.md#follow-a-website-destination)
- <a name="compare-saved-evidence-and-check-source-limits"></a>[Compare saved evidence and check source limits](application-evidence.md#compare-saved-evidence-and-check-source-limits)
- <a name="retaining-a-lookup"></a>[Retaining a Lookup](application-evidence.md#retaining-a-lookup)

### 5. [Discover and triage candidates](application-triage.md)

- <a name="discover"></a>[Discover](application-triage.md#discover)
- <a name="bulk"></a>[Bulk](application-triage.md#bulk)

### 6. [Review brand coverage](application-brands.md)

- <a name="brands"></a>[Brands](application-brands.md#brands)
- <a name="check-certificates-and-brand-identity"></a>[Check certificates and brand identity](application-brands.md#check-certificates-and-brand-identity)
- <a name="rehearse-dns-changes-and-review-domain-lists"></a>[Rehearse DNS changes and review domain lists](application-brands.md#rehearse-dns-changes-and-review-domain-lists)
- <a name="understand-mail-and-nameserver-checks"></a>[Understand mail and nameserver checks](application-brands.md#understand-mail-and-nameserver-checks)
- <a name="compare-mail-reports"></a>[Compare mail reports](application-brands.md#compare-mail-reports)

### 7. [Monitor changes](application-monitor.md)

- <a name="review-inbox-and-monitoring"></a>[Review inbox and monitoring](application-monitor.md#review-inbox-and-monitoring)

### 8. [Build a Case](application-cases.md)

- <a name="cases-and-response-preparation"></a>[Cases and response preparation](application-cases.md#cases-and-response-preparation)
- <a name="review-a-decision-and-check-the-original-files"></a>[Review a decision and check the original files](application-cases.md#review-a-decision-and-check-the-original-files)
- <a name="ask-another-analyst-to-reproduce-a-claim"></a>[Ask another analyst to reproduce a claim](application-cases.md#ask-another-analyst-to-reproduce-a-claim)
- <a name="compare-two-exports-or-response-packets"></a>[Compare two exports or response packets](application-cases.md#compare-two-exports-or-response-packets)
- <a name="follow-a-decision-across-the-workspace"></a>[Follow a decision across the workspace](application-cases.md#follow-a-decision-across-the-workspace)

### 9. [Prepare a response](application-response.md)

- <a name="prepare-a-response"></a>[Prepare a response](application-response.md#prepare-a-response)
- <a name="record-delivery-and-recheck-the-evidence"></a>[Record delivery and recheck the evidence](application-response.md#record-delivery-and-recheck-the-evidence)
- <a name="rehearse-containment"></a>[Rehearse containment](application-response.md#rehearse-containment)
- <a name="check-which-incident-objects-a-response-covers"></a>[Check which incident objects a response covers](application-response.md#check-which-incident-objects-a-response-covers)
- <a name="trace-an-incident-and-review-provider-responses"></a>[Trace an incident and review provider responses](application-response.md#trace-an-incident-and-review-provider-responses)
- <a name="check-evidence-before-handing-it-over"></a>[Check evidence before handing it over](application-response.md#check-evidence-before-handing-it-over)
- <a name="follow-up-or-correct-a-delivery"></a>[Follow up or correct a delivery](application-response.md#follow-up-or-correct-a-delivery)

### 10. [Keep and recover originals](application-originals.md)

- <a name="attach-a-page-capture"></a>[Attach a page capture](application-originals.md#attach-a-page-capture)
- <a name="keep-original-files-and-rehearse-recovery"></a>[Keep original files and rehearse recovery](application-originals.md#keep-original-files-and-rehearse-recovery)
- <a name="retained-change-and-review"></a>[Retained change and review](application-originals.md#retained-change-and-review)
- <a name="defensive-and-assurance-outputs"></a>[Defensive and assurance outputs](application-originals.md#defensive-and-assurance-outputs)

### 11. [Interpret evidence](application-interpretation.md)

- <a name="understanding-evidence"></a>[Understanding evidence](application-interpretation.md#understanding-evidence)
- <a name="reviewing-an-acquisition"></a>[Reviewing an acquisition](application-interpretation.md#reviewing-an-acquisition)
- <a name="reopening-an-acquisition-decision"></a>[Reopening an acquisition decision](application-interpretation.md#reopening-an-acquisition-decision)
- <a name="source-states"></a>[Source states](application-interpretation.md#source-states)
- <a name="registration-and-availability"></a>[Registration and availability](application-interpretation.md#registration-and-availability)
- <a name="risk-and-opportunity"></a>[Risk and Opportunity](application-interpretation.md#risk-and-opportunity)

### 12. [Back up and share your work](application-storage.md)

- <a name="browser-local-storage-and-archives"></a>[Browser-local storage and archives](application-storage.md#browser-local-storage-and-archives)
- <a name="reports-imports-and-exports"></a>[Reports, imports and exports](application-storage.md#reports-imports-and-exports)
- <a name="browser-and-cli-handoffs"></a>[Browser and CLI handoffs](application-storage.md#browser-and-cli-handoffs)

## Limits of the product

WHOISleuth does not provide continuous global monitoring, a multi-user case
database, background workspace synchronisation, legal conclusions, guaranteed
source completeness, automatic takedown, domain acquisition or proof of
ownership, control, intent, safety or maliciousness.

Use the [privacy notice](../PRIVACY.md) for data-handling details and the
[threat model](threat-model.md) for security boundaries.
