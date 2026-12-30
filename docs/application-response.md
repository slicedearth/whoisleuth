# Prepare a response guide

[Application guide](application-guide.md)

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

For a new packet, enter at most 20 distinct HTTP or HTTPS URLs, one per
line (up to 40 lines including repeats). If you exceed either limit, reduce
the list before continuing. The preview and export won't silently omit URLs.

The recipient preview flags recognised sharing markings on the prepared
fields and included or explicitly linked claims. **Check selected JSON sharing
metadata**, in the separate original-file preparation, checks up to eight
selected, verified JSON files of up to 1 MiB each. A byte check does not check
sharing metadata, and a metadata check does not clear a file for sharing.

### Follow a fact through a Case

In Observations, open **Collection context for selected checkpoints** and
choose one reference. Follow its exact pin and checkpoint, original collection
choices when available, shortened values and recorded links to claims, decisions,
branches and later reviews. A checkpoint-only branch does not cite the pin.
Withdrawn relationships are labelled; matching text is not a link.

The same trail is available from packet review for selected references. The
ordinary full report includes the saved value; the packet’s selected evidence
lists references, not pin values. Check an earlier copy against its delivery
receipt to establish inclusion or omission. The receipt alone is not an inventory.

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
questions are shown with their reason instead. A Lookup evidence file can
answer only registrar, creation or expiry date, published nameserver, A and
AAAA questions. Use a private saved Lookup for the other fields. Matching Monitor records appear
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

Each follow-up date belongs to the object and the question of the check that set
it. A later check replaces that date only when it covers the same object and the
same question, so answering one question about a page leaves the date of another
in place. When a date is due, the reported object leads to its question. A date
set without a question, or for a question that is no longer open, stays listed
until a later check of the same object that also has no question.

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

To isolate a rule revision, select **Compare rules on one frozen Case**.
Choose a saved baseline or open a dated custom-rule JSON export (up to 2 MiB)
and choose its rule. The file is not imported. Choose one Case export. Read
each condition beside the draft: the observation stays fixed, even when the
two rules reach different results. This mode does not count towards assessment.

Both modes run the current evaluator, not a copy of older software. In blind
replay, reveal a checkpoint to see changes in the capture route, recorded
values and comparable fields. A route is not the underlying publisher. A
previously missing answer that becomes available is not a confirmed change.
Scores from incompatible models or collection contexts stay withheld.
A disabled baseline is labelled and tested as if enabled. If the retained
records cannot identify the same page, read the two predictions separately.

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

A Case holds up to 40 independent reviews and 12 closure records, including
object-level closures. At either limit, adding another record of that kind
stops without replacing an earlier decision. Imports keep local records first.
Remaining slots favour whole-Case decisions and their supporting reviews,
newest first. The preview counts reviews and closures that cannot be added
in the authored-history omissions shown before saving.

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
confirmation, or any material change, means authorising again. **Packet
authorisation status** explains the next step and links to it, and **View full
readiness matrix** shows every check. A packet holds up to 20 evidence pins. If
you select more, the packet stays blocked until you clear some; none are left
out for you. Generating a packet is a local export; WHOISleuth does not send it,
and neither preparing nor exporting a packet or file package records delivery.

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

If a conclusion was wrong or has changed, open **Trace the impact of a
correction** in **Assessment** and choose the claim, or **Trace impact** beside
it. It lists the evidence linked to the claim, the decisions and other claims
that cite that evidence, and each recorded delivery with its correction status.

- Select the packet you kept for a delivery to check whether it held the
  evidence. Its bytes must match the recorded receipt. Without the packet, the
  result is **unknown**.
- A decision that cites the same evidence did not necessarily rely on the
  claim, and the recipient was not necessarily told about it.
- **Prepare a correction** is offered for one eligible delivery at a time. It
  selects that delivery in the correction form. Enter the original statement
  from the packet, not a later Case note. Nothing is sent, closed or changed.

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

---

[Application guide](application-guide.md) · Next: [Keep and recover originals](application-originals.md)
