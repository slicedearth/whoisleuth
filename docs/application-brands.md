# Review brand coverage

[Application guide](application-guide.md)

## Brands

A Brand Profile records what you own or approve and how it should be configured:
official domains, approved partners, allowlists, mail expectations, certificate
baselines, protection attestations, suppressions and change windows.

The active profile and what it covers appear above the views: its official and
partner domains, allowlist entries and preferred TLDs. **Change profile** is
there when you have more than one.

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

### Compare a planned change with what Monitor recorded

Record an approved change window in the profile's expected domain settings. Then
open **Tools → Compare a planned change**, or follow the window from the
calendar, and choose the DNS change rehearsal for that domain. The comparison
reads your saved watchlists and separates:

- **Differs from the plan**: a planned field shows another value.
- **Changed outside the plan**: another field changed on the same domain, such
  as a new mail record during a nameserver migration.
- **Equals the plan**: an observation after the rehearsal has the planned value.
- **Could not be compared**: the reason is given for each check.

A time inside the window does not approve a change. Nothing is marked as
reviewed, no reminder is cleared and every waiting change stays in Monitor. The
rehearsal is read in this tab and is not saved.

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
3. Review delegation, DNSSEC, mail, replacement TLS public keys and planned
   addresses. The domain itself (the apex) is checked automatically when
   its addresses are in the plan. Select each other planned hostname under
   the same parent. The review lists any you missed and blocks an overall
   match. Measurements must follow the rehearsal and be no later than
   their own file and the review. Conflicting answers at the same time,
   missing samples and incomplete answers cannot establish a match. For a
   domain or service hostname, supply a private saved Lookup with both A
   and AAAA answers. If you intend to serve only one
   family, the other needs an explicit no-data response from the resolver.
4. To check a claimed rollback, enter its time with a timezone, after the
   rehearsal and no later than the review. Rollback checks compare only
   measurements after that claim with the previous values, including the
   previous public key. A planned DNSSEC or mail change still needs a check
   if the previous set was empty. If DNSSEC is unchanged and the rehearsal
   has no previous DS records, DS is shown as not planned and is not
   compared. Rehearsals can record when the registry
   explicitly reported an unsigned delegation or the resolver returned no
   MX data. An empty list without that evidence remains unverified.
   A shortened nameserver list cannot establish rollback. Rehearsals keep
   up to eight names per source. A service hostname can have a complete
   address baseline even when its parent delegation is incomplete. Older
   incomplete rehearsals without that evidence cannot confirm or rule out
   an address rollback. New exports record completeness separately for
   nameservers, DS, MX and each address family. A partial answer for one
   record type cannot disqualify a complete answer for another.
   If the registry and resolver previously listed different nameservers,
   each is checked against its own list. Direct samples have no common
   previous set to compare in that case. For addresses, two explicit
   no-data answers establish an empty previous set. A timeout or an
   unqualified empty list does not.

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

Use a registrable domain for **Current settings**. The review skips subdomains
rather than querying the parent instead. Keep active and retired DKIM
selectors to ten in total. For a website baseline, put the exact hostname
first in the official domains list, without a URL scheme, path or query.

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
- **Nameserver names** for each domain in **Domain controls**, which says how
  many share a parent domain. Their addresses are not kept there, so a shared
  address stays unknown;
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

---

[Application guide](application-guide.md) · Next: [Monitor changes](application-monitor.md)
