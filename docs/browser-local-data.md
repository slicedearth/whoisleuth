# Browser-local data architecture

WHOISleuth keeps ordinary investigation state in the current browser profile.
The server processes bounded requests but does not provide a general case or
workspace database. Users deliberately choose what to retain, export or
delete.

## What is stored

The authenticated Console uses IndexedDB for bounded collections including
Cases, Brand Profiles, watchlists, shortlist entries, campaigns, certificate
search history, custom rules, retained relationship observations, saved Bulk
sessions, website snapshots, investigation templates, Bulk review state, saved Case views and
Analyst Review Item lifecycle state.

Each collection has a canonical owner that declares its current schema,
supported readers, record and byte limits, normalisation rules, future-version
behaviour and write semantics. The generated
[schema inventory](case-contracts.md) and
[privacy catalogue](privacy-data-flow-catalogue.md) project those declarations.

Profile, watchlist and template merges update an existing record only from a
strictly newer valid timestamp. Bulk-session and template imports preserve
existing records at capacity. Bulk-session retention previews are transient;
the save transaction checks the complete reviewed collection again before any
confirmed removal. A failed refresh after a successful write is reported as a
refresh failure, not a request to repeat the write.

Workspace backups keep existing custom rules when the same ID has different
settings. To replace them, use **Custom rules** to import a rule file or a
page-pattern pack. Compare the saved and incoming settings, including whether
each rule is enabled, then confirm or cancel the whole import. A change in
another tab requires a fresh review.

At the Brand candidate limit, a profile can still accept new evidence for
an existing domain. If combining two profiles would exceed the candidate
domain or exception limit, the profile import stops. A workspace backup
keeps the Brand profiles section unselected and explains why.

Campaign merges keep saved members first and report how many distinct incoming
domains did not fit, separately from skipped campaigns. Case imports reserve
space for saved actions and investigation branches before adding incoming
records. The preview includes omitted actions and branches in its history
total. If merging would remove or rewrite a saved response event, the import
stops. Open the backup in a separate workspace to inspect both histories.

Website snapshot imports check each ID before updating local history. An ID
cannot move to a different domain or observation scope, and an older snapshot
cannot replace a newer one. Conflicting copies of one ID stop the import.
If the collection is full, the import reports how many snapshots it skipped
and keeps the existing history.

Saving a Bulk result to Monitor uses the time in the response, not the time the
session was reopened. If the response gave no overall time, Monitor orders the
row by its local check time, which is when this browser received the response.
Since schema 8, Monitor marks this as a receipt time. It still orders the
member's checks and protects it from older results, but it does not
date a change, show that a value stayed the same or confirm a watch condition.
A scheduled copy has no observation time for that member until its first
hosted check. Members saved by earlier versions have no such mark, so
their check time does not show when a source observed the evidence. A dated
baseline cannot be overwritten by older or undated results. Each member is
ordered by its own check, so one member's result can be earlier than another
member's. The list keeps the time of its latest check. If a member's stored
check is newer, rescan or use a separate watchlist.

A live Bulk response normally has no overall observation time, so each new row
takes the time this browser received its response, by this device's clock. The
saved session marks that time as a receipt time. A time in the response is kept
as given, and one that is invalid or marked unavailable leaves the row undated.
An unrecognised time marker also leaves a saved Bulk or Monitor row undated.
If an indicator export has two copies of a row's time, both must identify the
same observation before the export can use it.
Scores, registration dates and source times do not use the receipt time, and
Case evidence still uses the time its sources answered. Review manifests,
indicator files and saved-session comparisons show the observation time as
unknown when a row has only a receipt time; source times stay as they were.
Sending a list to hosted monitoring leaves out each row's receipt time and its
mark, but not the time of the list's latest check (`updatedAt`) or the check
times in its history (`history[].checkedAt`), which can be receipt times.
Imported and reopened rows are never given a new time. Rescan an undated row to
date it.

Since schema 7, watchlists keep a check time for each member. Updating some members
leaves the others with their own time, or with none. A result supplied without
an observation time stays undated: the time of the save or scheduled run is not
used instead. Two different results for one member at the same time are
inconclusive and are not saved. Repeating the same result adds no history.
Members saved under schemas 2–6 have no time of their own, so a different
result at the list's latest check time is also refused until the domain is
scanned again. An import or backup does not replace a list if the file has an
earlier check of a member, a different one at the same time, the same one
without a registration source that the list records, or no check of a member
that has a dated one. A reviewed hosted restore can still go back to an earlier
check.

Since Watchlist schema 7 and Bulk schema 8, saved rows also keep the source that
supplied each registration value. Monitor keeps a new value only when that source answered
completely. Another source's success does not stand in for it. A single Lookup
checks each value on its own, so a withheld registrar does not remove complete
nameservers that the other source published. Watchlist history does not report
a change between values known to come from different sources. For each registrar,
nameserver set, creation date, expiry date and privacy flag, a baseline can keep
the last comparable value from each of two named sources. A second value is
stored in `registrationAlternates` only when the latest result no longer holds
it. For example, a missing registrar does not erase the previous WHOIS answer
or turn it into a current observation. A newer value
without a recorded source, including one from an import or backup, is kept as
the latest result. It is not reported as a change and does not replace a
baseline value whose source is known. A reviewed hosted restore still replaces
the result and its baselines. In older records the source stays unknown.

Since Watchlist schema 8, a list keeps the changes that still await a review
separately from the last 12 checks and from the comparison baseline. For each
changed domain it holds the field, its RDAP, WHOIS or DNS source, the value before, up to four
later values with the domain's own check times, the number of changes and how
many later checks could not confirm the latest value. When more than four values
are waiting, the latest one, the one that each Brand's review ended on and the
first one are kept before the others. The rest are counted in their place. It
also holds when each Brand last reviewed the domain and which change that
covered. A change stays until it is reviewed or its domain or list is removed.
Reviewed detail goes when the domain next changes or when space is needed. For
each review, the number of those changes, up to 48 short codes and one sum of
the older codes then remain. The domain also keeps the number and sum of up to
16 complete sets of changes that were reviewed or imported here. They let a copy
that holds the same changes be recognised without keeping the changes. The codes
are short, so a match is very likely to be the same change but does not prove
it. A copy of a list that is already here adds changes only when it is accepted
as newer. When the codes can neither match such a change nor rule it out, it is
listed and marked as possibly reviewed before. Changes in the last 12 checks also
record the domain's own check time and, for a registration value, its source.

A change to a risk score needs two scores from the same known version of the risk
model. The change records that version, in the last 12 checks and in the changes
that await a review. A switch to another version is not a change. When a domain's
score changed under more than one version, each version's change is kept
separately, for the four latest versions of each domain. Older ones are counted
without their values. A later score can confirm, contradict or reverse an earlier
change only when the same version gave it. Records from before this was kept do
not name a version. Their score changes stay listed, and no later check confirms
them.

A Brand context can also hold up to six fixed watch conditions, each with the
time of the check that confirmed it and, for a registrar or nameservers, the
value and source at that time. They are removed when the condition, its context
or the domain is removed.

Watchlist schema 9 holds the same records in a compact form. Current evidence,
check history and changes awaiting review are three separate parts of each list.
Each part has one text column for each field, writes a repeated value once and
writes regular times as a rule. A comparison baseline is written as its
differences from the latest result. Nothing is rounded or left out: opening a
list gives the same records again. The form is not encryption. Browser storage,
exports, backups and the CLI all use it, and it is also what the size limits
count. Exports, backups, monitoring plans and the CLI keep writing version 9 for as
long as 3.x is released, even if browser storage moves to a newer version. A list
that version 9 cannot hold in full is not written, and the message names the field. Opened lists may hold at most 32 MiB of text and field names, with every
baseline and repeated name counted in full. A save, an import and a reader apply
that same limit, so lists that open can also be saved again. The reader also
makes a rough count of each part before it builds it, with limits of 32 MiB and
2.5 million places for values.

The changes awaiting review have their own 512 KiB limit inside the 2 MiB
collection. Beyond either limit, reviewed detail goes first, then the short
codes, which leave a number and a sum, and then the values between the first and
the latest. After that, a domain keeps its name, its
changed fields, their times and a count, and is marked as shortened. If that
does not fit, the save fails and the earlier data stays.

Schemas 2–8 remain readable. Schema 8 opens without any change to its records.
In schemas 2–7, changes still in the history become changes awaiting review,
with an unknown check time and source, and the list records that earlier
coverage is unknown. Earlier WHOISleuth versions cannot read schema 9, and refuse a
whole workspace that holds it. Release 3.0 therefore
[shows a review](#review-before-an-earlier-workspace-is-converted) before it
converts an earlier workspace. A Watchlist export is not a way back to 2.14. See
[Upgrade from 2.14 to 3.0](releasing.md#upgrade-from-214-to-30).

A review from another copy counts only up to the first change here that it
did not cover, so a Brand may be asked again about a change it reviewed only
in the other copy. If either copy has an unknown earlier period, the merged
list keeps that gap and does not take the other copy's earlier start.

Since schema 6, watchlists retain schema-5 membership overflow as a paused recovery
record. Its observations, history and Brand contexts remain reviewable and
exportable; no targets are activated or pruned. Other watchlists remain usable.
Export the preserved records before creating a separate watchlist with at most
2,000 selected members. Only an explicit deletion removes the recovery record.
The ordinary collection budget remains 2 MiB. Reading and rewriting reserves
exactly 39 extra bytes per paused record for its recovery marker, at most 100
records; this allowance cannot hold additional observations or context. Portable
exports also allow their timestamp envelope and use compact JSON when indentation
would exceed the import bound. Plaintext and encrypted workspaces use the same
decoded-data limits.

Restoring hosted evidence previews the complete local/hosted membership union.
It replaces the evidence snapshot and history while retaining local members
and Brand contexts. The save transaction rechecks the reviewed destination;
the next manually initiated Bulk queue uses that same membership.

The default and unencrypted named workspaces use the plaintext JSON codec.
Anyone able to use the browser profile, a privileged extension or the device
may be able to read them. Named workspaces can instead use the encrypted codec
described below. Clearing site data removes every local workspace.

Evidence-first Cases are available in browser workspaces, not the standalone
filesystem application. They use a distinct versioned collection, not a placeholder
domain in the domain Case store. Up to 32 Cases share a 512-KiB metadata budget;
distinct screenshot references share a 64-MiB byte budget. Each Case references one analyst-selected PNG and up to 12 selected email reviews
of at most 32 independently attributed hostname claims each. No filename, raw
email, address or complete URL is retained by the email review. The provider
saves screenshot bytes atomically with the reference; viewing or downloading
an original requires a separate action. Deletion releases the last reference.
Portable workspace backups and domain Case exports exclude this collection.
Download each Case metadata report separately, keep its original PNG, restore
the metadata, then select the matching PNG. A report never overwrites an
existing ID. An encrypted full-workspace copy includes the collection and
checks available originals using the same provider as other retained files.

Case attachment references contain filenames, declared sources and observation
times, retention times, byte counts and SHA-256 digests. Database version 2 adds
a `files` object store to the existing `records` and `manifests` stores. Original
bytes use binary `ArrayBuffer` values, deduplicated by content within the Case collection;
independent references preserve their own provenance. A metadata revision and
its file writes or removals commit in one transaction. Bytes are removed only
when no Case still references them. Ordinary collection reads do not load file
bodies; selected reads verify both the byte count and digest. Missing or
damaged bodies remain explicit and do not erase their references.

Selection is limited to 128 files and 64 MiB in one operation; the browser's
origin quota also applies. File retention never prunes existing evidence to
make room. JSON backups carry references, not original bytes.

Small tab-scoped handoffs and transient preferences use `sessionStorage` or
`localStorage` only under their documented limits. They are not silently
promoted into workspace evidence.

## Named workspaces

The default workspace retains the original database and legacy keys. Named
workspaces use UUID identities and separate databases with the same collection
definitions, codecs and save coordinator. A version-1 IndexedDB directory holds
up to 1,000 names, identifiers, revision counters and timestamps. Names are
limited to 100 characters. Unknown versions or malformed directory records are
unavailable, not an empty directory.

Each loaded page fixes its workspace from a tab-local selection. Switching
requires a full navigation to the Dashboard; in-flight operations cannot be
retargeted. Guide progress, one-use candidate handoffs and named-workspace Brand
preferences use workspace-scoped session keys. The default Brand preference
keeps its original local-storage key. Appearance remains browser-wide.

A document holds a shared Web Lock while its named workspace is open. Deletion
requires an exclusive lock, refuses an open workspace and marks a directory
record as pending deletion before deleting its database. A blocked or uncertain
deletion retains that state for explicit recovery; it cannot recreate an empty
workspace under the deleted identity. Renames compare directory revisions.
Platforms without Web Locks retain default-workspace support but cannot open,
create or delete named workspaces.

All databases share the origin's browser quota and profile access. Workspace
names alone are not an access-control boundary. Backups do
not include the directory or tab state. Export from each workspace separately
and explicitly select the destination before importing. Named workspaces have
no legacy local-storage copies; the default migration and rollback paths are
unchanged. Clearing browser site data removes every workspace.

### Encrypted working workspaces

An optional named-workspace codec encrypts each bounded JSON record with
AES-256-GCM, a fresh 96-bit nonce and a 128-bit tag. A random 128-bit salt and
600,000 PBKDF2-HMAC-SHA-256 iterations derive separate 256-bit encryption and
authentication keys. Keys are non-extractable and held only in the document.
Record lookup keys use HMAC rather than plaintext identifiers; authenticated
context binds the workspace, collection and record. A keyed collection digest
also binds schema, byte count, record membership and order. Metadata and codec
versions fail closed. Ciphertext encoding overhead has separate bounds and
does not increase decoded evidence limits.

Retained file bodies use the same keys with distinct file-lookup and file
authentication contexts. Their binary envelope contains a 12-byte nonce,
ciphertext and 16-byte tag, without JSON/base64 expansion. Workspace, collection,
content identity and declared byte length are authenticated. A file-only repair
also advances the collection revision so its transaction can be acknowledged.

Creation initialises all encrypted collections before publishing the directory
entry. Opening an existing encrypted workspace requires its collection manifests;
missing manifests are not silently recreated as empty data. A workspace created
before saved Case views can explicitly add that empty collection from the storage
recovery screen. Every other collection must validate; retained records or files
without their manifest prevent creation. The transaction checks absence again
before writing. This does not recover deleted views: those require a backup.
Randomised ciphertext does not turn a semantically unchanged update into another write.

Every tab unlocks independently. Reloading, locking or leaving the console
discards the unlocked document; tab handoffs and Brand selection stay in memory.
Workspace names, collection counts, sizes and timestamps are visible metadata.
Encryption does not prevent deletion or rollback to an older valid copy, and
does not protect an unlocked page or a compromised device. There is no key
escrow or passphrase reset.

Manual locking reloads the document; its `pagehide` handler discards the keys.
Cancelling a leave-page prompt leaves the document and keys usable. Optional idle
locking is off by default and uses a workspace-scoped, tab-local minute preference.
Trusted input refreshes the deadline; visibility changes recheck elapsed time.
Suspension can delay execution. Saved encrypted drafts survive locking; other
unsaved page state does not.

An encrypted replacement captures every collection through its existing owner,
including local recovery collections, and writes a fresh encrypted destination.
An exclusive destination lease prevents other tabs opening it during verification.
Original files use bounded provider batches; digest duplicates share bytes without
merging provenance. Read-back compares every collection and original with the
capture and rechecks the source records. Missing files, changed records and
uncertain writes remain explicit. Metadata is attempted once; only missing file
bytes can be retried. Interrupted copies remain available for inspection.

The original workspace remains unchanged until deliberately deleted, and its old
passphrase still works. Portable backups use their independent envelope and
passphrase, not working workspace keys. A tested external backup can restore into
a new workspace if the working passphrase is lost; no backup means those encrypted
records cannot be recovered.

The selected Case identifier lives only in the current page's memory. Its
read-only context uses the canonical Case store, refreshes after Case writes in
the same tab or when the tab regains focus, and clears on reload or sign-out.
This selection neither changes the Case nor authorises a network request.

## Data model and evidence semantics

Stored records retain their own provenance, observation time, completeness,
truncation and limitations. Imported, analyst-authored, provider-reported and
collected evidence remain distinct. Missing or unreadable storage is reported
as unavailable; it does not become an empty collection or evidence of absence.

Cases have individual UUIDs and can share a canonical registrable domain.
Current Cases can retain
the exact normalised submitted hostname on each new evidence snapshot and the
observation time and explicit review deadline of a response route. Analyst
decisions can retain confidence and its basis. Migrated historical Cases
may retain null or unknown values because WHOISleuth does
not reconstruct historical input from weaker fields. Case response histories
are append-only and bounded. Pins and sightings keep unknown observation times
as null, independently of the time the record was saved.

Workspace archives contain Cases, bounded analyst review state and saved Case
views. Historical readers add missing sections without inventing decisions or
observations. The generated [Case contracts](case-contracts.md) and the
`npm run schema:inventory` report identify exact current and supported versions
for each collection and archive. Other historical formats and future
versions are unsupported.

Native HTML fingerprints use algorithm 2. Public algorithm-1 baselines retain
their hashes and remain readable; HTML-derived comparisons across algorithms
are unavailable rather than a match or a change. Refresh a baseline deliberately
to use the current parser. Exact favicon-byte comparison remains separate.

Saved Bulk results and Watchlists preserve explicit page and favicon collection
outcomes for comparisons; historical outcomes remain unknown. Failed or partial checks stay
visible without replacing a usable Watchlist baseline. Retained relationships
preserve each contributing source's identity, state, observation time and
completeness. Unknown historical provenance stays
unknown, and a partial source can still support an exact positive pivot. The
archive versions these sections independently; its outer format is unchanged.
An undated pivot's retention event is labelled as an analyst action, never as a
newly dated source observation.

## IndexedDB behaviour

The browser adapter provides:

- one versioned database and manifest per workspace for its bounded collections;
- exact keyed reads rather than full-database scans for ordinary operations;
- transactions for multi-record changes and archive application;
- deterministic record and byte accounting before writes;
- quota-aware failures that preserve the prior committed state;
- bounded retries for concurrent-tab conflicts;
- explicit deadlines instead of indefinite waits;
- non-destructive future-version refusal; and
- deletion and clear-all operations owned by the relevant workspace surface.

All untrusted stored and imported values are bounded before expensive
normalisation or merge. Accessors, sparse arrays, custom prototypes, excessive
nesting, oversized collections and unknown envelope keys fail closed. Returned
domain graphs are detached from caller-owned input and frozen where their
contract promises immutability.

Post-write failures do not report a committed mutation as absent. Concurrent
updates use the collection's revision and conflict policy rather than silently
overwriting a newer value. A failed read or quota error remains visible to the
interface.

## Migration from legacy browser storage

On the first authenticated load after the IndexedDB transition, and after the
review below when one is needed, WHOISleuth:

1. reads each supported legacy local-storage document within its byte and
   structure limits;
2. normalises only versions explicitly supported by that collection owner;
3. writes the bounded records and migration manifest atomically;
4. verifies the committed manifest and record identities; and
5. leaves the source documents untouched.

IndexedDB becomes authoritative after successful migration. Later writes do
not automatically rewrite the retained legacy documents. The Dashboard can
deliberately overwrite those copies in the current formats, subject to
local-storage quota. This is not a downgrade: an older build must already read
those formats. To keep a way back, use the backup described below or in
[Upgrade from 2.14 to 3.0](releasing.md#upgrade-from-214-to-30).

A malformed, unsupported or future source never triggers an empty replacement,
reset or deletion. Browser-store future versions are preserved without write.
Portable future archives are rejected before preview or merge.

## A section that a newer version saved

Each collection states what happens when its saved format is newer than this
version. Watchlists, saved Case views and investigation templates close only
themselves. Every other collection closes the whole workspace, because other saved work
refers to it, or because a result or backup could look complete without it. If a newer version saved the Watchlists, for example, then Cases, Brands and the other saved
collections still open, and the workspace is **read-only**.

A short notice on every Console page names the closed section and says to use the
version that saved it. Its details give the saved format, the newest format that this
version reads and the number of records its metadata states. Those records are not
read or checked, and the section shows as unavailable, never as empty. The details also
name any collection that was never saved in the workspace.

A read that includes a closed section is refused in the page, before anything is
requested from the browser database or the local application. Reloading does not open
the section, so the Dashboard, Monitor, Bulk and Discover name it apart from reads that
failed, and offer another attempt only for those.
A section that a read-only workspace never had is treated the same way, for example Cases
in Lookup, Case drafts, Brand Profiles or website snapshots. Bulk plans no reviewed retry while its saved
selection is unread or hidden by filters, because neither means that nothing is
selected.

While the workspace is read-only:

- nothing is saved, imported, restored or added, and older collections are read
  without being converted;
- no workspace backup, encrypted copy or legacy rollback copy is prepared, because
  each would leave the closed section out;
- original files kept with Cases can still be opened, and none is replaced or removed;
- an unfinished Case form stays only on its page, and says so; and
- exports of single collections, such as Cases, still work.

Open the workspace with the version that saved it to use the closed section, to
change anything or to make a backup. That version finds every record as it was.

This does not relax any other check. Every collection that opens is read and
verified first. The whole workspace is still refused if a record is damaged, if the
metadata of the closed section is malformed, uses another encryption or names a
retired format, or if any other collection is newer. The same applies to a newer
database, workspace file or archive, and to a workspace where nothing but the newer
section is saved. An encrypted workspace must also still hold every collection.
A newer section that exists only as an older browser copy, and was never saved in the
workspace, is refused as a whole too.

The check runs when a page opens the workspace. A page that was already open when a
newer version converted a section in another tab can still save other collections,
each against its own revision, but cannot read or replace the converted one.

## Review before an earlier workspace is converted

The Console reads and checks an existing workspace before it writes to it. If
opening the workspace would convert saved records, it stops at a review instead.
It also stops when adding a missing collection would close saved work to 2.14.
For example, a workspace that has Cases but no Watchlists would gain an empty
Watchlist collection in schema 9, which 2.14 refuses. A new workspace, one that is
already current and one without any saved records open without a review.

The review lists each collection that changes, with its saved and current format,
and says whether 2.14 can open the workspace afterwards. Until you choose
**Convert and open**, nothing is written, and other Console pages cannot open the
workspace. An encrypted workspace is reviewed after each unlock, and **Leave
unchanged** locks it again.

Your choice covers only the data that was reviewed. If the workspace changes
first, for example in another tab, nothing is converted and a new review appears.
The conversion is one atomic write, so either every listed collection changes or
none does. Damaged records and a missing collection that should exist are refused
before any review, as before. So is a newer format, except in a section that
[can stay closed on its own](#a-section-that-a-newer-version-saved). Such a workspace
opens read-only, so there is no conversion to review.

Older copies in local storage are compared once more while the new records are
being saved. If one was changed, removed or added by then, nothing is saved. A
review appears if the current data needs one. A backup is refused in the same way
if a copy changes while it is prepared. No browser lock covers local storage and
IndexedDB together, so a change in the instant that the save completes is not
converted. It stays in the older copy, which is kept.

In a browser, the review offers a backup for 2.14. It is an ordinary workspace
archive, except that Watchlists keep the format and records they were saved with.
2.14 can import it into an empty workspace, while a backup made after the
conversion holds Watchlists that 2.14 cannot read. A workspace without Watchlists
gets an empty section in schema 7. An encrypted workspace offers only an encrypted
backup.

The backup has the same gaps as any workspace backup. Original Case files,
evidence-first Cases, unfinished Case drafts, saved review positions and
certificate-search history are not in it. The review names those that this
workspace holds. The conversion does not change original files, so their file
groups can be downloaded afterwards. If 2.14 could not open such a backup, none is
offered. Leave the workspace unchanged and make the backup in the version that
saved it.

The local application shows the same review, but its way back is a copy of the
stopped workspace folder. Its
[`--check-contents` command](../packages/local-application/README.md#storage-and-recovery)
gives the same answer before you start it.

The browser database has its own container version. A database from before the
release that first kept original files gains an empty file store as soon as this
version opens it, before the review. Its saved records do not change, but the
release that created it can no longer open it. Version 2.14 can.

## Workspace export, import and recovery

A workspace export is a deliberate local download. Its versioned manifest
records the selected sections, codec, counts, byte totals and ordered SHA-256
digests. Digests detect corruption or mismatched content; they do not establish
authorship, truth or confidentiality.

The record collections are captured together in one IndexedDB read transaction.
Colour theme, reading density and decorative effects are browser-wide preferences;
the Appearance control applies them without changing evidence or collection. Density
and effects stay on this browser and are not included in workspace backups.
Theme and active-profile preferences are read separately from their scoped storage;
the exported active profile must exist in the captured profile collection.
Backups use compact JSON, with a 32-MiB archive limit and a 5-MiB limit per
section. Previously formatted JSON backups remain readable. Encryption adds
base64 encoding and authenticated-envelope metadata to the file size.

Import validates the complete envelope and section checksums into a page-local
snapshot. Selection previews reuse that snapshot and reread local records;
application merges with current records inside the storage transaction.
The preview reports additions, conflicts, skips, unavailable sections and
unsupported versions. A merge that would prune Case evidence requires an exact
Case change review against the current saved records. A relationship section is
blocked if adding it would remove saved groups. Omission does not delete local
data. A skipped active-profile preference is left unwritten, even when another
settings value is imported.

The recommended portable backup wraps the ordinary archive with
PBKDF2-HMAC-SHA-256 and AES-256-GCM in the browser. The passphrase and derived
key are not persisted or sent. The encrypted envelope remains version 1 and
authenticates its embedded supported workspace document. Encryption protects
the downloaded file while locked, not the active IndexedDB database, an open
Console, a compromised device, a malicious extension or a weak passphrase.

An explicitly labelled unencrypted export remains available. Separately
downloaded archives remain under the user's retention and deletion control.

## Capacity and storage pressure

Collection-specific limits are enforced before accumulation. WHOISleuth does
not assume the browser's available quota and cannot guarantee that every
browser or private-browsing mode will persist IndexedDB. The interface reports
quota, blocked, unavailable and timeout states and does not prune evidence
silently.

JSON storage and archive readers derive aggregate parsing work from those
byte limits, while retaining independent nesting and per-container limits.
The writer checks the same admission policy before committing; adding an
ordinary field does not require another hand-maintained object-count allowance.
Bulk sessions can retain up to 2,000 rows when the complete store fits 4 MiB.
Schema 5 stores identical row Profile context once on the session; mixed contexts
remain per-row. The collection reader restores complete rows before application
use. Schema 4 still requires its original explicit row context.

Brand Profiles can retain up to 100 profiles in a 4-MiB collection; profile-file
imports allow 32 MiB, including formatting and export metadata. Imports also
enforce record, nesting and text limits.
Keyword campaigns live in the same Brand records: up to 20 campaigns per Brand,
20 positive and 20 negative literals per revision, and eight previous revisions
with an older-omission count. The aggregate byte budget still applies. Edits use
an exact saved-revision guard; imports reject conflicting copies of one revision.
Earlier Brand schemas remain readable without invented campaign intent. Saving
or reaching a campaign's start/end time does not request a feed or enable collection.

Cases retain up to 500 records in a 4-MiB collection. Case-file imports allow
16 MiB for formatting and export metadata, without increasing the stored-data
allowance. CLI working files use this same Case format and reject mutations
that would shorten earlier evidence to fit.

Histories are stored in the same atomic collection records. The browser
validates the full collection and checks the current manifest before writing.
For a plaintext edit that keeps the same keys and order, only changed records
need writing. Moving a Case to the front also updates the affected positions
in the same transaction. Encryption, migration and other reordering still
replace the full collection. Normalisation and storage-pressure reporting
perform no network operation.

In larger watchlists, a review, a watch context edit or a resolved Inbox item
rewrites only its own part of the list. The page can do this while the stored
records are the exact version that it opened or saved last. It reads and
verifies every stored byte again, and compares the whole manifest. The lists in
memory are locked, so they cannot differ from that version. Every other record
and column then stays as it is stored, and the result is the same as a full
update writes. The registered collection makes the change; a caller supplies only
the lists that it was shown and the edit.

The full update still opens, checks and packs the whole collection, in a local
worker when it is large. It is used after a change in another tab, for an earlier
format, for more than 200 domains at once, for lists that await recovery, and
when the edit does not fit without shortening detail, which can change several
lists. It also gives the reason when an edit is refused. An edit that changes
nothing writes nothing. Every other save of an encrypted workspace encrypts all
lists again with new nonces, including lists that did not change, so two copies
of the stored data do not show which lists stayed the same.

## Separate storage boundaries

Optional hosted monitoring is not part of the ordinary browser workspace. It
stores only its documented compact application-encrypted projection and
bounded object metadata under operator control. Disabling monitoring does not
delete retained ciphertext.

CLI files, downloaded exports and optional rendered captures are also separate.
They remain on the operator's filesystem until the operator deletes them and
are never copied into IndexedDB automatically.

See the [privacy notice](../PRIVACY.md), [threat model](threat-model.md) and
[operations guide](operations.md) for disclosure, security and hosted-retention
details.
