# Keep and recover originals

[Application guide](application-guide.md)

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

When you import a rendered capture and choose to retain its originals, the Case gets
one file reference for the manifest and one for each attachment that the manifest
declares and your files match. Captures that share the same bytes keep their own
observation times. Selecting equal copies of a file adds no references. A Case holds
up to 128 file references, and an import that needs more saves nothing.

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

---

[Application guide](application-guide.md) · Next: [Interpret evidence](application-interpretation.md)
