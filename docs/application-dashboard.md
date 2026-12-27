# Resume saved work

[Application guide](application-guide.md)

## Dashboard

Dashboard is the authenticated starting point. A new workspace offers a few
first actions: explore the demo, investigate a target, start a guide or import an
existing workspace. Once you have saved work, **Attention needed** lists the
first few items with due work first. Each row names its subject, the reason and
the page it opens. When every row has the same reason, it is stated once above
the list. For Cases with notes, **Saved notes** opens their History directly.
**Open review inbox** shows the rest.

The counts below open the exact queue or list they describe, so the open Case
count opens Cases already filtered to open ones. Items that are waiting on
someone can also need attention, so the counts are not a total. **Investigate a
target** sits beside the list on wide screens and below it on smaller ones. It
keeps what you type while the list refreshes. Viewing Dashboard does not mark
anything reviewed.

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

Open **Workspace** in the header. **Manage workspace** identifies where
records are kept and shows lock controls for an unlocked encrypted workspace.
Filesystem storage is plaintext. **Backup and restore** opens the Dashboard;
encrypted backups are separate exports. The **Backend** note describes the
reported configuration, not the current health of each source.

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

---

[Application guide](application-guide.md) · Next: [Investigate one name](application-lookup.md)
