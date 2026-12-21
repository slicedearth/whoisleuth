# Application guide

Choose a starting point:

| I want to… | Start here | Look for |
|---|---|---|
| Learn without running a lookup | [Illustrated walkthrough](illustrated-walkthrough.md) | The same mail server names in a Case and its original file |
| Investigate one name | [Lookup](#lookup) | Which sources answered, when, and what still needs checking |
| Review a list | [Bulk](#bulk) | Rows worth opening, including incomplete results |
| Continue an investigation | [Dashboard](#dashboard) | Work needing attention and recent Cases |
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
- [Review links and files](#review-links-and-files): read supplied material locally.
- [Collect evidence](#fast-and-deep-collection): choose what to request.
- [Cases and response preparation](#cases-and-response-preparation): turn observations into a record and plan a response.
- [Prepare a handoff](#prepare-a-handoff): check the recipient's actual view.
- [Resume and recover](#resume-and-recover): return to a context or saved checkpoint.

## Start work

Open [Dashboard](#dashboard) for saved work and first actions, [Lookup](#lookup)
for a single target, or [Bulk](#bulk) for a list. [Brands](#brands) organises
candidate review, and [Workspaces and encryption](#workspaces-and-encryption)
explains where saved work lives and how to protect it.

| If you see… | Check this first |
|---|---|
| An empty Dashboard after changing browser or device | Open the original browser profile and workspace. Signing in doesn’t copy its saved Cases. See [Resume and recover](#resume-and-recover). |
| A result with missing sources | Check the selected [collection depth](#fast-and-deep-collection) and each source’s state before repeating the request. |
| A claim you can’t reproduce from a ZIP | Check that the original is included and belongs to the selected observation. Start with the [worked example](illustrated-walkthrough.md). |

Reading density defaults to **Comfortable**. Choose **Compact** for denser rows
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

Public guides share documentation search, section navigation and print layouts.
In **Methodology**, **Analyst field cards** is a compact reference for scope,
source states, comparison and handoff; select **Print field cards only** before
**Print this guide** to print just the cards.

[Practise with fictional evidence](#practise-with-fictional-evidence) before
working with your own records.

## Review and compare

Brand candidates, the Review Inbox, Bulk's Review view and the Case list share an
**Inspect** workflow. On wide screens the queue stays beside the current item; on
narrow screens one pane shows at a time. **Back to queue** returns without clearing
filters or selections, and Escape closes inspection when you are not editing.
Inspecting an item does not select it for a batch action.

Before you create another Case, Bulk's Review view and the Brand candidate
inspector list saved Cases that already retain exactly the same hostname: as a
Lookup snapshot, evidence pin, incident link or imported claim, with the latest
observation date. Only identical hostnames match, and a match does not link or
merge the Cases or show that they share an operator.

An exact hostname sighting with a date can also be checked against one
selected, saved domain history report from its matched Case. Open **Registration
context from saved evidence**, then **Compare with saved registration
boundaries** to see which declared dates the latest dated evidence precedes.
The same check is available beside matching hostnames in external intelligence
preview. Missing report bytes or undated evidence cannot establish the order;
a saved declaration is not a verified registration or ownership event.

Open **Storage and display** above the page heading and choose a **Presentation in
this tab**:

- **Analyst Desk** is the balanced default.
- **Evidence Bench** gives the evidence inspector more room and shows pinned
  checkpoints beside the current task on wide screens.
- **Field Journal** stacks the inspector and gives timelines a more spacious
  reading layout.

The layout lasts while the console is open in this tab and changes nothing else.
**View public homepage**, next to the task, backend and workspace, opens the public site
in a new tab.

Brand candidate **Explainable pattern groups** shows the candidates behind each
matching rule, with their review status, declarations and exceptions. Groups follow
the current filters and may overlap; **Inspect** opens a candidate and returns you
to the same group page. Every candidate also stays in the main queue.

Case inspection is a read-only preview; **Open Case workspace** opens the editor.
In the Case list, **Organise Case tags** lets you select Cases across pages, preview
exactly which tags will be added or removed, then apply the change once. If any
selected Case conflicts or the change would remove stored evidence, nothing is
changed. If a save's outcome is unclear, reload and check the saved tags before
trying again.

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

See [Cases and response preparation](#cases-and-response-preparation) for the
response workflow and [Reports, imports and exports](#reports-imports-and-exports)
for portable files.

## Resume and recover

**Pin checkpoint** in a Case evidence timeline keeps up to four references in the
current tab. Open **Tab references**, then **Pinned checkpoints**, to reopen them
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
[Browser-local storage and archives](#browser-local-storage-and-archives) for
backup, restore and original-file recovery.

## Dashboard

Dashboard is the authenticated starting point. A new workspace offers a few
first actions: explore the demo, investigate a target, start a guide or import an
existing workspace. Once you have saved work, it shows what needs attention,
what is overdue or changed since review, and your Case and watchlist counts.
Open an item to review it. For Cases with notes, **Saved notes** opens their
History directly. The first few items appear beside **Investigate a
target** on wide screens and above it on smaller screens. Counts sit below the
items. Expand **Categories with no items** to see the remaining counts.
**Open review inbox** shows the rest. Search and file review stay at the top.
The form stays where it is while you are typing in it. Viewing Dashboard does
not mark anything reviewed.

**Search saved work** finds Cases, Lookups and other retained records in this
browser. Use the page controls above the results to jump ahead without scrolling
past the current page. The coverage note lists any collection that
could not be searched. Open **Retained history** on a result to see each saved
observation and its sources; its first and last dates describe when evidence was
saved, not when an indicator appeared or disappeared. When saved work changes,
an open search keeps its query and shows the previous results until the index
refreshes. Locking or switching workspaces clears that search.

On the Dashboard, choose **Review a saved file** to identify a JSON file, ZIP
archive or encrypted evidence package. Identification is not verification, and
opening the picker does not import anything.
**Verify response packet** checks the selected file's integrity. **Read verified
packet** shows the request, selected evidence and limitations. You can also
check for exact matches against saved delivery receipts in this workspace; a
match does not confirm delivery. **Open recorded delivery** goes to the exact
event in the Case action timeline. If several match, choose one first.
**Review evidence package** opens the selected
ZIP or `.wlep` in the package reviewer without choosing it again. Encrypted
contents still need their passphrase. Inside a verified package, **Review
response packet** validates that entry and checks its declared supporting files
against the other verified files by digest and length. Missing files and
references that cannot be checked are shown separately. This does not import a
Case or require a receipt. For BagIt, use the dedicated review format selector.
In a new workspace, **Import existing work** remains a separate way to open
the workspace backup tools.
**Preview Case export** shows what would be added,
changed or omitted in this workspace, just like **Import Cases JSON** on the
Cases page. No Cases are written until you choose **Merge reviewed Cases**.
If the workspace changed in the meantime, review the file again before merging.
**Search this Case export without importing** instead searches one supported
ordinary Case file in isolation. The selected file provides the only records;
saved workspace Cases are not consulted or linked, even if identifiers match.
A private CLI Lookup stays private; use the export command shown to make a browser replay.

**Browse retained infrastructure** lists saved domains, hostnames, addresses,
certificates, nameserver sets and HTTP origins. Filter by text, source or date,
then inspect an identity to see its dated sources and direct relationships.
**Topology and list** arranges up to 50 of those relationships as a diagram,
with arrows showing direction; **List only** shows the same links without the
diagram. Source links open the saved Case, campaign or Brand record rather than
starting a Lookup. These views show saved evidence only; a shared address or
certificate does not by itself show current hosting or common ownership.
**Filter history** narrows to inclusive UTC dates, collection, record role or
exact source label before paging. A Case update is a record date, not a sighting.
The selected identity's filters are restored when returning from its saved source.

Campaign and template editors protect your draft if another tab saves the same
record first: the save is refused and your draft stays open so you can refresh
and reapply it. A draft whose record was deleted can be saved as a new record.

### Workspaces and encryption

**Browser workspaces** separates saved work without moving the default workspace.
Choose **Encrypt saved workspace records** when creating a named workspace to
require a passphrase in each tab. **Lock workspace**, reloading or leaving the
console clears its unlocked state. **Auto-lock** is off by default; choose an
idle interval for this tab and workspace if needed. Locking keeps saved encrypted
drafts but loses other unsaved page state. Cancelling a leave-page prompt keeps
the tab unlocked; suspended browser execution can delay automatic locking.
Names and storage counts remain visible; there is no passphrase reset.

Use **Create an encrypted replacement** to protect existing saved work or change
its passphrase. This makes a new workspace, including saved recovery drafts and
original files, then checks it independently. Missing files or changed source
records prevent a fully verified result. **Copy missing originals** retries only
missing file bytes, not the saved records. Finish verification, then open the new
workspace with its new passphrase. The old workspace remains unchanged and its
passphrase still works.

Keep a separate, tested encrypted backup before deleting the original. A copy in
the same browser shares its quota and deletion risks. Backup and workspace
passphrases are independent, so a tested backup remains a recovery path if a
workspace passphrase is lost.

### Guided investigations

The console context bar shows the current task, workspace and backend. Expand its
storage disclosure for browser or filesystem details; filesystem storage is
plaintext, and encrypted backups are separate exports. Workspace lock controls
and unavailable-state messages always stay visible.

Starting a guide opens its current step. When you open a tool directly, an active
guide appears as a compact disclosure above it, where you can choose a step,
review what it would send or record an outcome. Choosing a step neither approves
collection nor marks the step complete. Outcome notes you have not confirmed stay
with their step until you reload; confirmed progress lasts for the current tab.

#### Practise with fictional evidence

Choose **Explore the demo** on the public homepage, or choose a fictional
domain in the preview and follow **Explore this example**. **Start this example**
replaces walkthrough progress in this tab. Opening the link alone does not.
The demo uses fictional evidence, contacts no live targets, needs no sign-in
and keeps walkthrough progress in the current tab; see **About this demo**.
Start with a suspicious-domain, brand-lookalike or
reported-change task, after which the tool navigation appears. **Reset demo**
returns to the task choices. Demo HTTP examples keep only the origin, so their
URL rows read **Not retained**. In the Case step, **Back to Lookup** revisits
the current evidence without resetting the Case, and **Explore the retained
investigation timeline** groups observations by evidence family.

**Jump to Case practice** takes you to **Practise with Case forms**, also linked
from Resources. **Start with a task** offers three quick entries: **Review a
reported link**, **Decide what the evidence supports** and **Check what changed
after a report**. Each opens an existing scenario at the matching step. The
**Practice scenario** list still holds every scenario, including incident,
conflicting-source and provider-response examples. Pin an observation, record a conclusion linked to evidence, and review
an incomplete later capture using the same forms and validation as the console.
The practice Case and drafts exist only on that page, and nothing is collected,
submitted or exported. Changing scenario asks before discarding your work.
Feedback checks the relationships and states you recorded, not the quality of
your written reasoning.

**Larger practice reading** and **Show practice companion** change the layout.
**Present selected fictional evidence** lets you put supplied observations in an
order to read through with their sources, times and limitations, without changing
their chronology. The timeline also offers a **Field journal reading layout**.

Scenario exercises include:

- **Find the weak inference** in **Record a conclusion**: pick the statement that
  goes beyond the supplied evidence, then **Explain this choice** to see why.
- **Source reuse**: record a conclusion citing a provider's reused report, then
  follow it under **Trace sources for** without counting repeated material as
  independent support.
- **Credential page**: rehearse separate recipient reviews, simulated deliveries
  and closing only the page, using **Exact incident-object coverage**; the
  advertisement stays open.
- **Compare fictional response drafts**: compare two draft packets that differ in
  recipient, page or advertisement scope and selected evidence. Neither draft is
  authorised, downloaded or delivered.
- **Compromised page, shared form and related hosts**: practise keeping each
  affected object and observation separate.
- **Changing landing page**: compare declared capture conditions, including an
  incomplete later attempt, with **Compare capture conditions**.
- **Requested evidence**: prepare a drafting amendment and follow an edited image
  back through its declared parents with **Review fictional image history**.

Other examples separate reported account actions from observed effects, an
organisation's existence from a claimed campaign endorsement, and a provider
result that simply reuses a submitted report.

## Lookup

### Choose what to collect

![Lookup form showing the target and current mode beside Run lookup, then the Fast and Deep choices above Collection preflight.](assets/lookup-scope.png)

1. Enter a domain, IP address or autonomous system number (ASN). A list opens
   in Bulk. For a normal domain lookup, a pasted web address supplies the
   hostname. Addresses with credentials, unsupported schemes and ambiguous
   inputs are rejected.
2. Choose **Fast** for registration first. A domain may need a DNS fallback.
   Choose **Deep** for detailed evidence. Check the mode beside **Run lookup**
   and open **Collection preflight** to review the requests before you start.
   The reserved name in the illustration is for practice only.

### Read the result

Once a result is shown, the preflight, optional sources and intake tools fold
under **Lookup options**; the query, analyst question and depth stay visible.

In a long result, the navigation bar shows the subject and the current
section. Use the subject link to return to the overview. When comparing
two answers, read both values: highlighted parts show where the text
differs. An unavailable answer is not an empty value.

| If you see… | Check this first |
|---|---|
| No website details | Check the selected depth. Fast doesn't visit the site. |
| Sources that disagree | Open **Source quality → Compare source outcomes**. Compare their times and which question each source answered. |
| An incomplete result | Read that source's **Limitations and scope** before deciding whether a new request is necessary. |

**Collection preflight** lists the sources that will run for the target and this
deployment, with optional providers shown separately. Each source's **Data and
recipients** disclosure shows exactly what is sent: the registrable domain, the
DNS names and record types, and any URL path you chose to collect. Opening the
preflight does not select optional sources. Deep Lookup shows each source as it
finishes; a finished source can still be partial, failed or unsupported. Only
the final validated result can be saved, and cancelling discards an incomplete
response.

In the detailed assessment, **Next reviews for your question** suggests a few
relevant next steps for the question you choose, with the full list of evidence
gaps below. **Before you continue** explains prerequisites and what a step would
send. Opening a review path does not start a request.

Under **Source quality**, **Compare source outcomes** lists each source's state,
time and provenance; expand **Limitations and scope** on a record for its
detailed notes. New Lookups also keep an **Original collection choices** receipt
of the optional sources you selected, and **Collector execution** shows what each
source family attempted. Changing a checkbox after submitting does not change the
receipt, and later source refreshes are kept as separate observations.

**What each source describes** shows the hostname you submitted beside the
domains each registry, registrar and WHOIS publication returned, along with the
DNS records, HTTP request and final URLs, and the TLS hostname and certificate
names. Each source keeps its own time. WHOIS referrals that were not followed are
shown as **Not queried**. A certificate wildcard or inherited CAA policy does not
mean every matching host was observed.

In **Registration → Registration authority and observed object**, the
registration domain, observation hostname, final web hostname and sponsoring
registrar are distinct. Registry-reported IDN variants show both names when
available; they do not establish common control or separate registration.
A third row, **Platform or tenant hint**, is a source-qualified clue for manual
reporting. It names a tenant namespace on a privately operated suffix from the
Public Suffix List (for example `tenant.herokuapp.com`), the shared suffix
itself, a custom domain that only aliases such a suffix, or no clue at all, and
notes when a reviewed platform reporting route exists. Registration identity
still follows the ICANN section. The hint does not show tenancy, control, who
is responsible or who should receive a report, and nothing is sent.

Choose a permitted copy of the IANA TLD registry JSON, ICANN gTLD agreement
JSON, ICANN bulk-transfer page HTML or a previously obtained Domain Metrica
single-TLD response. **Compare a second edition** reads another copy of the
same format and scope off the page thread. The two dates and digests stay
separate; files without edition dates can be labelled with your source date.
Missing, ambiguous or incomplete rows are not comparable. Aggregate rows are
paired by report date, never across different periods. You can also inspect
exact delegation rows in a dated, tab-separated TLD zone extract up to 1 MiB,
not a compressed archive. A
bulk-transfer notice matches two registrar IDs and gives the accreditation
termination date, not this domain's transfer date. Domain Metrica counts describe
the TLD and date, not this domain. An omitted record is not an availability result.
The displayed digest identifies the selected bytes, not their publisher. These
files are not retained and never change Lookup evidence or risk.

### Review links and files

To check a link or pasted text without signing in, use the public
[Link Inspector](https://www.whoisleuth.com/link-inspector). After **Review
links**, a summary puts the name shown to you, the site named by the link and
any addresses written inside it side by side. An address inside a link was read
from its text, not followed, and comparing names isn't a safety or ownership
check. Pasted text gets a short count of the links reviewed, with each link
and the link it was found in listed below. **Show a worked example** opens a
separate fictional review beside the button without changing your input or
result. The inspector does not open those addresses or
use saved work. Oversized input is refused, not shortened and reviewed. Editing
clears the old result and keeps your edited text.

In Lookup, **Review supplied material** brings together message and file intake,
SVG review and Lookup replay. **Review a message, link or selected file** accepts
pasted text, MIME email, calendar invitations, still PNGs and supported identity
event JSON. It separates the displayed hostname, supplied link and any encoded
destination. It does not visit them.
Calendar attachment bodies remain uninspected. Choosing a destination fills Lookup without
starting a request. Exact URLs stay in a private disclosure and are left out of
the review download. **Check earlier sightings in saved Cases** compares one
extracted hostname or the exact selected file with this workspace's saved Cases.
The result identifies retained matches, not corroboration or related incidents.
Email authentication results are grouped by message part;
**Review reported authentication sources** shows the reporting service and any
malformed or duplicated values, and the receiver-trust checkboxes record your
judgement of those exact headers.

**Review an SVG without rendering it** accepts an uncompressed UTF-8 SVG up to
1 MiB without a document type declaration. It reads literal HTTP(S) link
declarations and limited text. It never renders the artwork, follows references,
interprets active or embedded content, or retains private URL parts. Choose a
hostname to fill Lookup without running it; the SVG review is not saved or exported.

Deep Lookup's static behaviour review can pair a clipboard API marker with
page wording about pasting into a shell. A copy button alone is ordinary
behaviour; neither signal establishes that code ran or that the page is harmful.

PDF and DOCX files are scanned for links and embedded QR images, with each link
traced to its source part or page; no scripts, macros or external resources run.
For a PDF, compare the code's destination with the link over the same part of
the page. The page and placement matter: the same code can appear under
different links. An overlapping rectangle is a review lead, not a click test.

#### Trace a page request in a HAR file

HAR files show request order, origins, statuses and timings without replaying
anything, and the report leaves out headers, cookies, bodies and private URL
parts. **Request order** switches between archive order and reported start time,
and **Reported timings** breaks each request into phases. **Hosts contacted**
groups the requests by registrable domain and separates the page's domain from
other domains. The page is the first recorded document request; when request
types were not recorded, it is inferred from the first HTML response and labelled
as an inference. Without a document request you can choose which recorded
origin was the page; the summary labels it as your choice, and it is not added to
the report or its download. IP addresses have no registrable domain and are not
compared.
The summary counts POST, PUT, PATCH and DELETE requests to other domains; the
method alone does not show what those requests sent or changed. **Show** on a
host group lists only that group's request records, in the current order and
before paging; **Show all hosts** clears only that host filter, and a new archive
starts unfiltered. The archive-wide counts do not change. **Show records** narrows the
same list to recorded failures (a reported failure or an HTTP status of 400 or
above; a missing status alone counts as neither a failure nor a success) or to
write-method requests (POST, PUT, PATCH or DELETE), using the same rules as the
host counts. It combines with the host filter and order, stays in effect when
**Show all hosts** is used, and an empty view is kept separate from entries the
archive could not provide.
**Declared redirect destinations** lists, for redirect responses (301, 302, 303,
307 and 308), the request number, status and the origin of the destination the
archive reports. A HAR records that destination; it does not show that it was
followed. When exactly one eligible request in the same file started later
with the exact declared URL (both times known, without a conflicting page
reference), its number is named as a candidate only, not a chain; otherwise a
later match is not established. Paths and queries are not shown,
nothing is opened, and the list is not saved, downloaded or part of the CLI
output. **Show request** and **Show candidate** open a retained request record
by its request number in the current order and page; no control is offered for
an ambiguous or unestablished match. If the host filter or **Show records** would
hide the record, it is paused and the view says so. **Return to previous view**,
the next control after the shown record, restores them with the page and focus.

Plain-text review can also pick out phone numbers for you to select, keeping the
original spelling, source time and whether the text was transcribed or read by
OCR. For an advert or search result, you can compare the displayed destination
with separately supplied destination evidence. See
[selected-input review](offline-intake-context.md) for supported formats and
disclosure controls.

#### Compare a reported sign-in

**Identity events** accepts an Entra sign-in export (`value` array) or an Okta
System Log array and replaces actor identifiers with labels local to that file.
**Compare an application and time window** lists exact matches, differing fields
and missing context. A reported result is not a compromise verdict on its own.

From a reviewed authorisation link with one supported client ID, open
**Compare with Entra sign-in events** and choose a sign-in export. The link
supplies the application ID; enter the intended resource tenant ID and
the time window independently. Matches, records outside that scope and
incomplete records stay separate. Other pages are not requested. Close the
panel to discard the comparison and return to the link. Neither the second
file nor the comparison becomes part of a download or saved Case.

To check a reported sign-in link against the application you expect, open
**Compare with the expected sign-in application** on that link. Enter the market
and the HTTPS sign-in origin from a source you reviewed independently, plus the
tenant and application ID if that source states them, and the date you reviewed
it. Nothing is filled in from the link. The exact origin is compared, and tenant
and application are compared where both sides state them. A tenant is read from
the link only when its path names one; routing names such as `common` do not
count. Any link the review admitted, up to 8,192 characters as pasted, keeps its
origin and tenant for this comparison, even when encoding special characters makes
its exact URL longer. The result is:

- **Matches the reviewed reference** only when both sides state the same
  application ID, with the same tenant or no tenant on either side.
- **Same sign-in origin, different application** when the application IDs
  differ.
- **Same sign-in origin, different tenant** when only the tenant differs.
- **Same sign-in origin; application not established** when the origin matches
  but either side leaves the application ID out.
- **Different sign-in origin**, or **Not established** when the link states no
  usable HTTPS origin or the application matches but only one side states a
  tenant.

You can also enter an **Expected return origin**, such as `https://app.example`,
from the same independent source. It is compared with the origin the review
already read from the link's `redirect_uri`; the return address is never opened,
and its path and query are not compared, so this is not redirect-URI validation.
A **Return origin** row then shows a match, a difference or not established. A
missing or repeated `redirect_uri` never matches. When the application otherwise
matches, the headline becomes **Same sign-in application, different return
origin** or **Same sign-in application; return origin not established** unless
the return origin matches. Without an expected return origin, nothing changes.

To compare supplier instructions, choose email, then **Compare forwarded email
files**. Select the originals together. Expand **Where did the supplier’s
instructions change?** and follow the reply headers back to a specific file.
A quoted paragraph is not that original. Check a changed payment route with
the supplier using contact details you already trust.

For a registered callback, enter the exact approved return URI as a separate
reference. Two URIs can share an origin but differ in path, query or fragment.
Check those differences against the application registration. To review access
after a password reset, use the post-reset inventory with aliases and dated
events. Check application grants and sessions separately. A password change
does not establish which of those routes still works.

#### Check expected permissions and replay observations

**Expected scopes** takes the scope tokens your source lists, separated by
spaces. They are compared with the link's declared scopes as exact,
case-sensitive tokens, and the result lists **Additional requested scopes** and
**Expected scopes not stated** beside the headline, which they never change.
Provider shorthand is not expanded, and a requested scope does not show what was
granted. A missing, repeated, clipped or partly unreadable scope declaration is
shown as not comparable, never as an empty request; when no readable token was
retained, the review says so without claiming that the request stated no scope. Another parameter the
review could not read, such as an unsupported `prompt` value, does not stop a
complete scope declaration from being compared.

Reference and reported values are shown side by side. The comparison
does not start a sign-in or contact a provider, and it is not an authentication
or safety verdict. Neither side is saved or downloaded.

The same review is available in a Case's **Evidence** section, where you can save
the minimised report and source hash and, separately, the private original. In
**Response**, **Account and device recovery** suggests follow-ups based on
reported actions such as entering a password, granting consent or running a
command. Selected suggestions become open follow-ups that you complete and record
yourself.

After opening a saved Lookup replay, **Compare a Zeek DNS excerpt** shows
supplied sensor rows for the same observed hostname. Choose an uncompressed
UTF-8 DNS JSON Lines excerpt (up to 384 KiB and 500 rows), optionally with
inclusive ISO timestamps. The preview shows the first 40 matching rows in file
order, keeping reported response codes, empty answer lists and unrecorded
fields distinct. Answer values, endpoints and identifiers are omitted. The
saved Lookup and sensor clocks remain separate; the preview is not an import
or a current DNS or availability verdict.

To replay a cohort of hostnames over an explicit time window, use the private
DNS exposure replay inside a Case's containment rehearsal instead; see
[containment rehearsal](offline-intake-context.md#private-dns-exposure-replay).

### Fast and Deep collection

- **Fast** is registration-led triage: RDAP, with authoritative DNS where
  needed. It skips WHOIS, website and TLS collection.
- **Deep, compact** is used for selected Bulk work. It adds the registration,
  DNS, website and TLS fields needed to compare domains side by side.
- **Deep, full** collects registrar, WHOIS, DNS, HTTP, TLS, page, technology,
  posture and network context for one target.

Open **Optional sources** to add security.txt or external intelligence; choosing
Deep does not select them. The CLI's DNSSEC and mail-transport checks are
separate commands and never run from the browser.

In **DNS evidence**, **Compare selected resolvers** asks two public HTTPS
resolvers for the hostname's A and AAAA records, using at most four requests. It
appears only where the deployment operator has enabled it; otherwise the panel
says so and sends nothing. Hostnames answered through a CNAME chain stay
comparable, with each resolver's alias path shown. Failed or unfollowed answers
are marked incomplete rather than counted as agreement.

In **Service dependency review**, a page-title match after a redirect applies
only to the final hostname, not to a different DNS alias at the same provider.
A match is a cue for manual review, not a finding that the service is unassigned.
The catalogue's titles are generic error wording, so a match never identifies
the provider. Each matched row shows its catalogue source date and the
provider's own custom-domain guidance. The catalogue is current for 180 days
from its source date; after that, rows keep the observed target, mark the
family label overdue and withhold the title cue, and a fresh Lookup does not
renew it. When
retiring a service, change the DNS record before deleting the provider
resource.
When a Deep Lookup retained HTTPS service records or a TLS sample,
**Advertised HTTPS settings beside the TLS sample** shows what DNS advertised
for the record's name (priority, target, ALPN, port, address hints and whether
an ECH configuration was published) next to what the one TCP connection to port
443 negotiated, each with its own name and observation time. The sample does
not read or use HTTPS records. An advertised protocol is related to the sample
only when its record name, effective target and port are the sample's own;
otherwise it is shown as advertised for another endpoint and not tested. The
sample offers only h2 and http/1.1, so an advertised h3 option is shown as not
tested, never as a mismatch, and other targets, ports, address hints and ECH
are listed as not tested. An alias record with no target is shown as DNS's own
statement that the service is unavailable, not as a reachability finding. An
empty answer is described as what the resolver returned at that time, and an
incomplete or discarding answer does not show that no record exists. Nothing
new is collected, scored or kept.

### Reading the result

In a later domain Lookup, open **Web and DNS evidence → DNS evidence → Verify a
planned DNS change** and select the rehearsal JSON you saved from **Plan a
domain control change**. The review compares Before, Planned and Observed for
NS and DS. Each observation must cover the same domain and postdate the plan;
exporting the same evidence again does not refresh it. Registry RDAP, recursive
NS and each sampled authoritative NS answer stay separate. Direct parent
queries and recursive DS are not collected by ordinary Lookup and stay **Not
verified**. The rehearsal shows the limit before you collect again: one Deep
Lookup samples at most four nameservers and two addresses per server. A larger
plan cannot pass with one Lookup. Verification distinguishes a missing direct
sample, an unreachable sampled address and a complete answer that differs from
the plan. **What still needs checking** lists the required gaps and mismatches
before the full comparison, after a summary of the subject, plan time and each
source's observation time. **Show row** selects and focuses the matching row;
its **Supporting evidence** disclosure shows the source, time and detail, and
**Back to what still needs checking** returns focus to the list. Select **Also
compare the intended MX set** to compare the rehearsal's intended MX records
with the later resolver answer for the exact rehearsal hostname. Intended and
observed records stay side by side with their priorities; a missing, partial,
stale, conflicting or other-hostname answer stays **Not verified**. The MX
result is separate from the NS and DS result, and a matching MX set does not
prove mail delivery. It does not run another query. To pass, every
intended nameserver needs a sample and every retained
sample for those servers must match. A match describes the selected
observations, not global propagation or a validated DNSSEC chain. The
comparison stays in this tab until you clear
or close the review; nothing is added to the Lookup or Case.

To see what changed since an earlier recheck, choose an earlier private saved
domain Lookup from the CLI (for example from `whoisleuth lookup example.test
--deep --json --output lookup.json`; any supported saved Lookup version, up to
8 MiB) or a portable Lookup evidence file (up to 5 MB) under
**Changes since an earlier recheck**. The browser reads a saved Lookup with the
same rules as the CLI, and a file that is malformed, from a newer version or
for a different target is rejected rather than read another way. Only domain
Lookups are accepted here. Both rechecks are
reviewed separately against the same rehearsal, and each keeps its own strict
result. Rows are paired only by the same source, record and sampled address, so
different resolver or authoritative samples are never treated as the same row.
Select **Also compare the intended MX set** before choosing the earlier file to
compare both complete MX answers, including priorities, separately from the
delegation gate. Changing this option clears the earlier selection.
Direction comes from each paired row's own observation time, not from when a
file was saved. **Changed blockers** lists required rows that block now with a
new or different reason, and **Resolved blockers** lists required rows that now
match; both need the earlier row to be strictly older. **Blocker evidence
changed** lists rows that still differ from the plan but whose complete answer
changed, with both answers; this is not progress, and the same records in
another order are not a change. A source the earlier file
did not sample appears under **Newly sampled in this Lookup**, not as resolved.
When the times are equal, missing or reversed, the difference is shown under
**Differences without an established order** as context, never as progress.
Each item shows the exact source, sampled address where there is one, and both
observation times. A saved Deep Lookup keeps its direct nameserver samples, and
a sample is compared only with the sample at the same nameserver and address.
When either observation has no usable direct sample, because a portable
evidence file keeps none or repeated rows for one nameserver are withheld,
direct samples are not compared and the review says so. When one file holds the same nameserver and address more than
once, that sample has no single identity and is not compared. This Lookup
decides every current result: an earlier match never offsets a later blocker.
**Show row** focuses the current row, and **Back to changes since the earlier
recheck** returns to the item. **Cancel reading** stops a read in progress, and
choosing another file replaces the previous one. The earlier file is read in a
local worker that returns only its NS and DS values and times; it is not
uploaded, kept or rewritten, and nothing is collected.

#### Read the result header and key facts

The result header shows the completed target, collection depth and observation
time, even after you edit the form. **Open saved Case** opens the matching Case,
and its **Return to Lookup** link brings back this result without collecting again
(within the current browser session).

The **Checks and disagreements** panel shows the coverage counts by default. Select a count
to inspect its evidence, or open **Observations and next reviews** for the
observations, open questions and suggested checks.

If you submit a subdomain, the registration status belongs to the domain
named beside it. Check the observation target and final website host before
using a page as evidence about the submitted name.

| What you see | What to do |
| --- | --- |
| Not collected | Check the lookup depth and source settings. No result is available from this check. |
| Conflicting results | Compare the sources and their observation times before drawing a conclusion. |
| Review the website destination | Follow the recorded redirect steps. A different destination by itself is not a disagreement between sources. |

**Key facts** shows the registrar, registration dates, statuses
and nameservers, then the IP addresses, final website origin, HTTP status and TLS
certificate. Each value names its source and state. The registry runs the
domain ending, and the registrar handles individual registrations. Registry
RDAP is the registry's registration-data service; registrar RDAP is a separate
publication if the registrar provides one. Key facts uses registry RDAP before
WHOIS and labels values that were not collected or not reported. The CLI shows
the same list under **Key facts** in terminal Lookup and `view` output.

**Check first** in Checks and disagreements shows one unresolved item: the
highest-priority disagreement between sources, or else the first question still
needing evidence. It links straight to that source or comparison and says
whether the source was not collected (with the source's reason), not recorded,
did not complete or conflicts. Nothing is shown when no question is open. **Questions needing evidence** lists every open
question with its incomplete sources and local reviews; following a link does
not collect anything new. Use **Back
to question** in the section navigation to return to the link you followed.

A pasted HTTP(S) URL collects its hostname only, not its port, path, query or
fragment, and URLs containing credentials are rejected. Keeping the exact URL in
a Case is a separate choice. To collect a specific page, select Deep and
**Collect the selected URL instead of the homepage**; this sends the path and
query (not the fragment) to the website. Editing the input or depth clears the
choice. Compact Case and website snapshots record that a selected page was used
but leave out its path and query, so they cannot show a change on that exact page.

#### Follow a website destination

In **HTTP evidence**, **Requested URL** and **Final URL** are shown separately; a
failed attempt may have a requested URL and no final URL. Both omit query strings.

Registration uses the registrable domain, while Deep DNS, TLS and web checks use
the hostname you entered; the header names both. Supporting DNS, website, TLS,
certificate, network and provider evidence never replaces the registry's answer
on registration.

Each source shows its state, observation time and limitations. Tables and text
contain the full detail; charts summarise them. Web & DNS includes the IP RDAP
record for the observed address. IPv4 (A) and IPv6 (AAAA) results distinguish an
empty answer, no records of that type, a missing name and a failed query, so a
missing IPv4 answer never hides a working IPv6 answer.

The evidence graph keeps every supported relationship from the Lookup; lenses,
grouping and the searchable list change only the view. Bulk public-infrastructure
groups leave out non-public DNS answers.

**Registration history** in Relationships and history shows the creation date used
for comparison, from a successful and complete registration source, and lists any
other source date with the reason it was not used. **Read certificate history**
sends the domain to the certificate-search service once, when you select it, and
shows the earliest and latest logged certificate; contradictory first and last
dates are shown but not compared. When the certificate source publishes no log
time for some certificates, their validity starts are shown separately as
context; they never replace the logged dates or show an earlier registration. The section compares the eligible certificate
and archive observations with the creation date in one place.
`whoisleuth prior-registration` makes the same comparison offline from saved
results.

Where the deployment enables it, **Web archive history** in the same section
shows when the Internet Archive first and last recorded the homepage, with links
to browse the archive at each capture time. It sends the domain to the archive
only when you select **Read archive history**. If the earliest capture is more
than 48 hours before the creation date, the panel says the name was observed
before the current registration; that suggests an earlier registration, not who
owned it.

#### Compare saved evidence and check source limits

A full Deep domain result can include:

- registry RDAP and a separate registrar RDAP follow-up;
- WHOIS referral evidence;
- recursive and authoritative DNS evidence;
- HTTP redirects, response metadata and page details;
- TLS connection and certificate evidence;
- technology, page-role and passive-posture indicators;
- IP RDAP context for one observed public address; and
- security.txt or provider results you selected.

Passive posture uses **Needs review** for a missing control or potential exposure
and **Could not assess** when the evidence was unavailable.

**Compare with a saved Lookup** compares this page with a Lookup evidence file
you exported earlier (**Export evidence JSON**), such as a known page or an
earlier capture; it is read through the same validated replay as a Lookup
replay. A raw Lookup response is also accepted and labelled as such. It reports visible
text, structure, form structure, favicon, resource hosts and tracking
identifiers separately. External form destinations are compared only when
both page captures are complete; no form is submitted. The result distinguishes
the requested host from the origin that supplied the inspected page. The selected
file stays in the browser and is not saved. There is no overall score: shared
templates often match, and a missing or matching logo is not evidence of safety.
In a Case timeline, a changed response origin is an HTTP change; it does not
establish that the original site's page or form changed.

Raw registration payloads, contacts and provider records are not copied into
compact browser stores. The raw view and full saved Lookup are more sensitive
than the normalised reports, so handle them with care.

### Retaining a Lookup

Use the pin control beneath a source to select its normalised facts. Each pin
keeps the source's observation time and limitations; undated values cannot be
saved as dated checkpoints. If a save fails, your selection stays for another try;
a new Lookup clears it.

Only a complete page inspection can establish that a page cue was not observed.
A partial page can retain a positive observation, but cannot confirm absence or
change. Replayed registry nameservers stay with the registrable domain, separate
from exact-host DNS. Replay compares complete sets from the same registration
source. Incomplete publications and unscoped DNS fallbacks remain visible but
do not become Case registration evidence.

A Case snapshot from replay uses an observation time retained in the file, not
the time the file was exported. Only facts from that observation time are
included. Review other facts in replay, or pin them separately when they have
their own observation times. If the file has no usable observation time, you
can still create a Case without adding a dated snapshot.
Lookup and Bulk keep the recorded capture time, or the latest usable time from
the core sources in a result, when adding a snapshot to a Case. This is the
snapshot time, not a separate timestamp for every fact. An undated Bulk row
cannot refresh the timeline; the batch summary distinguishes an unchanged Case
from a rejected write. Reported nameservers stay in Bulk and are not treated as
a confirmed registry publication.

When opening or comparing saved Lookup evidence, SHA-256 identifies the exact
file bytes, even when two files decode to the same JSON. An optional trusted
checksum checks that identity, not the evidence's authorship or accuracy.
After opening the first file, **Compare another capture** appears before its
full details. Identical retained values are not necessarily comparable: for
example, two A or AAAA sets with unknown collection outcomes cannot show that
the address set stayed the same.

In **Source quality**, open the source-record review to refresh a source and
compare it with the original Lookup or its previous refresh. **Original and
refreshed observations** shows the original fact times beside the latest refresh
for each source; a failed latest refresh is shown as failed rather than replaced
by an earlier success. The review lasts until you leave or reload Lookup, so save
selected facts to a Case or download a review first. Refreshing registration
sources does not repeat a selected-page request.

Creating or refreshing a Case is always deliberate. A Case keeps the exact
hostname you submitted and, for new Deep observations, the DNS, TLS and web
hostname on each evidence snapshot, alongside the Case's own registrable domain.
Older migrated Cases may have no recorded hostname. Case reports and response
packets do not include the snapshot hostname; full Case, workspace and trusted
Case-pack exports can, so review them before sharing. Selected evidence pins keep
their own observation hostname, which is included when you add those pins to a
response packet.

## Discover

Discover offers three ways to find candidates:

- generate lookalikes from a domain, Brand Profile or your own dictionary;
- search Certificate Transparency logs and compare the returned names; and
- search one registry's RDAP service by nameserver.

No Brand Profile is needed to generate names from a brand label or registrable
domain (the part you register, such as `example.test` rather than
`shop.example.test`). Generation supports multi-part suffixes such as `co.uk`.
Use the domain ending in the **TLDs** field, such as `example` in the fictional
exercises. Generation does not quietly shorten a subdomain or URL to a
different seed. Each candidate records how it was generated. A custom dictionary
stays in the current tab, and only the candidates you select continue to Bulk.
Without a Brand Profile, **Visual match to seed** names the input a candidate
resembles. It is a generation cue, not evidence of a connection between sites.

On a phone, expand **Filters and sort** to narrow the candidates by mutation
family or change their order. Select a name to show the available actions.
Use **Save to shortlist** to keep selected names without collecting a Lookup
or creating a Brand Profile. It appears above the separate Brand review action.
Existing shortlist evidence stays unchanged; new
entries have unknown availability and no score. Open the shortlist in Bulk
and choose **Load for scan** to review the queue before starting collection.

To measure review yield, select generated lookalikes and open **Calibrate
lookalike review yield**. Start a sample, label only candidates you have reviewed
and download the dataset if you want to run `whoisleuth lookalike-calibrate`.
It contains sample IDs, dispositions and mutation families, not domains or
notes. One candidate can count in multiple families. The counts describe the
chosen sample, not detection accuracy across unreviewed domains, and do not
change generation or ranking. A new generation starts a fresh sample.

**Popularity list** marks candidates that appear in a ranked domain list you have
downloaded, such as a Tranco CSV, with the rank the list gives them. The list
stays in the tab and is never uploaded. Candidates that continue to Bulk carry
their rank and the list's SHA-256, which the CLI reports for the same file, so a
rank can be cited against the exact list. Bulk can save the rank and digest
under **Analyst context** in a Case. If that Case is full, Bulk still refreshes
the evidence and tells you the rank was not saved. Import preserves existing
list slots and reports incoming ranks that do not fit. Public packs leave
retained ranks out. A rank does not make a candidate safe or connect it to the brand.

**Excluded by exact profile match** lists candidates hidden by the active
profile's official, partner or allowlist entries, with the matching declaration
for each. Exclusions match exact names only, and an excluded domain is not marked
as safe.

A certificate log entry shows that a certificate was issued for a name, not that
it is in use today or who controls it. Where the certificate source publishes no
log time for some certificates, Discover and Bulk show their validity starts
separately as context. Observed dates, including Bulk CSV, remain log times. Shared certificates and similar names are
leads to review. Nameserver search covers only the selected registry, so it is a
partial list rather than a complete reverse lookup.

## Bulk

Bulk compares many domains at once: up to 500 in Fast mode and up to 50 in
compact Deep mode. Each domain is a separate request, so progress and pacing stay
visible.

When a scan finishes, its inputs shrink to a short summary with the outcome
counts so the results come first. **Edit inputs** reopens the domain list, and
the scan button runs the same list again. Loading a new list from a group or
file opens the inputs. Opening a saved session shows its retained results
without collecting again.

In **List**, choose **Open Lookup** beside a domain to fill a separate Lookup
form without collecting.
**Risk factors** explains the retained assessment and whether a Brand Profile
was used. **Show details** reveals secondary fields on compact screens.
The **Website** field distinguishes not collected, incomplete, unavailable and
unknown evidence; it does not infer that a site is absent.
**Back to Bulk results** restores the in-memory
batch, the originating List row and its open details without rescanning.
Reopen **Shortlist** near the result controls. A reload discards this temporary
return context; use a saved session to keep results for later.

Filters separate registered, unregistered, inconclusive, failed and
source-limited results. Candidates from a Certificate Transparency search show
their earliest and latest certificate observations, and are marked **Certificate
logged before current registration** when the earliest predates the registry
creation date by more than 48 hours.

Relationship summaries name the exact field behind a shared address, nameserver,
mail server or certificate; shared infrastructure is common and does not by itself
link domains.

With exactly two results or two shortlisted results, **Domain comparison** shows
every compared field. **Show rows** narrows the table to recorded differences or
to unresolved rows (conflicting, one-sided, not recorded or unavailable
evidence). In a live Deep batch, a complete DNS answer can be compared even if
another query failed. Saved sessions keep the DNS summary, not each query's
outcome, so reloading a partial result can leave more rows unresolved.
The totals and **Export comparison** always cover every row, and a
new pair starts from all rows. An empty Differences view is not equivalence
while unresolved rows remain. **View result row** opens that exact retained
result on its page of the current list without changing filters, sort, saved
views or the shortlist. If the current filters exclude it, Bulk says so and
offers **Show only this result**. If your own sort or filter changes move it to
another page, the list says which page and offers to show it there. **Return to
comparison** goes back to the same comparison choice and link while the same two
results are still compared in the same order; otherwise it says the comparison is
no longer shown. If the results have since been replaced, nothing is opened.

You can save Bulk sessions, named views and per-domain review state. Saved
sessions contain your targets, so treat them as investigation data.

- **Load** restores a saved session's results without collecting again.
- A named session on Dashboard opens its recorded results directly. If the tab already has Bulk work, choose whether to replace that working view. Saved records are not changed. **Edit inputs** opens the queue for a new scan.
- **Resume unstarted** keeps those results and collects only the domains that
  have none.
- **Retry errors** repeats only the confirmed batch of failed rows (up to
  200 Fast or 50 Deep). **Deep rescan selected** requires at most 50 rows.
- **Review retry plan** lists the reason for each target. Staleness uses
  each row’s observation time, not the session start. Missing or future
  times are unknown and do not trigger a retry by themselves.

Selected rows can continue to Cases, exports or response preparation; selecting
them does not contact any provider.

**Save selected** previews adding the selected domains to a Monitor watchlist
while keeping its other members. **Save to Monitor** previews replacing the
watchlist, listing exactly which members are kept, added or removed. Both need
your confirmation, and a watchlist changed in another tab needs a fresh review.

Selected CSV exports include a manifest with the exact selection, filters, source
states and observation times. Exporting does not refresh evidence.

## Brands

A Brand Profile records what you own or approve and how it should be configured:
official domains, approved partners, allowlists, mail expectations, certificate
baselines, protection attestations, suppressions and change windows.

Start a profile with its name and official domains; matching, mail, rights,
official channels and official-site identity are optional sections. **Overview**
holds the allowlist and review summary, **Assets** lists the profile's domains,
and **Tools** opens the domain, mail, certificate and account-control reviews.

With a profile selected, choose **Tools**. For the following local checks,
try the fictional example first, then download its JSON template. Replace the
sample aliases, UTC times and evidence with your own. Do not include passwords,
tokens or recovery codes. These checks leave the profile unchanged.

- **Client releases and recovery**: select the version that last named the
  endpoint. Compare it with the next supported version and look for gaps or
  a dependency that returned. A separate DNS or HAR sighting identifies a host,
  not the client that requested it. In **Recovery drill**, remove one alias.
  All factors in a route are required; another route is an alternative.
  A loop needs a way in from outside it. **Download follow-up note** saves
  a summary without account names, versions or hosts. For client releases,
  match the positions and evidence dates to your original inventory. To run
  the same drill offline, download the example JSON, replace the aliases and
  dates and run `whoisleuth review-evidence recovery-routes.json`.
- **App and site declarations**: compare the exact host and path with the
  declared app identities, signers and relying party. Check unsupported rules
  on the relevant device rather than treating them as a match.
- **Customer communication preflight**: compare an approved instruction with
  the draft and a received test copy. Check tracking, the displayed number and
  the dialled destination against the market exception at delivery time.
- **Review referring origins**: provide hourly aggregate counts instead of
  raw logs. Inspect unexplained pairs against expected embeds and partners.
  A referring origin can be missing or misleading.

### Check certificates and brand identity

For certificate renewal, open **Did the new certificate reach each destination?**
and select a plan for HTTPS on port 443. Choose the destination for each
saved domain Lookup from your records. The review reads the hostname, SNI,
port, leaf digest and observation time from each file. It rejects a repeated
file. The destination and cohort are your attribution, not observed network
paths. A log entry alone cannot establish deployment. In mail report review, select
**What if we retired a DKIM selector?** and supply the signing domain,
selector and reports. Look for messages without another observed aligned pass.
Keep a later receiver report separate from the simulation.
Allowlist entries match exact names, but Discover, Bulk and risk scoring compare
registrable domains. An entry that is the registrable domain of a shared
platform suffix, such as `herokuapp.com`, therefore covers every unrelated
tenant under it; the draft list says so before you save and suggests an exact
host instead. A shared suffix nested below its registrable domain, such as
`s3.amazonaws.com`, is never matched by those comparisons, and the list says
that too. Nested suffixes are recognised from the reviewed service catalogue
only. Saved entries are never rewritten.
Expand **Manage profiles** to switch the active profile, edit a saved profile
or review its page baseline.

**BIMI certificate and logo review** checks a certificate PEM, a CA-anchor PEM and
an optional SVG in the browser, reporting path, validity, hostname, purpose and
logo checks separately. It sends nothing, and the downloadable report leaves out
the original files. It does not confirm trademark rights or mailbox acceptance.

**Choose Brand review references** lets you pick the saved page baseline and up
to four PNG files from Cases associated with the Brand, and label them Desktop,
Mobile, Regional, Campaign or Login for this review. Preview one original or
choose two distinct PNG references to open together and compare regions. The
saved page baseline has no original pixels and is not selectable for image
comparison. Only the chosen originals are read, and choices clear when you
close the panel or leave the page.

**Review expiry across Brands** organises selected Lookup evidence files for
domains declared official in your current profiles. The ledger keeps registry
expiry and registrar registration-expiration events separate, with the source
observation time distinct from the saved-file export time. File identities and
duplicates are based on the selected bytes. The ledger neither checks renewal
or billing nor treats a past observation as current. Select up to 24
files with 20 MiB total; nothing is imported or collected.

### Rehearse DNS changes and review domain lists

**Plan a DNS migration** (under **Tools**) reviews up to 12 official domains
and service hostnames using the active profile’s asset register and expected
settings. Choose the parent for each service hostname. Its rehearsal supplies
the intended and previous addresses, even if another selected domain also
matches the hostname.

1. Select a saved DNS change rehearsal for each domain. Resolve any blocked
   checks first. A matching Lookup cannot clear a blocked rehearsal. If the
   file lists conflicting address sets for one hostname, correct the file
   before comparing it.
2. Select up to 24 saved Lookups in total. File order does not matter. The
   review uses the latest eligible measurement for each source and record,
   including each nameserver address. For example, a newer registry response
   cannot override a different answer from the recursive resolver.
3. Review delegation, DNSSEC, mail, replacement TLS public keys and service
   addresses. Measurements must follow the rehearsal and be no later than
   their own file and the review. Conflicting answers at the same time,
   missing samples and incomplete answers cannot establish a match.
4. To check a claimed rollback, enter its time with a timezone. The separate
   rollback checks compare only later measurements with the previous values
   retained in the rehearsal, including the previous public key.

Nothing is queried, changed or saved. For one domain at the command line,
use `review-evidence --against-lookup`.

**Review domain feed candidates** matches a local list of domains against chosen
terms or exact hostnames, then lets you pick which results to keep before handing
them to a Watchlist. See the [candidate-review guide](brand-candidate-review.md).

Drafts in the allowlist, expected-setting, portable-setting and account-control
tools survive switching views, but clear when you change profile or leave Brands.
A failed save keeps the draft; if someone else saved first, review their values
before saving yours.

**Preview domain exclusions** compares the saved and draft allowlists against up
to 200 example domains, which you can also pick from saved Cases. Registrar
entries are optional notes under **Registrar reference entries**; they do not
affect Discover filtering or scores. Account controls keep their own review
dates; saving or reconfirming one updates only that statement.

Profile values are your expectations, not live observations. Settings reviews
show each target with the time and completeness of its DNS and registry sources,
and filters only change what is displayed, not what is exported.

### Understand mail and nameserver checks

**SPF.** Collection completeness is reported separately from whether the policy
is sound. A completed expansion that can reach a permissive `+all` through an
include or redirect needs review even if the root record ends in `-all`. The
review follows [SPF include semantics](https://www.rfc-editor.org/rfc/rfc7208#section-5.2):
a matching negative include does not authorise senders, mechanisms after `all`
are unreachable, and `redirect` is ignored when `all` is present. Failed or
budget-limited branches are marked incomplete.

For nameservers, DS, MX and CAA, choose no expectation, an expected empty set,
specified records, or observation only. A null MX (`0 .`) counts as a specified
record. An incomplete or stale observation cannot confirm an expected absence.

In **Current settings**, **Include inherited DMARC and direct parent delegation**
is off by default. Turning it on adds checks of parent-domain DMARC policies and
reporting destinations (up to 32 extra TXT queries within ten seconds) and samples
the parent's nameservers when you start **Review official domains**. A parent
sample is not full delegation or DNSSEC validation. Ordinary Lookup and
monitoring never use this option, and its results are not saved to Brand
observations, Case snapshots or exports.

Other Brand views include:

- a posture matrix across saved baselines and observations;
- a **Nameserver dependency preview** in **Domain controls**: choose one
  nameserver to see which official domains name it in expected settings and
  which usable retained answers include it. Partial, older, conflicting,
  other-host or missing observations stay **Not assessed** with their reason,
  and each row's retained evidence opens in place. **Prepare Deep Lookup**
  fills in a Deep Lookup for that domain, whose DNS delegation section holds
  the existing change rehearsal; nothing runs until you choose to, and Back
  returns to the same row. A shared nameserver is a
  dependency lead, not a statement about provider control, outage impact or
  resilience;
- domain-control passports and desired-state review;
- DMARC and TLS aggregate-report summaries from local files;
- an inbox of Cases associated with the Brand;
- a read-only **Brand asset register** joining profile scope, associated Cases
  and direct leads from saved evidence; and
- a read-only **renewal and posture calendar** on the Overview, listing the
  planned renewal reviews, approved change windows and account-control expiry
  dates retained in the profile for the next 90 days, with each official
  domain's latest reviewed transfer lock, DNSSEC and CAA state. It makes no
  request. Registry expiry is not part of the settings review. **Prepare expiry
  Lookup** fills an exact official domain in Fast Lookup without starting it.

### Compare mail reports

Mail reports stay in the current tab; their rows and policies are searchable,
and exports keep every parsed row. Resends are grouped by reporter, report ID,
period and scope, before their labels are shortened for display. XML character
references in those fields identify the same report as their literal characters.
Matching copies count once and both files
stay listed. Tag formatting and structural indentation do not affect the content
comparison; field text, preserved spacing and attribute values do. Copies whose content differs, that are incomplete or
whose period is missing are flagged and left out of the totals; a flagged group
shows only the period its copies share, and each report keeps its own dates. The same report
ID reused for another period is treated as a separate report, and overlapping
periods from one reporter are flagged without adjusting the totals. Saved page baselines keep their original
fingerprint method until you refresh them. See the
[storage compatibility reference](browser-local-data.md) for supported formats.

Open **Compare two reporting periods** to read two explicitly selected DMARC
or TLS-RPT reports side by side. The files must have the same reporting
organisation and policy scope, with complete, non-overlapping periods. The
view shows counts and rates on each report's own totals; TLS policies are not
pooled. Conflicting copies and ambiguous policies remain incomparable. The
comparison stays in the tab and does not change the report export. For a
comparable DMARC pair, **Reported messages by connecting IP** lists each
report's own message count and the count where both DMARC alignment checks
failed for every connecting IP, joining equivalent spellings of the same
address. An IP a report does not list is shown as not listed rather than zero,
and rows without a readable IP are counted separately. It does not identify a
sender, show when a source started or stopped, or explain a change. Because
the breakdown reads every row of both reports, it is built only after you
choose **Show connecting IP breakdown**. You can then search for an exact IPv4
or IPv6 address, where equivalent spellings match, or list IPs that appear
only in the earlier or only in the later report. A search distinguishes an
incomplete address, an address neither report lists and a listed count of zero.
For each matched TLS policy, **Failure types** shows the count each report's
failure details give for each result type, or that a type is not listed or that
the report has no failure details. These counts are separate from the summary
totals and are not added up as distinct sessions. A type label at the 100-character
retention limit may be shortened, so it is listed for each period without being
compared. Policies are matched by domain
and type only, so the published policy may differ between periods, and a failure
type does not establish a cause. DMARC
reports' DKIM and SPF columns are the policy-evaluated alignment results, not
raw authentication results, and are labelled as alignment.

## Review inbox and monitoring

**Review inbox** brings together changes, evidence gaps and due follow-ups, with
Campaigns and Relationships alongside. Choose a queue using the buttons above
the results or, on a phone, the list above **Advanced filters**.
**Monitoring** holds Watchlists, Timeline,
Certificates and Custom rules. When Cases exist, Case reporting, decision
summaries and the follow-up calendar sit under **Case reports and follow-up
tools**.

After opening a Case from a focused Watchlist history, choose **Return to
Watchlist history** or use browser Back to recover the same list and domain.
This return only works in the same tab while the view is still available.

In **Campaigns → Brand campaign cohorts**, select an exact Case-linked Brand
Profile and open **Check a reported domain**. Choose one retained Case to see
direct shared values with other scoped Cases. The check does not use connected
favicon clusters or registrar timing groups as direct links. **Set aside
common infrastructure** lists Cases supported only by values marked common in
the retained evidence. Incomplete views remain incomplete; nothing is added to
the campaign or a response packet, and a lead is not proof of common control.

**Waiting on** lists open evidence requests, provider follow-ups and pending
decisions, each with its reason and a link to the record. An item can appear here
and in **Needs action** at the same time, and only recorded deadlines are shown.
When the display bound is reached, actionable and changed items are selected
before waiting items, and waiting items before already reviewed items. The cap
does not delete review history, and displayed counts do not cover omitted items.

Each view names the saved records it opens. If a collection cannot be read, its
counts show as unavailable rather than zero; reload to try again. Use **Search**
(Ctrl/⌘ K) anywhere in the console to find a page or a saved record. **Storage and
display**, above each page heading, shows where saved records are kept, which
backend reported the console's capabilities, and a link to the public homepage.

Watchlist History includes a monitoring workload plan. Set a default purpose and
cadence, then override individual domains without changing the saved watchlist.
The capacity preview compares the selected cadence with the local UTC-day quota,
including a scenario where all weekly checks fall on one day. It does not forecast
due times or catch-up work.
Download the plan for the CLI's `monitor-tick`, which previews it offline and, only
with explicit network approval, runs one collection cycle with private resumable
state. No background schedule is installed, and the resulting Watchlist export
can be imported back here. Hosted monitoring is configured separately and uses
Fast collection.

**Relationships** finds groups and similar pairs across saved website snapshots,
with paged results that keep every domain in each group.

The **Retained evidence gallery** compares PNG images or text files saved in
different Cases. Search Case titles, references, domains, file names or declared
sources (file contents are not indexed), then choose **Use as reference** and
**Use as candidate**. The **Comparison pair** stays above the results while you
search for the other side, and **Swap reference and candidate** reverses it. Open a
file's details to check its attachment ID, hash and stored times before comparing.
**Compare selected text** or **Open selected PNGs** reads only the two chosen
files. If an original cannot be opened, use **Reference Case files** or
**Candidate Case files** to inspect or restore it, matching by hash rather than
file name. Changing either file or its source clears the comparison. Comparisons
do not save anything or classify threats.

In screenshot region search, choose **Compare without a logo or shared
component**. Add up to four masks inside the crop using pixel coordinates or
the drawing control. Compare the full and masked results. Direct matches rank
first; repetitive or low-detail regions may be inconclusive. A mask excludes
samples from matching, not pixels from the previews. Check Case destination
evidence independently, particularly when sites share templates. Rate the
first five suggested files for each search to see how many were useful or
false leads. Files without enough detail are counted separately.

In the gallery’s **PNG images** view, **Find a screenshot region in Cases**
starts with a selected local PNG. Drag a rectangle or enter its pixel
coordinates, then select up to eight retained PNGs. Only those originals are
verified and searched. A visual lead shows both cropped regions and the
retained file’s source. Flat or repeatedly matching regions may not yield a
lead, and different scales, layouts or colours can be missed. Files must be
still PNGs no larger than 8 MiB or eight megapixels each, with a 32-MiB
combined input limit. Nothing is indexed, saved or sent.

In **Timeline**, **Choose Case checkpoints** lets you pick two or three snapshots
from one Case and compare any two of them, including snapshots that are not next
to each other. Only the two selected points are compared, and the selection clears
when you leave the page.

## Cases and response preparation

Open **Cases** from the Respond navigation and select a Case to open its
workspace. On wide screens the filtered list stays beside the open Case. Use
**Hide list** to give the record more room. On smaller screens open **Filters
and sort** to change status, disposition or ordering. **All Cases** returns to
the list with your filters. A direct Case link
opens that record in your own browser workspace. If saved Cases cannot be read,
the page says so and suggests reloading rather than showing an empty list.

The Case header shows its title, status and disposition with the main actions;
the Case number, record time and source are in **Case details and options**.
Times there and in **History** are shown in UTC, and their **Copy** controls keep
the exact stored value. Start an empty Case with a note or evidence.
**Record a note without collecting** opens the note field in **History** without
fetching or attaching evidence. **Attach original files** takes you to file
selection. **Record an observation** opens the form for describing a fact
and where you saw it. You don't need to run a lookup to use these actions.
A note-only Case shows the note count on **Summary**. **Review saved notes**
opens those notes in History from either Summary or the Case list.
The checks before pausing or closing appear once the Case has evidence,
conclusions or actions, or its status changes.

**Saved Case views** keep a status, disposition, search and sort combination.
Name a view and choose **Save as new view**; **Apply view** filters the current
Cases, and **Update selected view** renames or changes it. Views travel in
workspace backups, not individual Case exports.

A domain can have several separate incidents. **Create a separate incident Case**
gives the new investigation its own title and permanent Case ID, and can reuse one
saved observation without copying the original Case's notes or decisions. When
several Cases share a domain, Lookup and Bulk ask which one to use. Search the
list by title, domain or full Case number.

Each Case has five sections:

- **Summary** shows saved records and next work.
- **Evidence** holds captures, pins and relationships.
- **Assessment** holds conclusions and alternative explanations.
- **Response** holds recipient review, packets, delivery and outcomes.
- **History** holds notes and manual steps, including **Record lessons from this
  investigation** for what helped, what misled and what to change next time.

**Use a saved lesson to revise a template** turns a lesson note into a new revision
of a saved investigation template: edit its steps and completion criteria, add an
applicability statement and reason, and save. The original template is kept, and
the revision records its source template, not the Case or the lesson text.

### Review a decision and check the original files

The Summary's decision overview keeps the latest conclusion beside its supporting
and contrary observations, incomplete evidence and next review. New evidence asks
for another review but never changes a conclusion by itself. **Before pausing or
closing this Case** suggests up to three next reviews, each linking to its place
in the full checklist. **Case completion review** gathers open incident objects,
unresolved assessment links and outstanding follow-ups, such as undelivered
requests and undated observations; it advises but does not close the Case.
**Check referenced files** reads the Case's original and derived files to confirm
they are present and unchanged. Ordinary JSON backups contain file references, not
the files themselves. If preview or download reports a missing file, use **Restore
matching original** (or **Restore matching derivative**) in **Retained files**.
Select the separately kept copy. Its size and SHA-256 must match; the saved name,
source and dates stay unchanged. An unreadable stored copy is not replaced.

**Evidence relationships and shared sources** records that one saved pin derives
from another or shares its source, with your reason. A relationship can be
withdrawn with a reason, and its original record is kept. **Trace sources for**
starts from a conclusion, decision or pin and follows those relationships back
towards their sources; **Observation and reference trail** shows each pin's
observation and saving times. Recording a relationship does not change the
evidence or its observation time. If a later report reuses one you submitted,
record that link; if you cannot tell how a source was produced, leave its
independence unknown. Response material carries the relevant shared-source note
without copying your private relationship notes.

In Assessment, **Check which recorded deliveries included a pin** compares a selected pin with earlier packet files and the Case’s recorded receipts. Only an integrity-verified matching copy can show inclusion or omission. A missing copy is unknown; nothing is sent or saved.

In Assessment, **What still stands if one pin is set aside?** takes one cited pin
and lists each assertion and decision that cites it: whether other supporting or
cited evidence remains, whether that evidence is recorded as derived from or
sharing a source with the pin, whether it shares a collection checkpoint,
imported content or declared source with it, or whether none remains. When a
statement's other evidence falls into more than one of these groups, each group
is named for that statement, including when it cited the pin as contradicting or
unresolved. Remaining
evidence is never called independent, because no recorded relationship does not
prove an independent observation, and a decision citation does not state
support. It changes nothing.

**Copy citation** on a pin or Lookup checkpoint copies just that fact, its source,
observation time and completeness. **Preview report** shows the selected notes and
any imported sharing restrictions before you download an ordinary Case report;
the download uses exactly the previewed bytes. **Decision brief** focuses the
report on recorded conclusions and next steps, **Inspect linked evidence** opens
the evidence each conclusion cites, and **Full report** returns to the complete
view. **Print or save PDF** prints the complete report with every section
expanded. These reports are separate from authorised response packets.

Section links work with the browser's back and forward buttons. On wide screens,
Assessment shows saved evidence beside the conclusion form, and in Advanced,
**Compare explanations** sets two saved assertions side by side with their
evidence. **Next useful check** points to a missing citation, unresolved or
opposing relationship, shared source, or remaining question without choosing a
winner. **Consider another explanation** offers optional prompts while you write
a conclusion. Use **Evidence considered** to include observations that weaken it,
and explain their effect in your rationale.

The Incident Lookup's **Exact-object response brief** checks whether the exact
link is open in the linked Case. Saving an Investigation context is not the same
as adding an incident link. In Response, **Incident hosts and possible recipients**
separates request objects, registration, retained host-level destinations and
possible platform routes. An earlier request does not cover a later edit to an
incident URL. Review the recipient yourself before sharing anything.

Case forms keep recovery drafts in the workspace. After reopening a Case, restore a
draft explicitly and review it before submitting; drafts from other tabs are never
overwritten. **Draft inventory**, then **Read saved drafts**, lists recovery copies
across the workspace, and **Open Case** takes you to the form without restoring or
submitting anything. If the app cannot confirm that a save finished, the form stays
open and further saves are blocked: copy any later edits, reload, check the saved
record and do not repeat the submission until you know its outcome.

### Ask another analyst to reproduce a claim

To try this without sharing a real Case, use the
[illustrated mail example](illustrated-walkthrough.md).

For a second opinion, open **Response → Review with another analyst** and select
the originals the reviewer needs. **Check handoff contents** confirms the files and
the complete Case, lists anything missing, and enables an encrypted package
download. The package contains the full Case, including notes, incident links,
file names and response records, but not unfinished forms; changing the Case
requires a fresh check. **Recipient verification steps** lists what the reviewer
should check. Send the passphrase separately.

The reviewer unlocks the package in Dashboard's saved-work tools.
**Open temporary Case review** shows the Case and its originals without touching
their saved work, and closing the package clears it from the page. **Go to
original files**, near the top, reaches the file list, which can show every
reference, only those with matching bytes in this copy, or only those without.
**Find by file name or full SHA-256** narrows it by part of a file name or by
the exact digest as shown. Each reference is counted and listed separately,
even when several share the same bytes, and nothing is opened, downloaded or
changed until you choose it. Both the
sender's checked handoff and the temporary review offer **Check claims against
one original**: tick up to five retained MX, A, AAAA or TLS leaf certificate
observations from the Case and choose the one original you expect to support
them. Nothing is preselected. Each observation is checked on its own against a
single read of that original; with more than one, a summary counts the results
and each claim's values open separately, with no combined result. Each result is
**Reproduced from this copy**, **Inconsistent**
(the original records different MX hosts, addresses or a different TLS leaf
fingerprint for the same hostname and observation time) or **Cannot reproduce from this copy**, with both values shown together. A
and AAAA are checked separately with canonical addresses, and only against a
complete answer in the original file for that hostname and observation time.
A later check cannot reproduce an earlier observation. A missing or failed
answer does not establish absence. A TLS claim compares only the leaf certificate SHA-256 for
the same hostname and time; no other certificate value stands in, and a match
does not show the certificate is trusted. An observation
shortened to the 1,000-character saved value limit, or an original larger than
5 MiB, cannot be reproduced rather than counting as different. The Case does not
record which file a pin came from, so only your selection links them. A file left
out of the handoff is not a contradiction, and a reproduced value does not
establish accuracy, currentness or delivery. Nothing is saved. To make
changes, the reviewer imports the Case JSON into a separate workspace, then returns
a Case export or encrypted package. Back in the original Case, select the return
and review each addition before saving. New pins must be selected together with
the claims that cite them, and conflicting IDs never overwrite your records.
Status, actions, authorisations, closures, snapshots and file bytes are not copied
back. CLI Case packs can supply Case data; verify their checksums with the CLI.

### Compare two exports or response packets

**Compare Case exports or response packets** compares two Case exports, or two
response packets, for the same Case. It shows changed content, records found in
only one copy, recipient routes and scope, matching records by ID. A record missing
from an export has not necessarily been deleted from the Case. It accepts the same
Case and packet versions as the CLI, including older files, but not CLI packs or
a mix of the two kinds. Use **Use a package for the baseline** or **Use a package
for the comparison** to select a response packet entry from a ZIP or encrypted
evidence package without extracting a file. When two deliveries have exact
receipts, **Verify both packets against recorded deliveries** checks each selected
packet before comparison. A match identifies the recorded packet, not receipt
or acceptance by its intended recipient. Nothing is saved, and closing the
comparison releases the copies.

On narrow screens, **Inspect values** opens the selected before-and-after pair
under its row. On wider screens it opens the detail panel. **Close values**
returns keyboard focus to the same row without changing the filter or page.
In longer comparisons, filter by field name or record ID. The full comparison
counts stay visible, and evidence values are not searched.

An open Case stays selected while you move between console tools, with its
hypotheses, pins, decisions, response history and follow-up dates close at hand.
**Clear** deselects it without deleting anything. The selection lasts until you
reload or sign out.

Cases can hold evidence snapshots, pins, checkpoints, conclusions, decisions,
contact routes, actions, observed-effect reviews, closures and investigation
branches. Your own records are always kept separate from collected evidence. If
changing a Brand association would exceed Case storage, you are shown which
snapshots would be affected and can export, cancel or remove those snapshots;
notes and decisions are never removed to make space.

Evidence choices show their source and observation time, and selecting a pin shows
its value and limitations. **Linked evidence** opens the facts behind a decision,
assertion, response event or sighting.

Sightings can include optional encounter and capture context: channel, device
class, a declared two-letter country code, whether a reviewed path was supplied,
and a saved capture file. These are your declarations, not verified location or
distribution. They are kept in private Case and workspace backups and internal
packs, and left out of ordinary reports and shared packs. If the capture file is
later removed, the sighting shows it as unavailable.

#### Follow a decision across the workspace

The **Decision overview** suggests reviews for the open conclusion, such as missing
links, opposing observations, incomplete or undated evidence, and unclassified
relationships, and takes you to the matching section to act on them.

The investigation timeline includes every record across pages, and its domain and
source filters search all of them. Undated evidence stays visible, and when
snapshots share a time or lack one, no single latest snapshot is chosen. Bulk
session activity is labelled separately from observation times, and decisions
appear with links to their review. **Evidence family coverage** groups the same
records into registration, DNS, TLS and certificate, HTTP and page, external
report and decision lanes; select a lane to read its records. The earliest and
latest times describe saved records, not continuous coverage.

The review inbox explains why each item is queued, and **Earlier decisions** shows
past reasoning and dates. Expand an item to review it, or move through the
filtered queue with **Previous item** and **Next item**; unfinished decision forms
are kept as you move around. Before leaving, open **Pause and resume review** and
choose **Save current position** to keep your forms and filters without
submitting them, optionally with a **Question for your next review**.
**Resume saved review** restores them against the current records, keeps any newer
drafts, and flags evidence that changed or became unavailable; its
**Return-to-work briefing** summarises what changed in the saved view since you
paused. A draft whose evidence changed must be reviewed before it can be
submitted. Saved positions are not included in backups or exports. Review dates
and evidence times use UTC, and **Copy** keeps the exact stored value.

Bulk saved views apply filters, List columns, grouping and sort order to the loaded
results without collecting anything; choose **List columns** in the List view,
then save the view. Hidden columns do not change exports.

Evidence gaps uses each source's own date and pages through every record.

The calendar shows every matching follow-up across all Cases, with completed
actions and earlier reviews under its history filter. Event times use your
browser's time zone. Select events to export them (up to 32 MiB); conflicting or
unknown expiry dates need review before they can be scheduled. Certificate and
security.txt reminders follow the hostname actually observed, rather than the
Case's domain. Historical pins without a hostname are not labelled as evidence
for the apex. Replace an older calendar import rather than adding another copy.

Guides list matching Cases in their Case selector; a Case for a different target
does not supply the current guide's handoff assessment.

### Prepare a response

**Quick response** covers observation, conclusion, recipient review, packet,
manual delivery record, independent recheck and closure, with each stage linking
to its form. **Advanced** adds assertions, branches, manual steps and detailed
action changes, and switching between them keeps unfinished drafts. The response
queue orders active actions by their next due date and opens the selected action
or recheck question; completed actions are under a view filter. A provider's reply
never counts as an independent outcome.

The summary links straight to open evidence requests. Before authorising a packet,
**What this recipient will receive** shows the exact URLs, contacts, evidence
references and response history to be sent; pin values and file contents are not
attached, and editing this view leaves your Case unchanged. Response forms recover
after a reload, but unfinished drafts are not included in exports or backups, so
submit or copy them before moving to another browser. Response dates and times use
UTC.

The recipient preview flags recognised sharing markings on the prepared
fields and included or explicitly linked claims. **Check selected JSON sharing
metadata**, in the separate original-file preparation, checks up to eight
selected, verified JSON files of up to 1 MiB each. A byte check does not check
sharing metadata, and a metadata check does not clear a file for sharing.

### Record delivery and recheck the evidence

Receipts record an event time, reference, optional evidence pin and limitations.
Select **Review a notice for this delivery** from a recorded delivery to open
local intake with that event selected. A packet digest identifies the packet,
not a provider ticket. If the delivery holds only a digest, a ticket comparison
is **Unknown** for that delivery even if the ticket matches the separate latest
action reference. A repeat submission needs its own packet receipt to count as
a resend. Matching a reference or sender domain does not authenticate the
notice or change the Case.
**Prepare a recheck** opens Lookup without collecting anything. In **Record a
recheck**, select a saved pin to use its source, observation time and
completeness, or clear **Use selected source details** and choose **Enter a manual
observation** instead. Undated pins cannot date a recheck.

For a saved question whose Registration or DNS baseline is complete, dated and
scoped to the question's hostname or registrable domain, **Use retained
evidence** reads one private saved Lookup or Lookup evidence file this Case
already references, after checking its size and bytes against the reference. It
shows the observed hostname or registrable scope, field, source, measured
observation time and limits. Only a complete observation of the same field and
source, for the question's exact scope and strictly later than the baseline, can
prefill the manual fields, and a new prefill resets the comparison and observed
effect choices. Nothing is collected, pinned or added to the Case until you
record the recheck. A prefill belongs to one question, baseline and exact
original: switching the question or baseline, or removing or replacing the
original, withdraws its unedited values, and the recheck is refused if the Case
changes between choosing **Record** and the write. A retained observation
restored from a recovery draft must be prepared again before saving. A private
saved Lookup's source time must be no later than the file's own save time.
Practice Cases do not read retained originals. Earlier, equal or undated
times, another host, a different source, partial evidence and exact-object
questions are shown with their reason instead. Matching Monitor records appear
as context only, with the watchlist's latest check time, because they keep no
per-source observation time.

**Recheck questions** save a next step: a hostname, an optional baseline pin and
the conditions for comparing them. Each answer keeps the question as it was when
answered. "Not reproduced" needs a complete observation under comparable
conditions; a failed source or a different target is not enough, and Lookup leaves
the outcome for you to choose. An **Independently not reproduced** closure needs a
complete linked review. When assessing DNS removal, repeat observations of the same
hostname and compare both IPv4 and IPv6: no address records is not the same as a
missing name, and a timeout shows neither.

**Post-closure rechecks** shows saved follow-up dates for exact objects and
suggests a dated follow-up where none was recorded. **Possible return — review**
needs a later, complete review of the same object and question under comparable
conditions. It is a review cue, not a new collection, a provider outcome or
reopening of the original closure. The Review inbox shows the same cue even
without a scheduled follow-up. Open it to compare the earlier and later evidence
for the exact object without changing the closure.

An **Evidence window** pairs the two dated observations for a comparable
exact-object recheck. Open either evidence pin and review any intervening checks
of the same question, including partial or unavailable ones. The dates bound
the observations, not a removal or return time, continuous state, or the effect
of a report.

The reporting-route review lists every saved route, including platform reports.
Filter by review state or search by domain, recipient or source, and use
**Refresh local review** to recheck the saved dates.

External imports open a paged review of every accepted finding or claim. Select
the records you want and check **Retained fields** before importing; unselected
records change nothing. Intelligence claims need an existing Case for their target.

Each Case has a stable `WS-` reference derived from its permanent ID, so it stays
the same across exports. Case types, incident links and investigation context are
structured fields, separate from free-form tags. Exact public incident links, for
example to web or social content, can be resolved without losing their history and
carried into a response packet.

### Rehearse containment

**Rehearse a proposed containment control** compares one literal DNS, connection
host or HTTP URL rule with the exact objects and protected references you select.
It lists protected references the rule would touch, reported objects it misses and
inputs it cannot test, and never claims enforcement. **Review a containment outcome
independently** later separates reports that cite a saved proposal's review
summary from later comparable observations of the same object, without closing
the Case or claiming a cause. See
[containment rehearsal](offline-intake-context.md#containment-rehearsal).

Select **Use this rule as the comparison baseline**, change the proposed rule
and run the rehearsal again on the same inputs. Inspect newly affected
protected references and lost incident matches before comparing the remaining
results. Changing the selected objects requires a new baseline.

In the operations report, set the follow-up interval from each recorded action.
Read the exact-object counts alongside missing, inconclusive and not-yet-due
checks, not just the objects checked again. Acknowledgement is a separate event.

To test a draft detection rule, choose **Replay earlier evidence against this
draft**. Select a baseline and two to eight dated exports from the same Case.
Keep related examples in the same family and separate practice from assessment.
Decide the next action before revealing the two results. Mark unknown labels
as unknown. A current Case alone cannot recreate what was known earlier.
Keep any downloaded false-positive reference private.

### Check which incident objects a response covers

**Exact incident-object coverage** shows, for each link, your status, the actions
bound to it and any independent observations. Delivery receipts record each
packet's generation time, version, audience and digest separately from the
delivery time; preparing a packet alone records no delivery. When you choose the packet's
Case action, **What this request covers** lists its recorded objects, any open
incident link it leaves untouched (and which other action covers it), whether it
reaches beyond the specific pages in evidence, and collateral concerns found in
retained evidence, such as recorded mail configuration or other hostnames under
the domain. Mail is reported for a requested host only from that host's own latest
snapshot; a whole-domain request names any child host whose latest snapshot recorded
mail. Snapshots that could each be the latest decide only when they agree about
mail; when they disagree, no result is given, and a host requested both as a domain
and as a hostname is described once. Where nothing
was retained, the effect is stated as unknown. In the packet's
**Export and record** step, **Compare with a sent packet** checks a selected
packet file against a recorded receipt and, when it matches, shows what the
current prepared packet changes: claims and evidence, recipient and disclosure
scope, and issuance details. **Evidence at delivery** separates items in that
verified copy from current selections whose pin dates are later than delivery.
A pin date can come from an import or migration; it does not establish when
the evidence reached this workspace or what an analyst knew.
**Check supporting files against this delivery** compares the packet's declared
SHA-256 digests and byte lengths against the verified files in a selected evidence
package. It shows missing, unverifiable and unreferenced files separately.
Matching files do not prove what was transferred or received. One reporting action
can cover up to 20 objects (domains, hostnames, pages, adverts, social or
messaging posts, storefronts, apps and others). For each provider response, choose
which objects it covers: acknowledgement is not removal, and a partial fix applies
only to the objects you select. Closing one object leaves the others and the Case
status unchanged, and closing the whole Case remains a separate decision. No
control submits a report or starts collection.

#### Trace an incident and review provider responses

In **Trace an incident**, review the retained sequence and optionally link
each stage to an exact Case response object. **What can customers still
encounter?** puts the selected stage, recorded provider response and latest
saved recheck together without treating them as equivalent. An unlinked stage
stays unconfirmed; ordering does not verify navigation. The links are
temporary and the review makes no requests.

Under **Pin an observed fact**, use **Record an advertisement library entry**
to select a saved exact advertisement link and attach platform-reported
creative details. The platform's last-shown date is not the analyst's
observation time. Retain a supplied capture separately and bind its evidence
to the same ad only if it actually describes that creative.

Operations reports and campaigns offer a drill-down to the Cases behind each count. The
operations report also shows **Response history by recipient** for its selected
time window: for each recipient and route you used, how many requests were sent, acknowledged and left
without a recorded response, the recorded outcomes, and the median time to
acknowledgement across exact submitted-then-acknowledged pairs. Routes are grouped
by their exact recorded address: a web form keeps its path, query and fragment, and
an email address its local part. It is your own history, not a rating, and an acknowledgement is not observed remediation.
Provider outcomes stay separate from independent reviews, and downloaded reports
contain counts only.

For supported platforms, the Case shows official safety or rights-reporting routes
for the selected Case types, each with a preparation checklist. For a custom host or
advert, choose its platform yourself for this visit. Always confirm the current
route before opening it; WHOISleuth only drafts the action and never submits a
complaint.

For the marketplace pilot, use an exact eBay item URL on the US or Australian
site. A storefront, search page or short link does not identify a listing.
Each recognised listing has its own checklist rather than a prefilled action.
General policy reporting and
the rights-owner route are separate; the latter is for the rights owner or an
authorised representative. Matching an item number does not establish a policy
breach, legal standing or shared ownership with other listings.

When a Lookup resolves one registrar IANA ID that is in the reviewed registrar
catalogue, **Case and response** also offers that registrar's own reporting route
next to the contacts the registration sources published. It shows what the
registrar asks reporters to include, the page it was taken from and its recheck
date, and it disappears once that date passes. It never replaces a published
route. If both sources give the same destination, Lookup shows one contact and
keeps the guidance with its own attribution. Recording it in a Case preserves
the notes, source page and guidance recheck date for the Case and its response
packets. Any reseller the registration sources
name is listed with the sources that named it. Reviewed routes for detected site builders, commerce platforms and edge
services work the same way. The CLI shows the registrar route in terminal Lookup
output, and `registrar-route` lists the catalogue offline.

#### Check evidence before handing it over

Packet preflight checks the selected evidence, recipient scope, privacy,
redactions, authority, freshness and contradictions, and drafts stay available
with cautions. Authorisation covers the exact inputs you reviewed: changing a
confirmation, or any material change, means authorising again.
**Packet authorisation status** explains the next step and links to it, and
**View full readiness matrix** shows every check. Generating a packet is a local
export; WHOISleuth does not send it, and neither preparing nor exporting a packet
or file package records delivery.

In the packet's **Review** phase, **Prepare original files separately** lets you
choose original files, then **Check selected originals** against their recorded
size and SHA-256 (or **Check all Case originals**). Only checked files can go into
the package, and a check covers exactly the files you chose. The package contains
just those files with their existing source declarations, not the full Case
backup, and packet redaction does not alter file contents, so review them for the
recipient. Changing the selection or the packet clears the check, and exporting
checks the files again without recording a submission.

**Trace selected evidence to its source** follows a selected pin back to its
original observation and collection choices; missing context is shown as
unavailable. The same view is under **Collection context for selected checkpoints**
in Case observations.

In **Local handoff**, JSON is the main export, and **Other export formats** offers
Markdown, an email download and an email copy, all from the same reviewed packet.
**Preview manual complaint** shows the exact text that Copy and the email download
will use. **Preview printable report** shows the same packet as a readable report
for printing or saving as PDF, optionally with the JSON appendix; its **Reading
guide** suggests starting points for analysts, domain managers and external
reviewers. Recording a receipt is always a separate step, and a provider's
acknowledgement or reported fix is your record of their claim, not an independent
observation.

To hand off one file, open **Package response packet with selected originals**
in **Local handoff**. Prepare the exact packet, check the originals you intend
to share, and review the packet digest, audience and file list before downloading
the ZIP or encrypted package. The preview shows which packet references match
the checked selection by SHA-256 and byte length, which are not included or
cannot be compared, and which selected files have no reference. The selection
stays yours; the preview does not add files. The files are checked again before download.
Originals are not redacted, and the package does not include a full Case export
or record a submission.

If the recipient specifies a byte limit, open **Check the delivery size limit**
and measure the selected package without downloading it. The result uses the
actual ZIP or encrypted package size, not the sum of file sizes. Refreshing the
packet clears its previous measurement. Download checks the limit again and
leaves the selection intact if the package is too large.

The recipient can review the saved package on the Dashboard, then open its
response packet and choose **Read verified packet**. The action, selected
evidence and limitations come from that file, not the recipient’s workspace.
The same at-a-glance view in the sender preview and saved-packet reader shows
the request, named objects, selected evidence and checks that still need review.
An older packet can leave any of these fields unrecorded.
Supporting file matches and local receipt checks stay separate. The same
reading view works for a standalone verified packet JSON, with no Case import.

#### Follow up or correct a delivery

In **Compare with a sent packet**, select the delivery and either its standalone
packet or the ZIP or encrypted evidence package you kept. For a package, unlock
it if needed, then choose the response packet entry and check it against the
receipt. Only a match can be compared with the current packet. Supporting files
in the same package are checked separately. Closing the comparison clears the
selection without extracting a file or changing the Case.
Use **Compare this delivery** in the recorded action history to open the same
comparison with that delivery selected. It does not prepare or select a packet.
The evidence-pin and reported-withdrawal reviews can also add an explicitly
selected packet from an evidence package to their local receipt checks. Up to
eight verified copies can contribute; an unchecked delivery remains unknown.

For a registrar or registry delivery, **Review DNS-abuse escalation** can
organise a manual follow-up. It requires a matching authorised packet naming
one registration domain and complete dated evidence at that scope. Select an
IANA root edition to check the exact suffix. The edition describes its own date,
not current contractual coverage. Review the original issue, recipient, evidence,
later correspondence and time allowed before deciding whether to escalate.
Country-code or unconfirmed scope cannot complete this worksheet. The checks
stay in the open review and do not change the Case or prepare a submission.

In **Requested evidence and amendments**, choose a recorded packet delivery,
confirm its SHA-256 digest (**Copy digest** copies it in full), and record the
provider's request and any UTC deadline. Answer it from saved pins or record why the
evidence is unavailable. **Create drafting amendment** starts a linked action;
review its recipient and include every prepared pin before authorising it, and
record its delivery separately. Each request shows whether evidence is still
requested, prepared, unavailable or delivered, and the original delivery is never
changed. Case exports, reports and CLI Case packs keep this history; public Case
packs leave it out.

To fix your own mistake, prepare a **correction or withdrawal request** against one
recorded delivery: select its packet receipt, state what is changing and why,
choose supporting evidence, and keep to the original delivery's objects. Review
the recipient, authority and disclosure again before preparing it. Older delivery
records that only hold a digest cannot support a linked correction, and a prepared
withdrawal is not a sent one.

### Attach a page capture

A saved Incident URL can be handed to the
[optional capture companion](../packages/web-capture/README.md). Select its manifest
to import the capture's metadata and digests into the Case, and optionally select
the screenshot and DOM-digest files to check them and view them locally. Originals
are not saved unless you choose **Retain this manifest and verified matching
files**. For a capture with a URL sequence, **Selected navigation steps** shows each
selected origin, its capture, and any blocked or skipped step; each URL opens in a
fresh page without clicks or form submission, within one shared collection budget.

**Page behaviour and dependencies** shows navigation, script and frame responses,
form destinations, script hashes and requested-action wording, and
**Request-channel coverage** adds images, styles, fonts, media, fetch, XHR and
beacon requests, noting which were refused or unavailable. **Compare another
capture** compares two manifests, and **Compare capture conditions** sets 2 to 20
observations side by side by observer, vantage, browser, viewport, scale, locale,
timezone and colour scheme before you choose which two pages to compare. For a page
you own or are authorised to review, **Record an expected change** adds your reason
to the Case assessment.

For a checkout you manage, open **Were these checkout scripts approved?**
Select the capture, specify the release and checkout state, then load dated
approvals using the JSON template. A listed origin is not enough: compare
the actual script digests. Missing bytes leave that check open.

**Temporary analyst session declarations** lets you mark each selected capture as
signed out, signed in or unknown for this comparison. These notes stay in the page
only: they are never saved, printed or exported, they do not affect comparison
results, and they clear when you close the review, change either file or leave.

**Specialist evidence reviews**, also in Evidence, help you lay out incident stages
from reported actions, compare domain changes with expected maintenance, follow a
platform object across versions, compare an authorised official storefront, or
inspect connector configuration without running it. Save the report to keep its
observations and a Case summary; incident, platform and storefront inputs can be
reloaded later, and connector secrets are left out. See
[contextual reviews](contextual-reviews.md) for fields and CLI examples.

If you are trying to regain access to a registration, open **Check domain
history** and **Recover a registration**. Select two saved Lookups for the
Case domain. Compare the registrar IDs and holds at each source time. Select
an expected registration window if you have one, or check a dated bulk
transfer notice. If the ID changed unexpectedly, contact the registrar via
a known account channel. A reporting contact is not a recovery desk.

### Keep original files and rehearse recovery

**Retained files** also accepts original files without a capture manifest. Check the
file name, optional source and observation time, then choose **Retain selected
files**. If a saved Case already retains a file with the same SHA-256 digest, the
selection says which Case and when it was observed; this does not link the Cases. The workspace stores the exact bytes (encrypted when workspace encryption
is on), and downloads are checked against their recorded size and digest. JSON
backups contain only file references, so after preparing a backup, open **Back up
referenced files separately** and export every listed group, with **Encrypt package
download** if needed. The group list marks packages prepared during this review
and offers the next unprepared group. It does not confirm downloaded files;
verify those in recovery.

After reviewing a downloaded backup, **Check backup files without restoring**
can match selected originals and verified evidence packages against all the
reviewed backup's references. The preview keeps cumulative matches and shows
whether the latest package meets the file requirements for recovery. A package
can supply some of the originals, but recovery rejects it if it contains
unrelated files or exceeds the per-operation file limits. Select the matching
originals separately if needed. The check does not create a workspace or
verify a restore.

To test recovery, review the downloaded backup and open **Rehearse recovery in a
separate workspace**. Create a destination and restore the backup's evidence
packages or original files; your active workspace is not changed.
**Backup contents and recovery limits** lists what the backup contains, including
sections, record counts and the original files it needs. Saved review positions,
unfinished Case forms, certificate search history and temporary comparisons are
not backed up. A match locates the bytes, even inside a selection with unrelated files.
The separate recovery count includes only selections that satisfy file and
size checks as a whole. Neither count verifies a destination. Rehearsal checks
the restored data sections and referenced files, excluding settings. **Recovery set index** identifies the backup and its
evidence packages by digest and size; **Download recovery set inventory** saves an
plain-text inventory of digests, sizes, format and encryption versions and
file counts. It is unencrypted; review it before sharing. Keep the files themselves, not just their digests. **Verify
restored data** checks the destination again without repeating the restore. The
**Original-file recovery checklist** lists each missing or unverified file by
digest and size; file names are only a guide, since a renamed file with the same
bytes matches and a same-named file with different bytes does not. Restore groups
until the checklist is empty, then keep or delete the rehearsal workspace.

**Select files for export** packages chosen originals or edited copies with their
sources and observation times; a missing file stops the export. Edited images
record their immediate parent, editing method and operations, and **Review edited
images** and **Inspect declared links** follow that chain within the Case. These
records describe the edits; they do not prove how an image was made. **Write new
evidence folder** creates and checks a new folder where supported; otherwise,
extract the ZIP locally. Neither is a full workspace backup. **Review evidence
folder** on Dashboard checks a folder without importing it.

**Compare retained text** finds shared runs of five or more words between two saved
`.txt` or `.text` files (up to 1 MiB and 65,536 words each), showing excerpts,
offsets, word counts and file digests. Shared wording is a lead to review, not proof
of authorship or copying.

Preview a saved PNG to compare it with another image. **Compare image regions**
checks every pixel without resizing and maps the changes; draw exclusion rectangles
to ignore areas such as timestamps (exclusions are not redactions). If the browser
cannot draw images in a worker, the comparison uses decoded PNG samples for
both files and notes that embedded colour profiles were not applied. **Compare
another capture** accepts a second manifest and PNG without importing them, showing
both sets of capture conditions. **Create edited PNG** lets you add opaque
redactions and outlines, review the result and save it as a separate file; the
original stays unchanged, and unsaved edits prompt before you leave.

### Retained change and review

Timelines, watchlists, certificate review, evidence-gap queues and Analyst
Review Items derive from retained or imported records. The absence of a retained
source record remains different from an explicit skipped collection. Expiry,
review-due state or a material fingerprint change can return an item to review;
viewing it does not resolve it.

In the certificate review inbox, a retained live TLS or CAA fact counts only for
the hostname it was collected on, so a check of a subdomain never decides an
official domain's comparison. Lookup facts saved before hostnames were recorded
count for the registrable domain those Lookups checked and are labelled that
way. Other facts without a recorded hostname are not compared; a row for that
kind of fact notes how many there are.
**Retained fact** shows the host, source, time and values a row used, and links
to the Case that holds that fact.
A certificate publication's not-after date is shown as context and never
becomes a renewal reminder, so an expiring publication still shows any issuer
or name difference. Earlier expiry reminders for publications that now match
your baseline are retired without reopening, and their decisions are kept.
When a Lookup checkpoint saves a certificate's validity start, it must also
save that certificate's expiry and SHA-256 from the same complete observation.
The inbox then rechecks the certificate when a third of its lifetime remains,
or halfway through a validity under ten days, following published renewal
guidance as a heuristic rather than an issuer deadline. Saving the same
certificate again does not reopen the reminder. An expiry saved without its
validity start keeps the fixed review 30 days before expiry. The Case calendar
schedules the same date and labels the fixed window. Lookup shows the
same recheck basis for a complete certificate observation. Revocation is never
checked: a certificate without an OCSP location is neither revoked nor good.

Later comparison is explicit. It preserves collection-condition changes,
unavailable components and incompatible model versions instead of treating
omission as removal.

Saving a Lookup to a watchlist uses the observation time, not the save time.
An older observation cannot replace a newer check. Selected-page Lookups can
contribute registration and DNS facts, but not page-specific evidence to the
homepage comparison.

The Monitor follow-up calendar exports only selected dated records. It names
the stable case reference by default; investigated domains or observed
hostnames, recipients, case types and event details require separate disclosure
choices.

### Defensive and assurance outputs

Defensive domain exports require deliberate reviewed selection and contain
expiry, provenance, exclusions and rollback guidance. They are not uploaded or
applied automatically.

For revisions, open **Bulk → Workspace tools → Indicator revisions**. Preview
a retained manifest, then choose whether to use it as the baseline. **Review
deadlines** shows upcoming expiries in a selected 7-, 30- or 90-day window,
with expired and withdrawn counts kept separate. **Compare with a saved DNS
snapshot** compares that exact revision with one selected infrastructure
snapshot. It matches queried names only and keeps the source, time, outcome
and coverage of each retained row. No match or unavailable row is not evidence
of absence, and a match is not a visit or verdict. Explicitly
add eligible shortlisted candidates, renew selected review windows or withdraw
specific identities. Review the change list and download the manifest plus the
required STIX or MISP file. Nothing is saved to the browser workspace.

Keep each manifest: the next one links its predecessor's digest, not its full
history. Original observations and creation times stay unchanged by renewal.
Expired entries remain distinct from withdrawn entries; omission is not
withdrawal. A withdrawn domain can be reintroduced only with a new identity.
MISP expiry is a recipient review deadline, not an automatic removal rule.

Cryptographic assurance keeps DNSSEC, route-origin, DANE/TLSA, PKIX, signatures
and timestamps independent. A valid digest or signature proves only its named
content and key relationship; it does not establish evidence accuracy, signer
identity or target safety.

## Understanding evidence

### Reviewing an acquisition

**Acquisition due diligence** shows the target and the Lookup observation time
alongside registration/contact evidence, transition dependencies and manual
policy checks. Open **Review prompts** to jump to an area with missing evidence
or a manual check; its full source context remains beside the observation.
These shortcuts do not change your decision, complete a check or make a request.
Use the decision workspace to record the checks you have performed and any
remaining questions. The same presentation in the Demo stays fictional.

### Reopening an acquisition decision

In Lookup's **Acquisition due diligence → Analyst decision workspace**, select
**Reopen acquisition review** and choose the original JSON (up to 15 MiB). Its
version, structure, digest and target are checked before a preview appears, and
**Cancel** leaves your current work unchanged.

**Accept historical manual fields** restores only the decision, rationale and
selected checks; the current Lookup evidence and its observation time stay in
place. Keep the original file for its history. Before preparing a new packet,
reconfirm the decision and checks against the current evidence, since changing
either clears that confirmation. Nothing is looked up, bought, contacted or
submitted automatically, and synthetic packets are for demonstration only.

### Source states

Sources report states such as ready, partial, unavailable, blocked, rate-limited,
unsupported, stale, skipped, malformed and inconclusive. Incomplete evidence is
always shown as incomplete: a source that published nothing is different from one
that could not be queried, returned an unreadable answer or was not selected.
Truncation is flagged wherever the missing records could matter.

**Unsupported** RDAP or WHOIS means the registry publishes no such service for
that target, not that the lookup failed. **Skipped** means the chosen mode left the
query out or the registry requires permission. Timeouts and incomplete referral
chains are shown separately.

### Registration and availability

Only the registry decides whether a domain is registered. Registrar RDAP, WHOIS,
DNS, HTTP, certificate, page, provider and analyst evidence can support or
question that answer, but cannot declare a domain available.

In Lookup's Registration section, **Explain a lifecycle date** shows the original
text the parser used for Created, Expires or Last updated, its ISO form and a
conversion check. **Selection and provenance** explains which rule chose the
value. A date with no time is not treated as an exact event time.
Under **Expires**, the view also lists the published `expiration` and
`registrar expiration` events separately. A date published by one source is not
substituted for a date missing from the other, and neither confirms renewal.

For IP addresses and ASNs, registration and routing use their own records, and
domain availability does not apply.

### Risk and Opportunity

Risk is versioned, explainable triage. A low score does not mean a domain is safe,
and missing evidence never counts in a domain's favour. Each score shows its
contributing factors, uncertainty and changes.

Opportunity appears only in acquisition review and says nothing about whether a
domain is available, affordable or transferable.

Offline Risk calibration measures the model against your own reviewed data and
does not change the running model; see the
[CLI risk-calibrate command](https://www.whoisleuth.com/cli/commands#command-risk-calibrate).
The Case export for calibration is a snapshot taken when you open its review, with
a separate Case ID for each incident; reopen the review to include later edits.
For a fair measurement, label examples from independent evidence before looking
at their scores, and include authorised lookalikes, ordinary domains, confirmed
incidents and incomplete collections, not only cases that agree with the model.
Suspicious, unreviewed and closed-without-action dispositions are left out of the
binary metrics. Keep the examples you use to adjust a rule separate from those you
use to evaluate it. The repository's synthetic examples test the method; they are
not an estimate of real-world accuracy.

## Browser-local storage and archives

Use **Manage browser workspaces** on the Dashboard to keep investigations apart.
A new workspace leaves the default one unchanged. Save your edits before switching,
because switching reloads the Dashboard; other tabs keep their own workspace. The
current workspace is named above console pages and beside the backup and import
controls.

Export each workspace separately, and open the destination workspace before
reviewing an import. Workspace names and tab state are not part of a backup. To
delete a workspace, switch away, close its other tabs and confirm its name.
Workspaces share the browser's storage quota, and names do not create separate
permissions.

Ordinary workspaces are stored as plaintext in this browser profile (IndexedDB);
encrypted workspaces need their own passphrase. Clearing site data removes the
workspace, while downloaded files stay wherever you saved them. Read failures,
quota errors and unsupported versions are always reported rather than hidden.

Import checks the whole archive before merging, and a section missing from the
archive never deletes local data. **Review exact Case changes** compares one saved
Case with the proposed result of the existing merge rules. Inspect what would be
added or changed, or show the unchanged values. If saved
Cases change after this review, refresh the comparison before adding data.
**Review exact Brand Profile and Watchlist changes** shows which selected records
would be added, changed or kept, with saved and proposed field values. Inspect
active Watchlist membership separately from retained observations, and refresh
the preview if the selection or saved records change before applying it.
**Space used by this workspace** shows recorded collection sizes, local limits and
the distinct original-file bytes referenced per collection. It does not read or
verify original bytes, measure physical disk use or predict free browser quota.
Encrypted archives protect the downloaded file;
they do not protect an open console. See the
[Case and workspace contracts](case-contracts.md) for supported versions and
[browser-local data](browser-local-data.md) for migration, concurrency, quota,
recovery and deletion.

## Reports, imports and exports

To import existing reconnaissance results, choose the dnsx or httpx format. The
preview keeps exact hostnames, supplied observation times and a digest of each
original row, and marks collection completeness as unknown. Review the proposed
Case facts before saving; the
[external-findings guide](external-findings-import.md#existing-reconnaissance-results)
covers the matching CLI conversion.

In the external-findings preview, **Explain a field** compares an accepted value
with the exact Case field it would become. For findings JSON or CSV, **Show in
selected original** highlights the exact source text and its location in the file;
for WACZ, **Show selected archive provenance** shows the package, member and record
it came from. These views are temporary and are never printed or exported.

Exports are always deliberate. Review them before sharing:

- a full saved Lookup can include the target, endpoints, raw RDAP publications,
  WHOIS bodies and publicly published contact data;
- Lookup evidence exports leave out raw registration payloads and expanded
  contacts (current schema 32 and supported schemas 27–31; the older schema 26
  can contain public contact fields);
- Case, workspace and every Case-pack audience can identify investigated
  hostnames and contain your analyst records; even public packs keep Case, pin and
  decision identifiers, tags, decision summaries and rationale;
- graph, campaign and defensive exports identify their selected scope; and
- screenshots from authorised local capture show whatever was rendered on screen.

Importers check an entire file before previewing or merging it. Merges never
replace a local record with an older or undated one, and records that would exceed
capacity are skipped rather than evicting saved work; anything skipped is reported.
STIX, MISP and external findings stay attributed to their source, and future
schemas are refused before any partial import. The import preview separates
accepted claims from source objects and relationships, flags missing references
and conversion losses, and keeps the source file's digest.

The CLI can verify supported files, compare saved observations, inspect workspace
archives and prepare sharing reviews offline; see
[offline artefact verification](https://www.whoisleuth.com/cli/commands#command-verify-artifact)
and the [interchange fidelity report](https://www.whoisleuth.com/cli/commands#command-interchange-report).

### Browser and CLI handoffs

**Package and review evidence files** on Dashboard packages selected files, with
optional source declarations and observation times, as a ZIP, a new folder or a
**BagIt 1.0** package. BagIt keeps the bytes unchanged with SHA-512 manifests and
never downloads files listed in `fetch.txt`. **Encrypt package download** protects
the manifest and every file in a single `.wlep` file; keep its passphrase
separately, because it cannot be reset. Ordinary ZIPs, folders and capsule-only JSON
are unencrypted. Lookup's **Download evidence package** includes the capsule with
its Lookup JSON, and **Download capsule** keeps the standalone format.

Reviewing a package shows every entry, its digest and the packaging record before
anything is imported. Verified workspace files open the usual merge preview, JSON
can be read inline, PNGs can be viewed locally, and every verified file can be
downloaded. Packaging does not redact anything.

For each handoff, export deliberately, verify the file, read its interchange report
and then preview the import:

- For a browser workspace, run `verify-artifact workspace.json --json` and
  `interchange-report workspace.json --json` before using the Dashboard import
  preview.
- For a CLI Lookup, keep the private `lookup.json`, then run
  `whoisleuth export lookup.json --output evidence.json` and open it with
  **Replay exported evidence** in browser Lookup. The saved Lookup and the evidence
  export are different formats.
- To read evidence in the CLI, run `whoisleuth view evidence.json`, or
  `whoisleuth diff first.json second.json` for two exports of one target, whether
  they came from the CLI or **Export evidence JSON** in the browser. Both read the
  file exactly as browser replay does, and `diff` keeps the order you give.
- For a Case handoff, choose the audience, run `sharing-review` on the separate
  package and review its redaction manifest before sharing.

Maintainers can run `npm run interchange:roundtrip` to take one reserved-domain
workspace through browser export, CLI verification, browser merge and re-export.

## Limits of the product

WHOISleuth does not provide continuous global monitoring, a multi-user case
database, background workspace synchronisation, legal conclusions, guaranteed
source completeness, automatic takedown, domain acquisition or proof of
ownership, control, intent, safety or maliciousness.

Use the [privacy notice](../PRIVACY.md) for data-handling details and the
[threat model](threat-model.md) for security boundaries.
