# Review links and files guide

[Application guide](application-guide.md)

### Review links and files

To check a link or pasted text without signing in, use the public
[Link Inspector](https://www.whoisleuth.com/link-inspector). After **Review
links**, a summary puts the name shown to you, the site named by the link and
any addresses written inside it side by side. An address inside a link was read
from its text, not followed, and comparing names isn't a safety or ownership
check. Pasted text gets a short count of the links reviewed, with each link
and the link it was found in listed below. **Show a fictional example** opens a
separate review beside the field without changing your input or result. The
inspector does not open those addresses or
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

#### Compare a set of reported messages

When several people report the same campaign, open **Lookup → Review supplied
material → Compare a set of reported messages** and add 2 to 12 emails, texts,
calendar files, QR code images, PDFs or Word documents. You can paste a message
as text.

Each address appears once, with the files that contain it and how it appeared: a
displayed name, a match in extracted text, a link in the file, an address inside another
link or a QR code. Each entry gives the file and its page or message part.
**Only where a displayed name and its link differ** narrows the list to names
that do not match their link.

- Extracted text may include the destination of a link even if the reader saw
  only its label. The comparison does not open links.
- Identical files, and the same attachment in several messages, count once as
  support. Every supplied file stays listed.
- A file that could not be read completely is marked. An address missing from it
  is not evidence of absence.

Files are read in this tab and nothing is saved. Leaving the page, locking or
switching workspace clears the comparison. **Use in Lookup** fills the form
without starting it. To keep a message, review that file on its own.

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

---

[Application guide](application-guide.md) · Next: [Read and retain a Lookup](application-evidence.md)
