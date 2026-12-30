# Privacy notice

Last updated: 29 December 2026.

This notice describes the public WHOISleuth deployment. A self-hosted operator
must adapt it when hosting, authentication, enabled providers, retention or
contact routes differ.

WHOISleuth is local-first: ordinary investigation state stays in the current
browser profile, and the server has no general user, Case or workspace database.
Network collection, local retention, export and active review are separate
deliberate actions.

The generated [privacy/data-flow catalogue](docs/privacy-data-flow-catalogue.md)
and [JSON reference](docs/privacy-data-flow-catalogue.json) list the recipients,
retention classes and export boundaries for each capability.

## Find your task

This table is a way into the notice. The sections below cover the limits and
exceptions.

| Task | Sent | Kept |
| --- | --- | --- |
| Run a Lookup or Bulk scan | The name or IP address, to this service and the sources in the plan. Some checks contact the site. | Results can stay in the tab. Saved work stays local. Temporary caches and hosting logs can also apply. |
| Review a link, message or file | Nothing. Links are not opened. | Nothing, until you save a review or its original. |
| Save Cases, Brands or watchlists | Nothing. | In this browser until you delete it, or in the folder you chose for the local application. |
| Schedule monitoring | The list to this deployment for scheduled checks. Configured alerts can notify an external service. | Encrypted at rest but shared with everyone signed in to this deployment. Backups can outlast deletion. |
| Use optional Lookup intelligence | The registrable domain, to each selected provider. | By the provider, under its own terms. |
| Prepare a report or evidence package | Nothing. You choose whether to send it. | In the files you download. |
| Use the CLI | Networked commands contact their sources from your machine. Offline commands send nothing. | In the files you choose to write. |
| Back up or restore | Nothing. | In the backup file, and in the workspace you restore into. |
| Contact the project | A verification token and contact category. Your message goes only in the email you send. | Not kept by WHOISleuth. |

## Practical summary

1. **What leaves the device?** Only a deliberately started network-capable
   operation sends its declared bounded target or evidence fields to the hosted
   service, public source, target service or explicitly selected provider.
2. **What stays in the browser?** Deliberately retained Cases, profiles,
   watchlists and other workspace records stay in the current browser profile.
3. **What can be hosted?** Ordinary workspace data is not hosted. Optional
   scheduled monitoring stores only its documented compact
   application-encrypted projection and bounded object metadata when configured.
4. **How long is data retained?** Transient processing ends with the request or
   bounded cache lifetime. Browser data remains until removed or site data is
   cleared. Downloaded and CLI files remain until the operator deletes them.
5. **What is automatic?** WHOISleuth does not automatically submit reports,
   contact recipients, acquire domains, apply defensive controls or change
   external infrastructure.

Missing, blocked, stale, malformed, partial, unavailable or unsupported evidence
never becomes absence, safety, ownership, control, intent or remediation.

## Information processed

Normal page and asset requests reach the website host. The browser framework
also checks a same-origin application-version file when the page regains focus
or becomes visible. Periodic version polling is disabled. These checks include
ordinary connection metadata and any eligible first-party session cookie, but
no target or workspace payload. The document's no-referrer policy omits its
page URL, including investigation query parameters, from outgoing referrers.
Version checks do not collect evidence or submit saved investigations.

Depending on the selected operation, WHOISleuth can process:

- a domain, hostname, IP address, ASN, nameserver, certificate-search term or
  other explicit technical target;
- public registry and registrar RDAP, WHOIS, DNS, routing, HTTP, TLS,
  certificate, security.txt and provider evidence;
- registry-published contact names, organisations, addresses, email addresses
  and telephone numbers where the source exposes them;
- analyst-supplied Brand Profiles, watchlists, Cases, classifications, exact
  incident links, notes, assertions, response actions, desired state and review
  decisions;
- imported evidence files and their bounded provenance;
- authentication and operation-control metadata; and
- local output files selected by the operator.

Many registration sources redact personal contact fields. WHOISleuth relays or
normalises what the selected source publishes; it does not build a separate
registrant database.

The public demo is a fictional example. It uses fixed evidence on reserved domains and
does not query a live target or write protected workspace data.
The walkthrough keeps your progress, the Case status you choose and any note you
type in this tab's storage. They survive a reload and are not sent anywhere.
Choosing **Reset demo** or closing the tab removes them, and opening another
example clears the note. **Export demo case report** downloads them with the
fictional evidence and the export time, and the report says which parts you entered.
The separate Case-form practice keeps edits and unfinished forms only in page memory.
Restarting, reloading or leaving discards them; it does not open the saved-work
database, export practice files or expose collection and reporting controls.
Its optional draft comparison generates and validates two fictional packets in
memory, without authorising, downloading, delivering or importing them. Closing
or clearing the comparison or leaving its practice step discards the pair;
ordinary practice edits remain separate.
The optional decorative source-map cover reduces only the selected fictional
map to numeric geometry in page memory. It has no labels, export or saved state
and clears on replacement, stage change or reset. It is not anonymisation.

An explicit mail posture review can query the initial SPF record and up to
ten more DNS TXT records for reachable include or redirect names. Those
names are disclosed to the resolver. This is not a sender verification.

## Standalone local application

The optional local application stores saved collections, recovery drafts and
retained original files in the explicitly selected filesystem workspace, not
IndexedDB. The workspace is plaintext at rest; protect it with operating-system
access controls and disk encryption. Encrypted portable backups remain separate.
The browser exchanges saved data only with its authenticated loopback process.
The selected folder is displayed locally and is not included in exports.
Its format information comes from validation at application launch; displaying
it performs no new filesystem inspection and does not observe other-process locks.
An optional temporary restart shortlist holds only explicitly added folder
references in page memory. Supplied paths remain hidden until revealed, are not
inserted into commands, and are excluded from print and exports. No folder is
scanned, inspected, opened or switched by the shortlist. Removing an entry
discards that reference only. Clear, opt-out, panel closure, navigation and reload
discard all entries and unfinished inputs; inactive-folder format and lock state
remain unverified.

Appearance preferences and tab state remain browser-local. Clearing site data
or signing out does not delete the filesystem workspace. Stop every application
instance using the folder before copying, moving or deleting it. Unsupported
future workspace formats are preserved without writing. Browser-workspace
switching, browser-quota controls and in-place workspace encryption are not
available in this mode.

The private launch link grants a local session; do not share it. Starting the
application makes no collection request. Explicit collection runs from this
machine under the existing request policy; `--offline` disables collection.

## Browser-local processing

The Lookup comparison shelf keeps selected facts in page memory for the
current result. Reviewing the shelf shows selected values. Presentation mode
conceals values and sources until you reveal them. Changing presentation
layouts, stepping between facts or leaving the tab hides them again.
Leaving presentation mode shows the full result again. Neither feature
sends the selection anywhere or redacts saved files, exports or the rest of
your screen.

The default workspace and unencrypted named workspaces store bounded
collections in IndexedDB as plaintext JSON. These include Cases, Brand Profiles, watchlists, shortlist
entries, campaigns, certificate-search history, custom rules, retained
relationship observations, saved Bulk sessions, website snapshots,
investigation templates, Bulk review state and saved List column choices, saved Case views and Analyst Review Item state. They
are visible to anyone able to use the browser profile.

Saved Case, Bulk and watchlist evidence can retain page and favicon collection
outcomes, not response bodies. Incomplete checks do not replace usable watchlist
baselines or establish signal removal. Historical records without these
outcomes remain readable with unknown collection quality.

Saved Bulk rows and watchlists record whether RDAP, WHOIS or a live DNS answer
supplied the registrar, nameservers, registration dates and privacy status.
Watchlist baselines can retain the last comparable value from up to two named
sources per field, including across incomplete checks. These values are included
in watchlist exports, workspace backups and deliberately scheduled watchlists.
Keeping them makes no additional requests.
Each watchlist member can also keep the time of its own last check. If a Bulk
response gives no overall time, the saved row keeps the time this browser
received it, marked as a receipt time. Local storage, watchlist and Bulk
exports, and workspace backups include these details. Bulk review manifests and
indicator files leave a receipt time out. A deliberately scheduled watchlist
leaves out each domain's receipt time and its mark. It still sends the time of
the list's latest check and the check times in its history, and these can be the
times at which this browser received a Bulk response.
In older records these details stay unknown and are never filled in.

Watchlists also keep each recorded change until you mark it as reviewed or
remove its domain or list, even after the check that found it leaves the recent
history. A kept change holds the field, its RDAP, WHOIS or DNS source, the
earlier value, up to four later values with the time that domain was checked,
and a count. The list also records when each Brand's changes were last reviewed.
For reviewed changes and for values that were left out, it keeps their number
and short codes calculated from them, so that another copy of the list can be
compared without bringing them back. A changed risk score also keeps the version
of the risk model that gave it. The recent history keeps that version too, and a
deliberately scheduled watchlist includes it. Older records do not name a
version, and none is filled in.
This detail can include page titles, registrar names, nameservers and dates. It
is included in full watchlist exports and workspace backups. Keeping it makes no
additional requests. Watchlists are saved, exported and backed up in a compact
form that needs WHOISleuth to open. This is not encryption: anyone who has the
file can read it.

“Export without check history” keeps the list names, members, latest and
comparison values and Brand context. It replaces earlier checks and changes
awaiting review with counts. The file is not encrypted. A full export or backup
still includes the history.

A watch reason can also hold up to six fixed conditions, such as no mail server
or the same registrar. Each keeps the time of the check that confirmed it and,
for a registrar or nameservers, the value and source at that time. They stay in
the browser workspace, its exports and its backups. Comparing them with saved
checks makes no requests.

Brand candidate review retains bounded source names/revisions, full observed
hostnames, source-reported intervals, local first-retention times, matching
Brand/rule reasons and coverage gaps. Watchlists can retain candidate-only
domains without a Lookup result, scan history or evidence baseline. Per-domain,
per-Brand priorities, reasons and optional review dates remain local; they do
not schedule collection. Scoped exceptions retain exact domain/rule scope,
purpose, reason, expiry, reviewed-material digest and up to eight prior
revisions. Expiry or materially changed evidence returns candidates to review.
These sensitive fields are included in deliberate Brand, Watchlist and workspace
exports. Hosted monitoring requests omit candidate/context metadata and local
password-form attribution. Restoring a hosted list preserves local contexts.

Lookalike calibration in Discover keeps the selected candidates and labels in
page memory. A deliberate dataset download contains only file-local sample
IDs, mutation families and chosen dispositions. Domains, Brand and Case
identifiers, notes and unlabelled candidates are not included. Neither
previewing nor downloading runs a Lookup or saves a decision.

A selected Zeek DNS excerpt is read in the browser's local replay worker, for
the observed hostname in an explicitly opened Lookup replay. Only matching
timestamps, query types, response codes, answer counts and truncation flags
reach the preview. Raw answer values, client and resolver addresses, connection
identifiers and other log fields are not shown or retained. There is no export,
Case import, upload or source request for this preview.

In a Case's **Response** section, the private DNS exposure replay reads one
selected Zeek DNS excerpt the same way, for an explicitly chosen cohort of up
to 20 exact hostnames and a required time window. The derived result holds
only per-hostname row counts, times, question types, response codes, answer
presence, truncation flags and sensor names seen on those cohort rows. For the
rest of the excerpt only row counts are kept. Client identifiers, addresses,
ports, connection identifiers, answer values, unrelated rows and their sensor
names and times are dropped, and the file is not retained. The result enters a containment
rehearsal only when you select it, and a download contains only that result.

Domain-feed file import processes a selected plain-domain file locally, without
uploading it or querying its domains. Only deliberately retained candidates,
match reasons, source labels and file digests enter the existing Brand or
Watchlist records. File publication time and local import time do not establish
when an individual domain was registered or observed. The original file, its
filename and its path are not retained by this import.

Brand feed campaigns retain literal positive and negative keywords, review
windows, pause/expiry settings, default priority and immutable rule revisions in
the Brand Profile. Candidate previews remain transient until explicitly saved.
Campaign identity, revision and priority remain browser-local when querying the
optional feed service.

Lesson-based template revisions retain authored guidance, applicability, reason,
source-template identity and content hashes of the source template and selected
lesson. They do not copy the Case identity or note text automatically. These
fields are included in template, manual-playbook and workspace exports; hashes
can correlate the same lesson across exports and are not anonymisation.

Retained files require a separate explicit save. Selected originals are stored
unchanged in the current workspace, using its encryption when enabled. Case
references include filenames, declared sources and observation times, retention
times, byte counts and digests; filesystem paths are not stored. Originals can
contain sensitive content that ordinary Case metadata excludes. Public and
trusted CLI Case packs exclude these references. JSON backups contain references
only, not original bytes. Removing a reference deletes its bytes only when no
other Case in the workspace references them. An explicit restore checks a selected
copy's size and SHA-256 and saves matching bytes only where they are missing. It
adds no reference or new provenance. No file is uploaded automatically.

Saved-work infrastructure inventory and source-linked history are disposable
views of the current workspace's bounded retained records. Filters, selections
and relationship inspection remain in memory; viewing them makes no collection
request, creates no parallel evidence store and does not enrol monitoring.

Deliberately imported source-qualified infrastructure snapshots are retained as
bounded Case evidence pins, not a new collection. They can include exact
selected hostnames, DNS queried names and record owners, independent source
identities and times, certificate names and wildcard patterns, and separately
labelled provider/routing roles. Source descriptions are supplied provenance,
not authenticated identities. Snapshot review and comparison stay local; exact
Case/workspace backups and deliberate snapshot exports can disclose those
fields. Source references exclude URL queries, fragments and credentials.
Selecting hosts for a one-use Bulk handoff does not collect evidence, recursively
expand targets, change a watchlist or enrol monitoring. Historical absence of
these fields stays unknown; failed or incomplete snapshots do not replace
stronger retained baselines or establish disappearance.

Brand domain-exclusion previews use entered examples and optionally selected
Case domains already retained in the current workspace. Inputs and preview
results stay in page memory. Discover's excluded-candidate disclosure reuses its
existing transient candidate set; neither view collects or saves new evidence.
When you continue to Bulk, Lookalikes and Name ideas can include excluded names
as local coverage context, not as collection targets. Other Discover handoffs
transfer only selected candidates.

Image comparison and region editing run in page memory. Explicitly retained
edits are separate PNG files with their own digests, source-file fingerprints
and region instructions. They keep the source observation time; originals are
not overwritten. Unsaved image edits are not recovery drafts. Removing a source
can leave its derivative and fingerprint without the original bytes.
Changed-pixel results and comparison exclusions stay in page memory. Exclusions
do not redact files. Comparing another capture does not save or import it.

Retained plain-text comparison verifies the selected originals and compares
bounded word sequences in a local worker. Original-byte digests, counts and
matched excerpts stay in page memory; no file is fetched, uploaded or rewritten.
Printing an ordinary Case report uses the exact prepared audience/options
projection. The operating system handles the print or PDF destination.
An optional analyst-only disclosure comparison prepares the ordinary report
and recipient packet in page memory. It may show private values absent from
the recipient projection; notes enter the internal side only when selected.
The comparison is excluded from printing and every recipient export and is
cleared on close, packet refresh, source/options changes, section changes or navigation.
Recipient reading modes use only the actual packet and do not change its bytes.
The recipient review checks structured sharing metadata in the prepared fields
and in retained claims explicitly linked to selected pins or included as
contradictions. A separate deliberate check reads up to eight selected,
verified JSON originals of up to 1 MiB each and displays recognised markings
and counts of potentially sensitive field names, not those fields' values.
The check stays in page memory and does not save, upload, redact or clear
anything for sharing.
Dashboard saved-file review reads a selected, bounded JSON, ZIP or encrypted
package in the tab. Selection identifies its format without unlocking,
importing, uploading or starting collection. Opening it hands the file to the
appropriate local review. A Case export can be searched without importing it,
or previewed and merged into the current workspace only after confirmation.
A response packet can be checked against saved delivery receipts locally;
matching a receipt is not proof of delivery. Backups and encrypted packages
open in their own reviews. Unlocking a protected copy does not import it.
Pinned checkpoint references and the bounded Console navigation trail
remain in tab memory. They contain exact Case/checkpoint or retained-infrastructure
identifiers, display labels, section choices, search/filter text and view positions,
not duplicate evidence. Opening an infrastructure source pin keeps only its
exact reference in tab memory. These navigation links use a tab reference
number, not a pin identifier or saved query. They clear on lock, sign-out, workspace
replacement or leaving the Console and are not included in backups or exports.

Unlike navigation references, the Investigation panel can hold up to six
kept Lookup results, selected Bulk rows, collected values, working notes and
a brief in this tab’s memory. Switching workspaces or leaving the Console
clears the panel. Its contents are not part of a workspace backup. Copying
puts text on the clipboard. Sending an item to a Case opens it for review
without saving a note.

Unfinished Case response forms are saved automatically as bounded recovery
drafts in the selected workspace. They remain separate from submitted Case
records, use the workspace's encryption when enabled, and are excluded from
portable backups, exports and legacy rollback copies. Drafts remain until
submitted, explicitly discarded, or removed with their Case or workspace.
The optional Case draft inventory reads existing copies and Case references after
you select Read saved drafts, then refreshes when those collections change while
the inventory is open. Unconfirmed-write notices use metadata from currently open
forms in page memory, without persisting another copy or adding export data.
Do not enter credentials into analyst forms. Storage health reads the browser's
site-wide estimates; a persistence request happens only when selected and does
not create a backup. Backup preparation is remembered only during that visit;
the app cannot confirm that a file was kept or restored.

Saved review positions retain an optional private question, filters, search text,
selected Review Item and Case references, unfinished review forms and save time.
A baseline retains subject identities, material fingerprints, source identities
and completeness from the explicitly saved, admitted filtered view, not source payloads.
These fields stay in the current workspace,
using its encryption when enabled. Saving is explicit; later navigation does
not update that checkpoint. Positions are excluded from backups, exports and
legacy rollback copies. Resume re-evaluates current records without collection
or submission. Discarding a position removes its question, baseline and saved review-form copies;
Cases and currently open forms are unchanged.

Favourites in this tab retain only exact Case/section or canonical navigation
references in document memory. They are not stored, uploaded or exported and
clear on document replacement, lock, sign-out or leaving the Console.
Optional Case covers reuse retained titles, scope and review recording times
without changing records. The workspace marker preview stays in document memory,
clears on reload or workspace identity change, and conveys no protection or risk.
The optional temporary Caseboard keeps ordered exact pin/assertion/note references,
content fingerprints, authored text and reasoning links only in page memory.
It resolves current retained content without keeping an earlier source copy.
It uses the unsaved-work leave guard, not recovery storage; accepted closing,
clearing or departure discards it. It is excluded from printing and all exports.

Tab-scoped dictionaries, candidate handoffs, guided-investigation progress and
similar transient state use bounded memory or `sessionStorage`. The one-use
candidate handoff uses a random token and is removed when accepted. Bulk keeps
the admitted handoff and its results in tab memory when returning from Lookup.
Returning does not collect again or save a session. **Save to shortlist** in
Discover writes only the explicitly selected domain names as unscanned entries,
without replacing existing evidence. Appearance
preferences (colour, reading density, decorative effects and terminal-style headers) can use `localStorage`. These records are not uploaded merely because
they exist.

Named workspaces use separate IndexedDB databases and a local directory of
random identifiers, names and timestamps. They share the browser profile and
storage quota; names alone do not provide access control. The default
workspace keeps existing data unchanged. Each tab selects its workspace in
`sessionStorage`; guide progress, candidate handoffs and named-workspace Brand
preferences are scoped to that selection. Appearance stays browser-wide.
Backups and imports use the explicitly selected workspace, excluding the
directory and tab state. Deleting an inactive named workspace removes its saved
collections, not other workspaces or downloaded files. Clearing site data
removes all workspaces.

Optional encrypted named workspaces protect saved collection values and record
identifiers using AES-256-GCM and keyed collection integrity checks. A
passphrase-derived key is held only in the unlocked document, never stored or
sent. Reloading, locking or leaving the Console requires another unlock;
another tab unlocks independently. Guide progress, candidate handoffs and Brand
selection stay in memory in an encrypted workspace, not session storage.
Names, collection counts, sizes and timestamps remain visible. Encryption does
not protect an unlocked page, a compromised device, weak passphrases, deletion
or rollback to an older valid database. There is no passphrase reset. An
encrypted replacement copies saved collections, recovery drafts and referenced
original files into a new workspace with a separately chosen passphrase. It
verifies records and available original bytes without changing the source;
missing files and changed records prevent a complete verification. The original
unencrypted data remains until explicitly deleted; an encrypted original still
accepts its old passphrase. This copy is not an independent backup.

Optional idle locking is off by default. Its minute setting stays in
workspace-scoped session storage for this tab; it contains no investigation
data. Locking reloads the page, keeping saved encrypted drafts but discarding
other unsaved page state. Cancelling a leave-page prompt keeps the tab unlocked.
Suspended browser execution can delay an automatic lock until execution resumes.

Selected Case context uses only page memory and the existing local Case store.
The selection clears on reload or sign-out and does not initiate collection.

Saved Bulk rows and deliberately retained relationships can include bounded
contributing-source identities, states and observation times, not raw responses.
Older records remain readable with missing provenance marked unknown.

Public documentation search runs in memory over public text. Its search terms
are not saved, added to URLs or sent to a search service. This is separate from
shareable CLI catalogue filters and saved-work search.

The browser can derive searches, filters, timelines, relationship views,
posture comparisons, evidence-gap queues and response preflight from retained
records without another request. Derived views do not create evidence, prove a
target state or silently mark an item reviewed.

Retained change review can deliberately download selected rows from one displayed
comparison as plain text. Selected normalised values and labels may be private;
the file also includes source states, separate clocks, limitations and omission
counts, not unselected values or owning records. Missing endpoint and algorithm
references remain unavailable. Selection is held only in page memory, cleared
when the displayed comparison changes or the page is left, and revalidated
against current displayed details before download. No collection, upload or new
saved evidence is created; the file is not an original-evidence package.
Downloading does not reread the latest saved state. Reload the page
to include changes made elsewhere.

Creating or refreshing a Case is deliberate. A Case can retain
the exact normalised submitted hostname and the DNS, TLS and web observation
hostname on a new evidence snapshot, analyst
decision confidence and its basis, and a response route's observation and
review times. Pins and sightings with unknown observation times retain null;
saving them does not create a source observation time.
Selected DNS pins can retain separate IPv4 and IPv6 resolver outcomes and their
source observation times, without additional queries.

The separate resolver-comparison action is available only where the deployment
operator enables it; its panel in DNS evidence states whether it is available.
When enabled and deliberately started, it sends the selected hostname and A/AAAA
questions to two explicitly selected HTTPS resolvers. It makes at most four
requests, without retries, target connections or automatic retention, and does
not replace the original Lookup. Each provider can observe the runtime's source
address and apply its own retention policy. Google queries explicitly suppress
EDNS Client Subnet forwarding. Provider-reported DNSSEC flags are not local
cryptographic validation; negative answers and failed queries remain distinct.

**Read certificate history** in Lookup's Registration history sends the
registrable domain to the certificate-search service as one search term, only
when selected, through the same bounded endpoint and deployment control as
Discover's certificate search. It keeps the domain's earliest and latest logged
dates and certificate count in page memory, does not record certificate-search
history and does not change the Lookup.

The separate web archive history action is likewise available only where the
deployment operator enables it; its panel in Relationships and history states
whether it is available. When deliberately started, it sends the registrable
domain to the Internet Archive's Wayback Machine capture index in two requests,
for the earliest and latest homepage captures, without retries or automatic
retention, and does not replace the original Lookup. It returns capture times and
the HTTP status the archive recorded, never archived page content. The archive can
observe the runtime's source address; its terms of use and privacy policy apply.
The local CLI `archive-history` command sends the same two requests from this
machine. Opening a capture link visits the archive directly from your browser.

The optional local `peeringdb-context` command sends one explicitly selected ASN
to PeeringDB after a permitted-use acknowledgement. It requests only minimal
network and policy fields, not contacts, and creates no cache or export file.
The provider receives the ASN and this machine's source address. Its terms and
privacy policy apply; the command does not authorise redistribution. Ordinary
Lookup, Bulk, monitoring and the hosted application do not invoke the client.

Saved recheck questions retain an analyst-entered hostname, comparison conditions
and optional baseline reference. Answers retain the question context as reviewed.
These remain browser-local until exported and are excluded from public Case
packs with other analyst assertions and independent review records.
Individual source refreshes keep minimised facts in page memory, separate from
the original Lookup. Explicitly selected facts can be saved through the same
Case checkpoint controls or downloaded in a readable comparison. Raw source
payloads and contacts are not retained by the refresh review; leaving or
reloading Lookup clears its transient history.
Provider evidence requests retain the original submitted-packet digest, request
summary, optional deadline, preparation notes and selected pin identities.
Amendments link to those request events without rewriting the original packet.
These records stay browser-local until exported; public Case packs exclude them.
Newly recorded packet deliveries can also retain the prepared packet's version,
digest, recipient and exact response-object scope. The pin delivery review reads
only the packet copies you select; it keeps matched digests and pin IDs in page
memory, without storing copies, changing a receipt or contacting a recipient.
A correction or withdrawal
draft references one such receipt, its changed assertion, reason and selected
evidence. Historical digest-only records acquire no fabricated receipt. Full
local exports preserve the relationship. Trusted Case packs omit the correction
content and delivery receipt; public packs exclude actions. A redacted copy
cannot authorise an exact-recipient correction. Neither drafting nor export
sends a request or changes the original delivery record.
Analyst-declared evidence relationships retain pin identities, their basis and
any withdrawal reason. Matching source labels, checkpoints and imported-content
identities are displayed without assuming independent corroboration. Case files
and reports retain the declarations; public Case packs exclude them.
Managed indicator revisions are selected files, not a browser-local collection.
They contain domain identities, minimised original observations, review notes,
expiry and withdrawal records. Previewing or revising them makes no requests;
only deliberate downloads create output files. STIX and MISP exports are not
submitted or applied automatically. Content digests do not authenticate authors.

STIX imports retain supported whole-object TLP markings and exclude claims whose
markings cannot be represented. Marked context does not supply retained
publisher names or observation times. MISP false-positive sightings are
preview-only. An expiration sighting's future time is kept with the imported
claim as its stated expiry; sighting identifiers, organisations and free-text
sources are not saved, and free-text sources are not shown.
Withdrawal review matches the selected file's record identifiers against
retained assertions and reads selected packet copies locally. It does not save
the copies, modify Case records, or contact a recipient.

Current Case schema 24 is written for new saves. It can also keep the validity
window a STIX publisher stated for an imported Indicator. Exact public v1 Case
schema 12 and earlier v2 schemas 13–23 remain readable and migrate directly; migrated
fields can remain null, unknown or blank because WHOISleuth does not reconstruct
them from weaker evidence.
Case report v16 JSON and Markdown do not add the snapshot hostname.
Optional per-sighting encounter/capture context records a fixed channel and
device class, a declared two-letter country code, whether a reviewed path was
supplied, and an optional local capture-file reference. These are declarations,
not verified location or distribution; they contain no exact link or precise
location. Missing historical context stays unknown. Full private Case exports
and workspace backups retain it; ordinary reports and trusted/public Case packs
exclude it. Removing a capture file leaves an explicitly unavailable reference,
not an invented replacement or proof that its bytes remain available.
Explicitly selected evidence pins can include their own observation hostname
in response packets; this remains distinct from the Case's registration domain.
A selected Lookup checkpoint can also retain a certificate's validity start, but
only together with that certificate's expiry and SHA-256 from the same Lookup
TLS observation. The certificate inbox and Case calendar use the three facts
locally to compute a recheck date; nothing is requested or sent.

A Case can also retain controlled classifications and exact HTTP(S) incident
links as browser-local Case metadata. Exact links can contain public paths,
queries and fragments, so they can be sensitive even when embedded credentials
are rejected. They remain local until the analyst opens, exports or otherwise
shares them.

Separate incident Cases can share a domain while retaining their own IDs,
titles and decisions. Titles are analyst-entered text: ordinary Case exports,
reports, workspace archives and internal CLI packs retain them. Trusted and
public CLI packs exclude them. Reusing a selected observation copies only that
evidence with its original timestamps, not the source Case's notes or decisions.

Review copies are ordinary full Case exports, not redacted or encrypted.
Returned-file previews stay in page memory. Adding selected notes, pins,
decisions or assertions saves them locally with their original record times,
plus a handoff entry containing the file digest and selected-record-key digest.
No upload occurs; file identity does not authenticate the reviewer. Existing
conflicts, response authorisations and unselected records are not imported.
Read-only comparison of two deliberately selected Case exports or two response
packets also stays in page memory. The full private copies, file digests and
selected-value views are not saved, uploaded or added to recipient attachments. Replacing a file,
clearing or closing the comparison, or leaving the Case releases those temporary
references. Saved work is not used as an implicit comparison baseline.
Optional delivery comparison checks both selected packets against their local
receipts in memory; it does not notify recipients or verify external delivery.
The DNS-abuse escalation worksheet uses a matching receipt, selected packet and
selected root registry edition in page memory. The edition and the manual checks
are not saved, uploaded or exported. It neither changes the Case nor sends a
report; opening a publisher or guidance link is separate external navigation.

Brand Profiles can retain official-channel URLs and handles, rights owners,
registration identifiers, jurisdictions, source URLs and review notes. These
records can be sensitive and remain browser-local until deliberately exported.
Saved settings reviews also retain source times, completeness, the profile
identifier and a digest of its collection settings. They do not retain raw
DNS or registry responses.
An opted-in inherited-DMARC review can show typed policy-owner, discovery and
observation-time context in page memory. That structured context is excluded
from saved settings observations, Case snapshots and portable CLI output;
historical missing context is not reconstructed.

Public CLI Case packs exclude Brand Profile references, actions, observed-effect
reviews and closure records. Every audience, including public, retains domain
evidence, Case, pin and decision identifiers, tags, decision summaries and
rationale. These fields can contain analyst context; review them before sharing.
Trusted and internal packs and ordinary Case or workspace exports can contain
additional analyst records and exact investigated hostnames.

Failed local reads, quota errors, partial collections and unsupported versions
remain explicit. They do not become empty collections or evidence of absence.
Clearing site data removes the browser workspace, including retained Case
hostname history.

## Hosted collection

Inherited DMARC and direct parent delegation are off by default. A separate
settings-review checkbox or CLI `--include-inherited-dns` sends up to 32 additional
TXT questions within ten seconds for ancestor policies, reporting-destination
boundaries and authorisation, plus one parent NS question and A/AAAA discovery for at most
two parent servers to the resolver. Each selected parent receives one
registration-domain NS question over pinned public-address DNS/TCP. No mail is
sent. Results retain queried owners, source times and normalised policy or
referral values, not reporting addresses. The checkbox is not saved; ordinary
Lookup, Bulk and monitoring do not enable these requests.

Single and Bulk lookups send the selected target and requested mode to the
WHOISleuth deployment. The server performs only the declared bounded requests
to relevant public sources and target services. It returns a bounded response
and does not write ordinary investigation results to a server-side workspace.
Deep Lookup may stream source-state summaries before its final response. These
updates make no additional requests and are not saved as partial evidence.

Selected registration bootstrap and public registration responses can remain
briefly in server memory to reduce duplicate upstream requests. Optional
security.txt and external intelligence results are not retained as a hosted
investigation record. Hosting, edge and function providers can retain ordinary
request or function-log metadata under their own configured policies.

When you open Lookup from the Dashboard with a URL, only the hostname and
selected depth go into the destination address. The original path, query and
fragment are not included.

Bulk and multi-target Lookup process pasted URLs in your browser. Only the
hostname passes from Lookup to Bulk. Bulk scans and saves the registrable
domain, not the URL path, query or fragment. URLs with credentials, IP
addresses or single-label hosts are rejected before collection. Put each
URL on its own line or quote its CSV field.

By default, for a URL pasted into Lookup, the browser sends only its full hostname for
collection, without the port, path, query or fragment. Credential-bearing URLs
are rejected. Deliberate retention of an exact Incident URL in a Case remains
separate from that collection request.

Case types, incident links and investigation context are structured local fields.
Manually reviewed response actions can bind up to 20 exact typed objects. Each
event retains its immutable scope; partial provider outcomes require a selected
affected subset. Evidence pins, saved comparison questions, independent reviews
and object closures can retain the same exact object identity. Missing historical
bindings remain unknown. An unavailable observation is not removal, and dispute
or restoration does not establish malicious recurrence or report causation.
Technical state-change outcomes require complete baseline/current evidence for
the exact same object under comparable conditions. Procedural disputes and
warnings retain source attribution separately. Already-retained historical
identities remain usable after incident-link edits; replacement URLs do not
inherit their histories.
Object closure leaves other objects and the Case unchanged. No action submits a
report or triggers collection. Exact identifiers can contain sensitive paths,
queries or fragments: review them before saving or sharing. Public Case packs
remove pin object scopes and infrastructure observations with other private
response records; trusted/internal packs and ordinary backups retain them.
Public CLI Case packs retain the types but exclude incident URLs and the private
objective; trusted/internal packs and ordinary backups retain those details.
Migrated historical tags and assertions remain preserved as original text.

Explicit **selected URL** collection in Deep Lookup sends the path and query
in a request body to the application server, then to the website and its
followed redirects. Fragments are not sent. CLI `--deep --exact-url` makes the
same deliberate selection. Retained HTTP provenance omits queries, but paths
and page-derived text may contain sensitive information. Compact Case facts
and website snapshots retain the selection mode, not the URL path or query;
they cannot establish a same-page temporal comparison.

Registration queries use the registrable domain. Deep DNS, TLS and web probes
use the selected hostname; registration-delegation checks retain their own domain.
Fast, compact, Bulk and monitoring collection scope is unchanged.

RDAP follows current IANA bootstrap discovery even when a retained catalogue
records no service. A newly published endpoint may receive the selected
registration query within existing request budgets. WHOIS access restrictions
remain enforced; missing discovery is not evidence of domain absence.

Deep collection can disclose the target or related bounded query to the
applicable registry or registrar, public DNS resolver, nameserver, HTTP origin,
TLS endpoint, certificate-search service, security.txt endpoint or selected
public-address registration service. Each recipient can observe the source
network address and apply its own logging, rate limits and retention.

Homepage HTML is processed transiently within the [request-policy limits](https://www.whoisleuth.com/request-policy).
Raw HTML is not added to browser-local records or ordinary evidence exports.
Static form review retains form ordinals, fixed input-purpose counts and declared
destination origins, including enabled submitter overrides. Field names, IDs,
values, labels, destination paths, queries and fragments are excluded. A nullable
password-form destination summary can enter saved evidence and Risk calibration;
unresolved associations remain unknown. No form is filled or submitted.
Capture and analysis limits are disclosed as incomplete evidence, not absence.

Deep domain collection can query A, AAAA, CAA and MX once through one selected
public address per nameserver, retaining at most sixteen normalised values
for each record type. Direct-authority results stay separately attributed.
Authoritative registration publications take priority; positive authoritative
DNS delegation can support registered status when those publications are
inconclusive. Missing DNS never establishes availability.

Supporting sources remain separately attributed. Non-authoritative DNS, website, certificate,
provider and analyst evidence cannot independently decide domain registration,
ownership, control, safety, activity, intent or maliciousness.

## Optional providers and hosted monitoring

Optional external intelligence adapters are disabled unless configured and
explicitly selected. Depending on that selection, the canonical registrable
domain can be sent to the configured search-only URLscan, URLhaus or ThreatFox
adapter. These integrations do not submit a URL, sample, scan or report. URLscan
results are limited to scans marked public. The bounded response is parsed, but
the finding fields of unlisted, private or unmarked scans the configured account
can see are not used, displayed, logged or retained. A provider miss, failure or quota response is not
evidence of safety.

Optional domain-feed search is disabled until an operator configures the
separate feed service. An explicit search sends only selected feed identifiers,
exact hostnames and literal positive/negative search terms through the authenticated application
backend to that service. It does not send the Brand Profile, Case, browser
workspace or session cookie to the service. Connection credentials remain
server-side. The service retains public feed snapshots and metadata, not search
queries; its hosting or tunnel operator may apply separate request logging.
Explicit history review also sends a source cursor with an epoch, edition range,
last reviewed hostname and rule digest. The service retains up to eight edition
metadata records per source, previous membership within its storage budget and
64 timestamped refresh outcomes. Missing membership is reported as a gap.
Cursor downloads contain the source cursor, not Brand identity or Case data.
Feed refreshes contact only the selected catalogue sources, without sharing
analyst search terms. Disabling the connection does not delete its cache;
deletion is a separate operator action. Feed membership and a missing match
are not verdicts about a domain.

The historical SSLBL archive is matched locally. No refresh contacts SSLBL
and Lookup does not send it a target or certificate. Opening a matching-record
link in an older result is deliberate navigation to that provider.

Registrar standing is matched locally using only the numeric IANA ID already
present in registration evidence. Lookup makes no additional IANA or ICANN
request for it.

The registration authority panel can read up to two explicitly selected
editions of a TLD registry, agreement, bulk-transfer notice, aggregate TLD report
or permitted zone extract
in local browser workers. It shows only the selected TLD, registrar pair or exact
delegation, along with each file digest and date if known. The original bytes
are not returned to the page.
It does not request a publisher response, accept credentials, upload the file or
save it in a Lookup or Case. Publisher links are ordinary deliberate navigation;
the delegation link contains the TLD, not the looked-up domain.

The selected SVG preview parses one local file as inert text and does not render
the artwork, follow references or retain exact URL paths, queries or fragments.
Its selected bytes and review are not uploaded, stored or exported. Searching a
selected ordinary Case export prepares an isolated in-memory index. The selected
file is not merged with the workspace, and its record IDs are not used as links
to records in the workspace. Closing either review discards its selection.

An optional hosted source-edition worker contacts fixed public
known-exploited vulnerability, registrar-standing and infrastructure publishers independently
of lookups. Its site store contains bounded public projections, digests and
controls. Registrar and infrastructure candidates require operator review. Authenticated
production Deep domain Lookup reads fixed edition keys, not target-derived
keys. Neither the store nor those publishers receive targets, certificates,
Cases, sessions or workspaces from this feature. The campaign's optional
hosted-edition action sends a signed-in request to the same site without a
campaign ID or target; the server reads one fixed active range edition.
Explicitly selected CLI Lookup editions and campaign range files are read
locally, never uploaded. The browser selection is not saved.
The explicit CLI `sources sync` command checks only fixed public publishers.
It stores the selected public candidate or cache and its check metadata in one
operator-selected file. It does not send that file, any investigation data or
credentials. Normal Lookup does not refresh the file or install a schedule.

Optional scheduled monitoring is disabled by default. When configured, the
worker retains only the bounded application-encrypted compact watchlist
projection, including each member's check time, source-labelled registration
baselines, the changes that still await a review, the number of reviewed ones
and short codes for them, when they were last reviewed, and ordinary storage
metadata needed to operate it. The encrypted history can also keep the number
of domains with a limited page or favicon comparison for each check. Missing
counts are not inferred. This adds no website requests. The configured store
(the hosting platform's Blob store or a private SQLite file on a self-hosted
Node installation) receives ciphertext, not the browser workspace
or an embedded key. The configured worker runtime receives the encryption key
through its deployment environment, so an operator or hosting runtime with
environment access can decrypt the state while configured. Anyone signed in
to the same deployment can view and manage the hosted watchlists and their
retained evidence, and one shared review applies to all of them; the record does
not say who made it. Ordinary browser-local watchlists remain separate: sending
a list to hosted monitoring does not include its changes awaiting review, your
reviews, your watch reasons and conditions or your Brand details. Deleting a
scheduled watchlist rewrites the encrypted logical state; it does not delete the
Blob object or SQLite file. Disabling collection also leaves storage in place.
Physical object deletion, removal of the SQLite file and backup removal are
separate deployment-operator actions, as documented in the operations guide.

If this page and hosted monitoring are different versions, Monitor can prepare a
comparison note when you ask for one. The downloaded file holds the chosen
action, the interval, times, whether its result was unknown, and keyed digests
of the lists. It has no watchlist name, domain, ID or evidence, and it is not
uploaded or sent. To match the file after a reload, tab storage keeps one random
value and the local workspace identifier for one hour. An encrypted workspace
seals that random value. Another note, discarding it, saving the compared choice
or signing out removes it sooner. An expired value is refused, but can stay in
tab storage until Scheduled checks is opened again or the browser clears that
tab's storage. A duplicated tab can start with its own copy, which has the same
expiry. In an unencrypted workspace, someone with both the file and that tab's
storage could test guesses about the names and domains. The file stays where you
saved it until you delete it.

Each scheduled run uses the Fast compact collection contract: registration-led
RDAP and the bounded authoritative DNS fallback where required. It omits WHOIS,
HTTP, TLS, page, and optional intelligence collection, so a scheduled result is
not a current website or page-content check.

An operator can also configure an optional monitoring alert webhook; it is off
by default. After a scheduled run records at least one change, the worker posts
one HTTPS request to the operator-configured destination containing only the
generated watchlist ID, the run status, the change count, the check time and a
fixed limitation. The ID lets the recipient correlate alerts for the same
watchlist. The alert never sends watchlist names, domains, observations,
evidence, contacts or analyst notes. The destination receives the deployment's
outbound IP address and processes the alert under its own terms. Delivery uses
the address-checked fetch path, stops with the monitoring cycle, follows no
redirect, reads no response body and is not retried.
The private scheduled-function log can record configuration status and aggregate
delivery counts under the hosting provider's log retention. These entries do not
contain the destination, signature, watchlist ID, targets or evidence.

When malformed, duplicate, excessive or inconsistent scheduled-monitor state
is recovered, the authenticated management response can include an ephemeral
bounded count by fixed recovery category. It never includes malformed targets,
watchlist names, source records, lease tokens, ciphertext or raw payloads, and
the recovery projection is not written back into the encrypted durable state.

Optional distributed operation controls can send only bounded operation class,
opaque lease, expiry and one-way opaque-session fingerprint metadata to the
configured counter provider. Optional durable usage accounting stores fixed
bucket identifiers and integer counts. It receives no lookup target, evidence,
Case, note, browser record or session token.

## Authentication and contact

The protected Console uses one signed `HttpOnly`, `SameSite=Lax` session cookie.
Its configured lifetime defaults to 7 days and cannot exceed 30 days. The cookie
is required for authentication and is not used for advertising or behavioural
tracking. Signing out removes the local cookie but does not revoke a captured
copy; rotating the signing secret invalidates outstanding sessions.

Login burst controls retain bounded in-memory counters keyed by IPv4 address
or IPv6 /64 for five-minute windows. They are local to each runtime instance,
not individual-account tracking or a deployment-wide access history.

The public Contact page keeps the subject and message in page memory. To reveal
a configured privacy or security role address, the browser sends only the fixed
contact category and a short-lived Turnstile token to this deployment. The
server sends the token—not the draft, target data or role address—to Cloudflare
for verification, then returns the configured role address. The browser creates
a local email draft. WHOISleuth does not send or retain the message and accepts
no attachment.

The public deployment contains no individual user-account database and no
advertising or behavioural audience measurement.

Opening an official platform reporting route is deliberate external navigation.
WHOISleuth does not prefetch the route or submit Case data. The destination or
local mail application receives only what ordinary navigation and the analyst's
later form or email entry provides, under that provider's own terms and privacy
notice. The same applies to a catalogued registrar reporting route, which is
matched locally from the registrar IANA ID already in the Lookup evidence.
Recording that route in a Case also keeps the registrar's published reporting
notes and page address with it, in the Case, its exports and response packets.

## Local CLI and active operations

The CLI runs on the operator's machine and does not use the hosted application
or session. Offline plans, comparisons, verification, reports and local imports
make no network request. Networked commands disclose their target and source
boundary in focused help and can be rate-limited or logged by those sources.

Local input is bounded before parsing. Output goes to stdout unless the operator
deliberately selects a local file. Existing files are refused unless replacement
is explicit. CLI files are not uploaded to WHOISleuth and remain under the
operator's retention and deletion control. With `--recover-output`, a failed
save can reuse the completed result in memory. A new file is written only
at the path you enter in the terminal, without repeating collection.

The optional `mcp --stdio --allow-model-disclosure` adapter exposes only
explicitly selected, immutable local file snapshots to a compatible connected
client. Tools can list identities, inspect minimised facts, verify artefacts,
compare observations and prepare no-request plans. They cannot write, collect,
run commands or read another path. The typed tool view excludes raw
publications, reporting contacts (including CAA values), free-text identities
and page data, and Case notes. Selected snapshots stay in
process memory until the session ends; no index, background access or public
listener is created. The connected client may send returned evidence to its
model provider. Local transport and read-only annotations do not prevent that
disclosure or sandbox the client; startup acknowledgement and deliberate file
selection are required. `mcp --preview` prints the same minimised projections to
local stdout without connecting a client or granting that acknowledgement.
`mcp --preview-summary` shows scope, digests and size, not paths or evidence
values. Digests can still link matching files; keep both previews private.

The offline BIMI certificate review reads only deliberately selected certificate
PEM, CA-anchor PEM and optional SVG material. Parsing, decompression, path and
logo checks are bounded and run locally. It uses no ambient trust store and
fetches no AIA, CRL, OCSP, logo or certificate URL. Files and results stay in
memory until changed, the Brand context changes or the page closes; a deliberate
download retains only check results and file digests, not original material.
The same review is available through the CLI’s offline evidence command.

Offline certificate-log and timestamp-token review reads only deliberately
selected proof/token, artefact, key, policy, certificate and revocation material.
No log, issuer, authority, CRL or OCSP request occurs and no ambient trust store
is used. Reports contain file digests and separate check outcomes, not original
material. Browser file review uses one cancellable worker and retains material
only in the current view until cleared or closed; downloads contain the review,
not original files. Assisted CLI prompts remain on stderr and do not rewrite
inputs. The operator controls retention of CLI input and output files.

The optional evidence coverage view reads saved Case checkpoints locally for
the exact hostname. It shows dates and limits for DNS addresses, mail
exchangers, TLS certificates and page titles, not the original values.
Workload simulation uses the lists you choose. No checks run and no outage
settings are stored or included in the plan.

Monitoring workload previews read existing watchlists without scheduling or
collecting. A deliberate plan download retains the selected watchlists and
per-domain purpose/cadence/priority configuration. The optional local
`monitor-tick --approve-network` invocation sends normal Fast/Deep requests for
explicitly selected registrable domains. It retains only the existing compact
monitor projection with its changes awaiting review, daily attempt counts,
configuration digest and dispatcher cursor/lease in a selected private plaintext
file. The offline `monitor-review` command prints those changes, including
domains and values, and can record in the same file that they were reviewed.
File locks and atomic writes protect local progress; no hosted store, paid provider, daemon or operating-system
schedule is enabled. Raw responses, exact page URLs, private watchlist context
and Brand-based scoring are excluded from monitor state. Input/output and state
file retention remain under the operator’s control. The offline state preview
reads one explicitly selected matching state file and reports group timing and
remaining attempts without printing targets, observations or lease tokens. It
makes no requests, takes no lease and writes no file.

Selected shared-service/scanner context compares
identifiers already in the view with one local warning-list file and optional
declared provenance. Warning data and provenance stay in page memory until
replaced or the view closes; reports clear when the selected target context
changes. Nothing is uploaded, saved, suppressed or rescored; the CLI reads only
its selected input.

Selected dnsx/httpx JSONL imports are processed locally through the existing
findings preview. They preserve exact hostnames, explicit timestamps and a
digest of each complete source row, with unknown collection completeness.
Raw bodies, headers, sensitive URL paths/queries and local paths are excluded.
No collection is repeated and no Case is changed before deliberate import.

Explicit `--brand-profile` on Lookup, Bulk or Discover scan reads one bounded
local Brand Profile export for Risk failure-policy comparisons. Only its
normalised domain declarations and favicon references are used in memory; the
profile is not sent to collectors or copied into result documents/checkpoints.
It makes no additional requests and does not enable Deep collection.

`doctor --summary-json` produces an optional troubleshooting summary on stdout.
It retains numeric CLI/Node versions, fixed check codes and public format
identifiers. It omits targets, URLs, file/folder/user names, credentials, headers,
timestamps, version metadata and free-form diagnostic details. Normal detailed
diagnostics can include error messages and should be inspected before sharing.
The summary does not enable network checks or automatically save or upload anything.

Local continuity reviews use selected release inventories, service
declarations, recovery aliases, communication samples, aggregate asset logs,
app associations and certificate observations. Registration recovery compares
two selected Lookup files. Optional DNS and HAR excerpts may contain
sensitive data. Supply only the necessary rows. These reviews do not upload
files, save inventories or test a live service.
An optional continuity follow-up note lists review times, release
positions or route counts and next steps, without hostnames, versions or
account aliases. Local command output includes the supplied aliases;
handle it
privately.

The planned change comparison reads a rehearsal you choose beside changes
already retained in this browser. The field history comparison reads the copies
kept in a Case and the Lookup, Bulk or evidence files you choose, in the
browser or with `timeline --field`. Both run locally and make no request. The plan for due
questions checks originals already kept in the workspace first; opening it
sends nothing, and any later check starts from its own page.

DNS change verification compares a selected rehearsal with an admitted later
Lookup locally. It shows only the domain, NS/DS values, comparison states and
their times. When the intended MX check is selected, it also shows the
intended and observed MX values for the exact rehearsal hostname. The browser
does not retain the plan or the selection, and CLI comparison output
does not disclose local input paths. Neither refreshes, uploads or edits the
selected inputs. An earlier private saved CLI Lookup or portable Lookup
evidence file chosen for recheck changes is read in a local worker; only its
NS and DS values and times, including any direct nameserver sample addresses
the saved file retained, reach the page by default. Selecting intended MX
also passes the earlier resolver MX observation to the panel. Changing this
option clears the earlier selection. The rest of the file, including
registration contacts and diagnostics, stays in the worker and is discarded.
The file is not uploaded, kept or rewritten, and nothing is collected.

Offline root trust-anchor review reads the selected public XML and optional
detached signature and independently pinned CA file. The report contains
publication values, check states and digests, not original bytes, certificates
or local paths. It makes no network request, reads no ambient trust store and
does not change resolver or application trust.

With explicit `review-evidence --mmdb`, the CLI reads one selected local database
of at most 512 MiB. It is not bundled, downloaded, updated or transmitted. Current
version-2 queries retain the exact-byte SHA-256, byte length, intrinsic database
type, build time, binary/IP versions, review time and analyst-justified age policy,
separately from declared source/version/licence labels. Only supported coarse
location and ASN fields survive; local paths and raw records are excluded.
The review makes no network request. Stale, future, unsupported, missing or
unusable records remain unavailable context, not location absence. Historical
version-1 queries retain their previous output without freshness admission.

The offline `case` command creates and updates ordinary local Case files only
through explicit output. Working files retain private analyst content and file
references, not attached file bytes. Source/output locks contain only a local
process ID and are removed after use; interruption can leave a lock for deliberate
recovery. Case files are unencrypted unless packaged separately with encryption.

An optional signer trust file is read only when explicitly selected. It contains
public-key fingerprints, labels and review notes, not private keys. Trust reports
include only the matching entry and the file digest, without its path or other
entries. The file is not uploaded, discovered automatically or changed by verification.

Workflow-file output uses adjacent private lock files containing a local process
ID. They are removed after the run; interruption can leave one for manual recovery.
Workflow checkpoints retain selected paths, step evidence, content digests and
explicit input bindings. Reused evidence stays local without extraction files.
Per-step review confirmations are recorded for the current invocation only;
retained checkpoints do not authorise a later network or human-review step.

Optional metadata CSV retains source versions, collection and report times,
collection origin and source-health states alongside the selected results.
Selected Bulk CSV exports include a review manifest with targets, review filters,
source states, observation times and compact Brand Profile provenance. Raw
responses, contacts, Profile contents and notes are excluded.

The offline `mail-headers` command parses only the bounded header block from a
selected message or standard input. Its output can retain a header digest,
domain-only identity and routing, reported authentication states, and
observation counts. It does not retain address local parts, display names,
subject, body, attachments, or raw header values, and makes no network request.
Authentication review also retains the message-part and header positions,
restricted service identifiers, domain-only evaluated properties, duplicate or
malformed states, and any receiver trust explicitly selected by the analyst.
Nested email parts retain separate byte digests and parent-part links; trust is
not inherited between parts or inferred from a service name.

Document review retains source and part digests, page references, supported links
and extraction coverage. Passwords are not requested or retained. HAR review
retains request sequence, origins, method and MIME categories, status and reported
timings; it excludes headers, cookies, bodies, usernames and private URL
components. It does not replay requests. In the browser, the review also shows
declared redirect destinations: the source request number, its redirect status
and only the origin of the destination the archive reports, with the number of
a single later request to the exact same URL when one exists. Exact URLs are
compared only inside the local worker; the list is not saved, downloaded, added
to a Case or included in CLI output.

Identity-event review reads selected JSON exports locally. It retains provider,
application and resource-tenant identifiers, protocol category, reported time and
result, source digest and file-local actor labels. Usernames, raw actor identifiers,
IP addresses, tokens, session identifiers and provider error text are excluded.
Optional comparisons retain the analyst-selected field and time scope; matching
does not establish account compromise. No provider API is contacted.

When comparing a selected authorisation link with an Entra sign-in file, only
the supplied application ID and the analyst's resource-tenant and time scope
are compared. No actors are matched across inputs. The second file and the
comparison are used in page memory, not uploaded, downloaded or saved to a Case.
Closing the comparison or replacing the reviewed input discards them.

Comparing a reported sign-in link with an expected application uses the market,
sign-in origin, tenant, application ID, optional expected return origin,
optional expected scopes and review date you enter, and only the origin,
tenant, client ID, declared return origin (the origin of `redirect_uri`) and
declared scope tokens already read from that link. Both
stay in page memory; they are not uploaded, downloaded, saved to a Case or added
to a Brand Profile. Neither the expected nor the declared return address is
opened, and the comparison adds no storage, download or transmission. No sign-in
is started and no provider is contacted.

A popularity list selected in Discover, or passed to `discover --popularity-list`,
is read locally to mark ranked candidates. The browser keeps it in page memory
only; neither surface uploads, saves or copies the list. When ranked candidates
continue to Bulk, each carries only its rank and the list's SHA-256 in the
tab's session storage, and Bulk keeps them in page memory, not in a saved
session. Creating or refreshing a Case from a ranked Bulk row can record that
rank and digest as analyst context, separate from its evidence. If there is
no room for a new rank, existing ranks stay and the evidence refresh still runs.
Private backups and internal and trusted packs keep retained ranks; public packs leave them out.

The optional comparisons of return addresses, post-reset access, forwarded
messages, PDF link and code placement, mail signing keys and checkout scripts
run locally. They can reveal address differences, account aliases, message
relationships or page locations on screen. These comparisons do not save the
supplied reference values or add the previews to intake exports. Saving an
original or exporting an ordinary intake review remains a separate choice.

Message intake processes selected text, email, calendar, still PNG, PDF, DOCX and HAR files
locally, without opening links or executing attachments. Exact URLs remain in
the temporary review; downloaded summaries omit paths, queries, fragments,
message bodies, subjects and address local parts. Calendar attachment references
can contribute hostnames; their bodies are not fetched or decoded. Selecting a destination fills
Lookup without starting collection. Saving a review in a Case is explicit;
retaining the unredacted original requires a separate choice. Reported account
actions can be recorded as analyst claims and select recovery guidance. They
do not establish account compromise.
The optional sightings check compares one chosen destination hostname or the
selected file's whole-file digest with retained Case metadata in the open
workspace. It does not read saved original bytes, open the destination, upload,
link, or save a match, or add it to the review download.

The comparison of reported messages reads two to twelve selected files locally,
each in its own worker. It lists displayed names, addresses in extracted text, link hosts,
addresses inside links and QR hosts with their file and page or message part.
File names and hosts stay in the current view. Nothing is opened, uploaded,
saved or added to a Case, and clearing the comparison, leaving the page or
switching workspace removes it.

The forwarded-email comparison reads selected EML files locally, returns only
file-position and digest matches and review coverage, and does not store or
export the comparison. File names are shown in the current view only.

Top-level domain application review compares exact labels with a selected CSV,
or two selected dated CSV editions, in the browser. The files, their digests and
matches are not uploaded or saved.

Pinning an advertisement library entry deliberately saves the typed creative
details in the current Case, bound to its already selected incident link.
It does not retrieve the record, open its landing page or retain a capture.

Payment change review compares two explicitly selected PDF, TXT or EML files in
a local worker. Only field states and source locations are shown. Payment details,
message values and the comparison are not saved, transmitted or exported.

Selected DKIM verification reads only the original message and a deliberately
supplied public key declaration. Its result includes the message digest,
signing domain and selector, covered field names and positions, and check
states. It transmits nothing, does not retain original bytes, field values or
key material, and is not included in browser downloads or saved Case reviews.
CLI output can be saved by the operator. The ARC header structure preview reads
the same selected message in the local worker and returns only instance
numbers, header counts, structure issues and enumerated reported result
tokens. It makes no request, keeps no header text and is not included in
downloads or saved Case reviews.

The public Link Inspector processes one supplied HTTP(S) link or bounded pasted
plain text in page memory, without sign-in, uploads, target requests or saved
workspace access. Ordinary page assets and session checks can contact this site;
input processing does not contact supplied destinations. Input, parsed URLs and
results are not put in routes, logs, browser storage, default downloads or guide
printing. Editing, reset and navigation clear the review. Deliberate copy writes
only the selected value to the device clipboard; review it before sharing.
Clearing the page does not clear the clipboard.

Text, message, calendar and extracted document text can also retain literal IPs
and explicitly labelled hashes with their source-part digest. Complete URLs,
message headers, HAR and identity-event objects are not scanned for these values.
Optional distribution, observer, vantage and reference labels are analyst
declarations included only in an explicitly downloaded or retained review;
ordinary Case summary pins include counts and digests, not those values.

Plain-text phone candidates remain in the temporary intake until deliberately
selected. A selected observation retains its exact original spelling, source
digest, UTF-16 text range, and supplied source/time/basis/role declarations;
the surrounding snippet is excluded. An explicit locator can show a bounded
private passage from the digest-matching original in the current browser view
or CLI terminal, but does not add it to the portable report. A manual displayed/destination pair retains
minimised host/origin evidence and its declarations, while exact private URLs
remain transient. These selected values can still be sensitive. Private intake
attachments are excluded from trusted and public Case packs; unsupported
interchange mappings carry an omission limitation rather than inventing a field.
No telephone, destination or reputation service is contacted.

Optional Brand customer-action references retain a scenario, market, expected
action, review date and selected public source URL in the local Brand Profile.
They travel in explicit Brand and workspace exports. The comparison uses a
selected action locally; it does not fetch the reference or record the comparison.

Internal containment handoffs contain only selected retained follow-up
assertions and linked pins after audience projection and explicit disclosure
review. They may still contain sensitive analyst text and exact scope; public
preview excludes these requests and cannot be exported as a containment handoff.
The handoff performs no action and does not resolve open requests. Registration
history boundaries are separately declared references to retained Case evidence,
not verified ownership events, and leave historical decisions unchanged.

The Case quality review uses retained records. File checks are a separate
choice. Optional claim links are an unencrypted download containing numbered
pin and original references and a checksum tying those choices to the exact
encrypted handoff. They reveal which entries were linked, not filenames,
domains, notes or values. Share both files privately. Rechecking reads the
selected originals locally. The links, recheck results and any historical
rule export opened for replay are not imported, saved to the workspace or
sent.

Comparing two controls, reviewing follow-up cohorts and replaying frozen Case
exports use local evidence only. The comparison does not apply a policy.
Replay choices stay in the open review unless you explicitly download a
private false-positive reference. Treat that file and the Cases it refers to
as private.

A containment rehearsal compares one literal proposed rule with Case objects
and protected references you select, offline. It records hosts, schemes and
ports, and exact paths only if you choose to include them; otherwise paths are
digests. Rejected input, credentials, queries and fragments are never included. A reviewed rehearsal and a later
containment outcome review are saved only when you choose to, as retained Case
files with a local review summary; neither changes an action, request, closure
or Case status, and no control is sent, applied or scheduled.

The optional local browser companion is a separate unpacked extension you
load yourself. When you select a link from its context menu, the companion
reads the link and the address of the page you selected it on. You can also
choose the current tab's address instead. For an accepted selection it keeps
the selected address without its query or fragment, the source page's origin
(scheme, host and port) and the selection time in session memory for that tab.
A refused link clears the previous selection and badge. Neither address is
saved on refusal. You can save the selected address as a local text file and
an optional intake declaration that includes the selection time and the source
hostname when its complete reference fits within 160 characters.
The companion reads no page content, cookies, sign-in state or form
values, makes no network request and sends nothing to WHOISleuth or anyone else.

The isolated `dnssec-validate` and `mail-transport` commands require a selected
literal public resolver, local trust-anchor document and explicit
owned-or-authorised acknowledgement. Mail transport also requires a separate
active-probe acknowledgement. It handles at most three selected MX hosts
sequentially, sends `EHLO` and uses `STARTTLS` only when advertised. It sends no
message, authenticates no account and tests no relay, recipient, mailbox or
catch-all behaviour.

The selected resolver and MX operators receive the applicable DNS questions or
bounded transport connection and can retain ordinary network metadata. DNSSEC,
TLSA/DANE, PKIX, STARTTLS and address-authentication states remain separate.

## Imports, exports and sensitive files

Evidence-first Cases retain an analyst title, generated Case ID, creation time
and the selected PNG's digest, length and private original bytes in the active
browser workspace (not the standalone filesystem app). A supplied EML is reviewed locally; saving retains only its digest,
length, review time, coverage and explicitly selected hostname claims with
their roles, message part numbers and part digests. No email bytes, filenames,
addresses or complete URLs are retained by this workflow. No lookup is made.
The separate plaintext Case metadata report excludes originals and is not in
portable workspace backups. Keep the private original separately; restoring
metadata does not restore bytes. Deleting the last reference removes the
workspace's retained copy, not downloaded files or backups.

Portable evidence packages process selected JSON, screenshots and opaque files
locally. File bytes are unchanged and unredacted by packaging;
original filenames and paths are not retained in the manifest. Declared source
identities, source times and local packaging events can be included. Unknown
source times remain unknown. Package review uploads nothing, executes no file
and changes no saved records. A workspace file requires its separate import
preview and confirmation. Checksum identity, supported format, signature trust,
timestamp assurance and factual accuracy remain separate results. A claim check
reads one selected original from the handoff or package in page memory and
compares it with one or up to five selected pins from that Case; nothing is
saved, sent or collected. In
the CLI, up to five explicit pins can be checked against one original without
printing their values or identifiers. `--pick-claim` lists that package's eligible observation hostnames and
times, each with its Case's position in the package, Case domain, a shortened
Case title and counts of referenced and carried originals, and then the
referenced original filenames, on the terminal (stderr) only so you can choose.
The redacted report never includes them.
Downloaded packages remain until the operator deletes them.

A response handoff can include the exact prepared packet and only the original
files deliberately selected and verified for that download. Originals keep their
unredacted bytes; the full Case is not included. A recipient can read a verified
packet in page memory without opening its URLs, importing a Case or uploading
the packet. Preparing or downloading a package does not record or send a delivery.
An optional size check prepares the selected ZIP or encrypted package in memory
and compares its byte length with a limit you enter. It does not download or
retain that preparation. Download checks the limit again without dropping files.
Browser and CLI delivery comparison can check an explicitly selected packet entry
from a local ZIP or encrypted package. No extracted file is written or uploaded.
The browser clears the selection when the comparison closes, and the CLI omits
compared field values unless requested. Evidence-pin and withdrawal reviews can
also match a selected package entry to a local receipt. They keep only the
matching receipt identities and pin IDs as results in the open review. The
read-only comparison of two response packets can select an entry from a package
on either side. A free comparison does not verify delivery receipts. In the
recorded-delivery comparison, each packet is checked against its own selected
receipt or, in the CLI, against the digest you supply. This identifies the
recorded copy, not its delivery to the intended recipient.

BagIt exports include unchanged selected files and source declarations in an
unencrypted ZIP or new folder. BagIt review reads only selected local files;
fetch.txt locations are never requested. File paths and fetch locations are
omitted from review reports. Checksums do not establish source identity,
trusted time or factual accuracy. No file is imported or executed. Exported
files remain until deliberately deleted.

Ordinary ZIPs and evidence folders are unencrypted. Optional encrypted packages
protect the whole manifest and files with AES-256-GCM and PBKDF2-SHA-256
(600,000 iterations). Their version-1 header contains only format parameters,
random salt and IV, and byte length. Passphrases and keys are not saved or sent;
the CLI reads a passphrase only from an explicitly selected local file. Unlocking
authenticates the container before checking its ZIP and file identities. It does
not establish who created the package. Downloading an unlocked entry produces
its original, unencrypted bytes. Encryption does not protect an unlocked page,
compromised device or weak passphrase.
Encrypted Case handoffs include one full private Case and explicitly selected
original bytes. Notes, incident links, filenames and saved response records are
included; unfinished forms, authentication state and other Cases are excluded. The
container is verified before download, and missing originals remain explicit.
Returned packages are reviewed in page memory. Accepting selected new notes,
pins, decisions or assertions does not import file bytes, status, actions,
authorisations or closures, and does not authenticate the reviewer.
Evidence folders use the same manifest and file identities. Folder review reads
only the selected files. Direct browser output requires a folder picker grant,
creates a new child folder and reads its files back for verification; handles
are not saved or used for background access. CLI output requires a new explicit
path. Cancelled or failed writes may leave partial private output for deliberate
inspection or deletion. Selected Case-file exports are not complete workspace
backups and do not include Case records or unselected files. For edited images,
they include the declared immediate-parent SHA-256 and byte length, editing
method and operation kinds. Parent pixels, Case and attachment identifiers,
filenames and edit coordinates are not added by this declaration. The parent
may itself be edited. Fingerprints can correlate matching files across exports;
they are not anonymisation or proof of the edits or complete redaction. Missing
declarations leave editing history unknown.
The local image-history review follows only already-loaded attachment metadata
within the selected Case. It does not read ancestor files or search other Cases;
its derived multi-hop review is not saved or included in selected-file exports.
Explicit inline review shows paged JSON text or locally decoded PNG pixels,
without running document scripts, following links or making page requests.
Capture attachment checks compare selected bytes with manifest declarations;
matching bytes do not authenticate the capture. Review state is held in page
memory and cleared when closed or when the page is left.
Changed-region previews draw the same crop from the two verified selections in
memory. Excluded pixels are covered in the preview only; no cropped file is
created and the originals are not redacted or changed.

Temporary Brand review references select an existing compact page baseline and
PNG references from explicitly associated Cases. Context labels and choices
stay in page memory; only an explicitly selected original or comparison pair is
read. Panel closure, Brand or Case source refresh, navigation and reload discard
the review.
It is excluded from printing and exports and does not change saved evidence.

Lookup's selected-reference page comparison reads one explicitly selected
exported Lookup evidence file (or raw Lookup response) in the browser and keeps the result, including its SHA-256, in
page memory only. Nothing is uploaded, saved or added to the Case.

The Brand renewal ledger reads explicitly selected bounded Lookup evidence files
locally and shows only typed expiry events for declared official domains in
current profiles. The indicator DNS comparison reads one selected infrastructure
snapshot and checks exact queried names against the verified revision already in
view; answer values, source URLs and indicator notes do not enter the result.
These views make no requests, do not import or store records, and clear when
closed or when the reviewed source or workspace changes.

The retained evidence gallery searches current Case-file metadata and saved
website-profile contributions locally. Search reads no original file bodies.
An explicit comparison opens only the selected pair, preserving each Case and
file-source declaration. Prepared bytes and results stay in page memory, are
excluded from printing and exports, and clear when the selection, source state,
workspace or page changes. No content index, upload or collection is added.
Masks change the local comparison only. Both crop previews still show the
original pixels. Separate destination context comes from the retained Case,
not a request to the site.

Screenshot region search reads one selected local PNG and up to eight selected
retained originals after an explicit search. Regions and matches stay in memory
and are not saved, sent, printed or exported.

Imports and exports are deliberate local actions. Importers validate bounded
envelopes before preview or merge; omission never deletes destination data.
Imported evidence remains attributed to its file and declared source and is not
treated as freshly collected or true merely because it parsed.

The findings preview shows the normalised Case fields and any shortening before
retention. Only selected findings or intelligence claims are imported. A local
finding-content digest distinguishes reimports from changed evidence; it is an
identity aid, not anonymisation or proof that the source is authentic. Full Case
exports and reports retain it; recipient response packets omit it.

For directly selected findings JSON and fixed-column CSV, the import preview can
show an exact original string or cell, its decoded value and parser-owned location
beside the accepted and proposed values. WACZ can show the selected package digest,
verified member path/digest and record range in the expanded member, without raw
URLs, headers or bodies. Those ranges are not ZIP offsets or raw summary fields.
Original text, locations, member paths and member digests stay only in preview
memory, outside Cases, reports, exports and printing. The JSON/CSV file digest is
also preview-only; WACZ already retains its package digest as a source reference
when findings are imported. Replacement, cancellation, closing the importer,
navigation, page exit or successful import clears the preview context. Duplicate
origins remain explicit; unsupported conversions do not reconstruct a source
location. Deliberate copy
can put original text or values on the device clipboard; clearing the preview does
not clear that clipboard. Digests can correlate selected files and do not verify
their source or accuracy.

Saved Case views retain names, search text, status, disposition and sort choices
within the current workspace. Workspace backups include them; response packets
do not. Applying a view filters retained Cases without making network requests.

The current writer emits workspace archive version 10. Exact versions 5, 6, 7, 8 and 9
remain readable. Versions 5–8 gain an empty saved-views section without removing
existing views. Version 5 also gains an empty Analyst Review Item section without
inventing decisions. Versions 1 through 4 are unsupported. Future versions fail without
empty import, reset, deletion or rewrite. Release 1.47.4 can export the exact
version-5 and Case-schema-12 public baseline before moving to v2.

The optional encrypted workspace envelope remains version 1. Encryption and
decryption happen in browser memory using password-based authenticated
encryption. The passphrase and derived key are not persisted or sent. Encryption
protects the downloaded file while locked, not an open Console or an unencrypted working workspace,
malicious extension, compromised device or weak passphrase.

Before it converts a workspace saved by an earlier version, the Console reads it in
page memory and shows what would change. It writes and sends nothing until you
choose to convert. The review can prepare a backup for the earlier version, with
the same contents and exclusions as other workspace backups. An unencrypted backup
is readable by anyone who has the file. An encrypted workspace offers only an
encrypted one. Leaving the workspace unchanged keeps its saved data as it is. The
local application offers no download here. Its folder copy is as readable as the
original folder.

Comparing two backups checks the selected files in local workers. The page
receives counts, record identifiers and Watchlist names, changed field labels,
decision categories and counts of required originals, not the original bytes.
Previewing a selection reopens one backup and brings the selected records
and Brand identity checks into the import review in page memory. Only
**Add selected data** writes to the workspace. Nothing is sent. Close the
comparison to clear it.

The backup file check reads only selected originals or evidence packages and
keeps matches by digest and byte length in the open preview. It does not write
files or create, restore or change a workspace.
Exact Case changes in the backup review compare a saved Case with its proposed
merge in page memory, without writing data or opening original files. The on-demand
workspace storage breakdown reads collection sizes and existing file references,
not original file bodies; it does not save or export the breakdown.

Recovery rehearsal restores a reviewed backup into a new, separately named
browser-local workspace without switching the active workspace. An encrypted
backup requires an encrypted rehearsal destination. Selected original files or
evidence packages are matched by complete byte length and digest; filenames do
not establish a match. Rehearsal checks restored data and referenced files, but
does not apply preferences to the active tab. Its data remains until deliberately
deleted, including after leaving the page. File-backup groups have their own
optional package encryption; encrypting the JSON does not encrypt those groups.
The recovery set index stays in review memory unless deliberately downloaded as
a plain-text inventory. That unencrypted inventory lists selected backup and
matched package digests, byte lengths, formats and counts, not filenames, paths,
Case details or original contents. Digests can correlate private files; review
before sharing. It includes no destination-verification result and does not
establish download completion, delivery or complete recovery.

A completed full Lookup also carries a small collection receipt containing
submitted optional-source choices and closed states for admission, collector
start, outcome, completeness and truncation. It contains no target value, URL,
contact, raw error or response payload. It stays in the open browser result and
can be retained in explicitly saved private CLI Lookup version 3 files, Case
assessments and selected Case checkpoints. A selected checkpoint retains one
receipt for its pin group, not the other Lookup results or an extra assessment.
Ordinary Case/workspace backups and internal Case packs preserve these receipts.
Trusted/public Case packs, Case reports and response packets omit them; shared
assessment identities are recomputed without receipt context. Receipts are not
added to Compact/Bulk results, Watchlist baselines or minimised Lookup evidence
exports. Historical absence remains unknown; cancellation before a valid final
result does not create a completed receipt.

Different exports have different sensitivity:

- a full saved Lookup can contain targets, bounded source endpoints and timings,
  raw RDAP publications, WHOIS response bodies and publicly published contacts;
- current Lookup evidence schema 33 excludes raw registration payloads,
  expanded contacts, credentials and complete query-bearing URLs. It records
  how each registration time was checked, without using a rejected time to
  date a publication. If an otherwise valid source time falls after the
  export, that time is retained only to explain the clock difference.
  Clock notes identify affected evidence, not the underlying response.
  Registrar standing is omitted if either review is too late.
  Supported v2 schemas 27–32 and exact v1 schema 26 remain readable;
  schema 26 may contain public contact fields.
  Schema 31 retains the bounded WHOIS registration classification,
  not the underlying raw response or contacts;
- Case, workspace, Case-pack, graph, campaign and response files can identify
  investigated targets or contain analyst-authored material; and
- selected Case follow-up calendars identify only the stable Case reference by
  default. Investigated domains or observed hostnames, recipients, Case types
  and event details are separate opt-ins. A calendar or synchronisation
  provider can retain any field the analyst chooses to include; and
- defensive exports contain reviewed selected domains and rollback metadata but
  are never uploaded or applied automatically.

Review every file before sharing.

Checksums and signatures can detect content change or verify a mathematical key
relationship under their named contract. They do not prove evidence accuracy,
authorship, signer identity, recipient authorisation or safety.

## Local contextual reviews

Incident-sequence, domain-history, platform-object, storefront and connector reviews use selected
local records or files. Drafts stay in page memory. Saving retains the report
and a source-qualified summary through existing Case controls. Incident, platform and
storefront reviews also retain their reusable metadata input; names, stable
object IDs, origins, source references and analyst declarations may be sensitive.
Domain-history input downloads contain the selected Case but are not duplicated
in its storage. Registration context beside an earlier sighting reads only the
saved domain history report you select, checks it against its local file
identity, and displays the relevant declared dates without retaining a new
comparison. Connector reports exclude raw configuration, local paths,
arguments, environment/header values, authentication material and URL paths or
queries; names, package identities, origins and metadata counts remain visible.
No file is uploaded, software executed or endpoint contacted by these reviews.
Only a deliberate Lookup pivot selects a hostname for a separate investigation.

## Optional local rendered capture

The optional capture companion is an explicit authorised-capture action outside
the hosted application and main CLI. It executes remote page JavaScript in a
disposable network-bounded browser. Each admitted resource operator receives the
exact requested URL, including its path and query.

An optional private local plan can select up to four subsequent exact URLs.
All selected pages share the existing collection limits and disposable browser
context, with a fresh page per step and no clicks or form submission. The
manifest retains selected origins, capture references, step outcomes and shared
request accounting, not the plan's paths or queries. Earlier captures survive a
later blocked step; cancellation publishes no sequence. Import previews expose
these declarations separately from observed requests and redirects.

Only the pinned collector may contact resource operators. A browser-lifetime
deny-only proxy refuses direct connections, including teardown attempts, without
retaining their destinations or content. Refused attempts leave the capture
partial. Speculative DNS and direct QUIC are disabled.

The local manifest does not include dedicated request-path or query fields, but
the page-controlled title can reproduce them. A local fixed-size screenshot
necessarily preserves visible rendered content and may include page text or a
page-reflected path or query until the operator deletes it. Captures remain
local, are not uploaded to WHOISleuth and persist until the operator deletes
them. Bounded text and tag-sequence digests are comparison aids, not exact DOM,
visibility or page-identity claims.
Manifests retain browser version, viewport, scale, locale, timezone and colour
scheme, plus optional analyst-declared observer and vantage labels. These
declarations can enter imported metadata and shared exports; they do not verify
identity, location or independent collection. Older missing declarations stay
unknown.

Current manifests also retain navigation, script and frame response origins,
script hashes, CSP-header and integrity-attribute presence, default form
destinations, password-field counts and fixed requested-action wording labels.
Clipboard API writes are blocked and their final-page attempt count is retained.
No script text, clipboard content, form values or command text enters these
observations. Page elements describe the final top-level document, not every
frame or a verified user interaction. Case summary import retains counts and
wording labels; the full set remains in the manifest unless explicitly retained.
The request-channel ledger retains validated origins, method categories, response
outcomes and whether collection started. It excludes paths, queries, headers and
body content. Disabled transports and interactions not exercised are separate
from requests not observed; refused direct connections retain counts only.

When an analyst selects a local capture manifest for one Case, the browser
validates it before preview and imports only sanitised manifest metadata and
declared digests. A separate optional attachment selection reads and checks
screenshot and DOM-digest bytes in page memory, without uploading them. That
check and the file bytes are not saved by the Case metadata import by default.
An explicit retention option saves the manifest and matching original files
with the Case in one transaction. Unmatched files are excluded from that action.
A portable evidence package can preserve explicitly selected files separately.

Optional session declarations in the capture-condition comparison contain only a
closed analyst-selected value (signed in, signed out or explicitly unknown) and
the annotation time. No declaration is recorded by default. They do not identify
an account or authenticate the analyst, and are separate from capture observation
times and manifest conditions. They remain in page memory, bound to the exact
loaded inputs and selected capture ordinals. Replacing either input, closing or
leaving the review, changing Case or workspace, locking, navigation or reloading
clears them; deselecting a capture removes its declaration. They are excluded from
browser storage, autosave, printing, application copy actions, downloads, Case
reports and selected-file exports. They add no requests and do not change original
manifest bytes, verification or comparison results. Fictional practice uses the
same temporary controls.

## Retention and deletion

| Data | Retention and deletion |
| --- | --- |
| Transient hosted results | End with the bounded operation or cache lifetime; ordinary hosting logs follow the operator's platform configuration. |
| Session cookie | Remains until expiry, sign-out or browser removal; rotate the signing secret for global invalidation. |
| Browser workspace | Remains until removed through the relevant control or browser site data is cleared. |
| Optional monitoring | Deleting a scheduled watchlist rewrites encrypted logical state. Its configured store and any backups remain until the operator removes them. |
| Downloaded and CLI files | Remain on the operator's filesystem until the operator deletes them. |
| Contact draft | Remains in page/email-client memory; WHOISleuth does not retain it. |

Deleting browser data does not delete separately downloaded files. Disabling a
feature does not delete data already retained by its operator.

## Security and limitations

Controls include signed sessions, request-rate and operation limits, restrictive
browser policies, bounded parsing, public-address validation, redirect
revalidation, DNS-rebinding resistance and pinned-address connections. Browser
future versions are preserved without write where promised; portable future
versions are rejected before merge.

Unencrypted workspaces are readable in IndexedDB, hosting providers can retain ordinary logs, public
sources can publish inaccurate or personal data, and downloaded files can be
copied outside WHOISleuth. Review sensitive output before sharing. Missing,
blocked, stale, malformed, partial, unavailable or unsupported evidence remains
explicitly qualified.

## Operators, rights and contact

Operators are responsible for an appropriate lawful basis, authorisation,
provider terms, retention and response process for their use. This notice is not
legal advice. Requests concerning source-published registration data may need to
be directed to the responsible registry or registrar. Browser records and local
exports remain under the user's or operator's control; an operator who enables
hosted monitoring must also manage its encrypted storage.

The public deployment uses Netlify for hosting and functions and Cloudflare
Turnstile for protected contact verification. Upstash is used only when the
operator configures distributed operation controls. Public registries,
registrars, DNS infrastructure, target services, certificate-search services
and explicitly selected providers receive only the applicable bounded request.
These services can operate in other countries and apply their own terms.

Use the protected `/contact` page for a privacy request, outbound-request
concern or security report. A self-hosted operator must configure and monitor
its own role addresses.

See the [threat model](docs/threat-model.md),
[browser-local data architecture](docs/browser-local-data.md) and
[security policy](SECURITY.md) for further technical guidance. The software is
provided as is, without warranty.
