# Build a Case

[Application guide](application-guide.md)

## Cases and response preparation

Open **History** and use **Case activity** to follow a decision back to
retained evidence. Choose an event type and time order. A snapshot link
opens that specific observation; changing the filter does not edit the Case.
An undated item is not proof of what happened last.

Open **Cases** from the Respond navigation and select a Case to open its
workspace. On wide screens the filtered list stays beside the open Case. Use
**Hide list** to give the record more room. On smaller screens open **Filters
and sort** to change status, disposition or ordering. **All Cases** returns to
the list with your filters. A direct Case link
opens that record in your own browser workspace. If saved Cases cannot be read,
the page says so and suggests reloading rather than showing an empty list.

The Case header shows the domain, Case number, status and disposition.
On a phone, tap a shortened domain to see the full name. **Brief** shows
the name, progress and next question. **Next unanswered question** names
the first thing the record cannot answer yet and opens the place to answer it. It reads only this
Case, and it disappears when nothing is open. The complete number, record time
and source are in **Manage Case**.
Times there and in **History** are shown in UTC, and their **Copy** controls keep
the exact stored value. Start an empty Case with a note or evidence.
**Record a note without collecting** opens the note field in **History** without
fetching or attaching evidence. **Attach original files** takes you to file
selection. **Record an observation** opens the form for describing a fact
and where you saw it. You don't need to run a lookup to use these actions.
A note-only Case shows the note count on **Summary**. **Review saved notes**
opens those notes in History from either Summary or the Case list.
**Case completion review** holds the checks before pausing or closing. It
appears once the Case has evidence, conclusions or actions, or its status
changes, and stays folded until a conclusion, action or closure is recorded.

### Plan rechecks that are still missing

When a saved question is due or has no answer, **Plan missing rechecks** appears
above the Case list. Tick the questions to include.

1. Originals already saved with a Case are matched first. One original can
   inform several questions, and each question still needs its own answer. To
   count, it must hold a completed observation of the same hostname, made in
   the time the question asks about. A receipt time, another scope or a source
   that failed cannot answer it. The plan gives the reason for each saved item
   it passed over.
2. The rest become a short list of Lookups without duplicates. Each names its
   source, scope, limits and the questions it could inform.
3. Open the original to record an answer, or choose **Prepare in Lookup** to fill
   the form without starting it. The equivalent CLI command is shown with `--plan`, which previews the
   requests without sending them.

Opening or changing the plan sends nothing and saves nothing.

### Explain why two copies show different dates

In a Case, open **History** and choose **Explain a registration date, registrar
or nameserver difference**. Pick a field and the retained copies to compare:
Case checkpoints and evidence pins, saved Bulk results, or files you add.
The comparison fits 60 copies, keeping the reference first and reserving a
place for each file with the selected field. Each row shows the name
the values describe, the publication that supplied the value, the values it
passed over and why, and whether its time is an observation or only a receipt. A
date saved without a time is marked as less precise. Two values that might
have been shortened do not establish a match.

A difference is explained only where the copies record the reason. Otherwise the
comparison says that the format left it out. Added files are read locally and
are not saved. The [CLI](cli-workflows.md) runs the same comparison with
`timeline --field`.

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

In Response, open **Case quality before closing** beside the closure form, or
**Case quality before sharing** beside the encrypted handoff. The same private
review is available before report export and at the packet's **Readiness and
limitations** step. It checks the whole saved Case, not just what a recipient
will see. It does not add prompts to the export, authorise sharing or close
the Case.

Review missing or unsupported citations, contrary or unresolved evidence,
open questions, next steps and requests without recorded delivery. Check the
source and time of incomplete or stale pins, publisher validity windows,
newer evidence and comparable changes. A newer observation is not necessarily a
contradiction. For originals, check local files explicitly or use **Check
handoff contents** to see which references have matching bytes in the selected
copy. Unchecked, missing, unreadable and omitted files mean different things.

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
Assessment shows saved evidence beside the conclusion form. In **All tools**,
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
establish accuracy, currentness or delivery. The check saves nothing to your
workspace.

#### Repeat the checks for a whole Case

1. Open **Check the investigation**. Tick up to five observations and choose
   one original above it, then choose **Add selected links**. Repeat for
   other groups, including further groups for the same original. Each of the
   Case's 40 possible pins can have one link. Review what is unsupported or
   unlinked. Remove a link before choosing a different original for that pin.
2. Choose **Check all linked claims**. The checks run in groups of up to five
   and read each needed file body at most once. Review individual results
   and expand their values. Changing the list clears the results.
3. To pass on just those choices, download the encrypted handoff, then choose
   **Download claim links**. This optional separate **unencrypted** JSON file
   contains numbered pin and original references and a checksum binding them
   to the exact encrypted file. It can reveal which entries you linked. It
   contains no Case identifiers, filenames, values, original bytes or results.
   Share it privately. Every new encrypted download requires a new links file.
4. In the temporary review of that exact encrypted handoff, choose **Open
   claim links**. This previews the choices; it does not run them. Review the
   pairs before choosing **Check all linked claims**. A matching checksum
   detects mix-ups but cannot authenticate who chose the links. A wrong
   handoff, changed links, duplicate selection, unsupported version or file
   over 8 KiB is refused in full. The handoff still opens without links.

The version 1 links file uses one-based positions in the complete Case pin and
attachment arrays, not the filtered observation numbers shown on screen.
These choices do not become part of the Case or the package. To make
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

For eight or more matching records, choose a UTC period to narrow the
timeline. **All periods** restores the filtered list. Undated records have a
separate choice. In the Case evidence timeline a repeated snapshot counts
once, at its last recorded observation.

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

Bulk saved views apply filters, list columns, grouping and sort order to the loaded
results without collecting anything. **Columns and terms** explains each column
beside its setting. Choose **Hide empty columns** there to hide Registrar, Created or Mutation when blank across the filtered results, including
other pages. **Not collected** counts as information, not a blank. Choose
**Show all columns** to reset or save the view to reuse your choices.
**Created** is hidden until you choose it or sort by **Creation date**. It shows
the registration date that Lookup would show, as a UTC day with its RDAP or WHOIS
source. Newest comes first; choose **Ascending** for oldest first. A domain with
no supported date shows a dash and stays last in either order.
Hidden columns do not change exports. On wide screens,
scroll inside a long list to keep the column headings and domain in view.
The line under each domain describes source coverage, not registration
confidence. A dashed line means at least one source was limited.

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

---

[Application guide](application-guide.md) · Next: [Prepare a response](application-response.md)
