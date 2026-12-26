# Read and retain a Lookup

[Application guide](application-guide.md)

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

A caveat that covers several facts is stated once for their group, and an
unresolved question appears under the fact it affects.

**Key facts** shows the registrar, registration dates, statuses
and nameservers, then the IP addresses, final website origin, HTTP status and TLS
certificate. Each value names its source and state. The registry runs the
domain ending, and the registrar handles individual registrations. Registry
RDAP is the registry's registration-data service; registrar RDAP is a separate
publication if the registrar provides one. Key facts uses registry RDAP before
WHOIS and labels values that were not collected or not reported. It leaves out
values from a publication that names another domain, and from RDAP that names none
when WHOIS names this one. It marks a value incomplete if its source names no
domain or may have omitted part of it. The CLI shows
the same list under **Key facts** in terminal Lookup and `view` output.

If the registration decision came from RDAP or WHOIS, the DNS summary shows the
DNSSEC status that publication states, and only if it names the domain. A
registration disclosure request likewise uses registry RDAP and registrar RDAP
only where each one names the domain.

If the registry answers but the registrar times out or limits requests, WHOIS
still shows **partial**. Lookup, the CLI brief and saved Bulk results can use
the registry's creation and expiry dates when the registration decision
confirms them. A conflicting reply does not qualify.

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
saved as dated checkpoints. Registration values are offered only when the RDAP or
WHOIS publication names the Lookup's registration domain; otherwise the panel says
why they were not used, and the Case snapshot leaves them out. The snapshot also
leaves out a registrar or nameserver list that the publication marks as truncated,
or that comes from a failed or incomplete source. It keeps a registrar from the
registry's WHOIS answer if only a later referral failed.
Internationalised names match only in their ASCII (`xn--`) form. If a save fails, your selection
stays for another try; a new Lookup clears it.

Only a complete page inspection can establish that a page cue was not observed.
A partial page can retain a positive observation, but cannot confirm absence or
change. Replayed registry nameservers stay with the registrable domain, separate
from exact-host DNS. Replay uses WHOIS when it names the registration domain and
RDAP does not, and compares complete sets from the same registration source.
A dated fact from a partial publication that names the domain may be pinned as
partial context, but is not used as a complete observation. If a source names
another valid domain, its source note says which. Publications that do not name
the domain, and unscoped DNS fallbacks, remain visible but do not become Case
registration evidence.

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

---

[Application guide](application-guide.md) · Next: [Discover and triage candidates](application-triage.md)
