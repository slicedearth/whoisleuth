# Investigate one name

[Application guide](application-guide.md)

## Lookup

### Choose what to collect

On the Dashboard, **Open Lookup** carries your target and selected depth
into Lookup. No collection starts until you choose **Run lookup**.

![Lookup with a practice domain, Fast and Deep choices, Run lookup and Collection preflight.](assets/lookup-scope.png)

1. Enter a domain, IP address or autonomous system number (ASN). A list opens
   in Bulk. For a normal domain lookup, a pasted web address supplies the
   hostname. Addresses with credentials, unsupported schemes and ambiguous
   inputs are rejected.
2. Choose **Fast** for registration first. A domain may need a DNS fallback.
   Choose **Deep** for detailed evidence. The choices sit beside the target
   or below it on narrower screens.
3. For extra Deep checks, open **Optional sources** if available. If you paste
   a web address, **Collect the selected URL instead of the homepage** sends its
   path and query to the application server and the website, but not the
   fragment. Leave it off to use the hostname alone.
4. Open **Request plan** to check the sources and recipients, then choose
   **Run lookup**. The reserved name in the illustration is for practice only.

### Read the result

Check the host roles before comparing the registration, observations and
final website. When a fact has an open question, the question appears under
that fact with links to its sources. Follow one to read the evidence in place,
then choose **Back to question** to return to it. Under **Review checks and
questions**, **Focus on findings** brings disagreements and unresolved
items forward. Step through questions or choose **Show all**. Turn the
filter off to restore the previous overview. The evidence itself does not
change. **Export** describes what each download contains and who can
read it; check the destination and contents before sharing.

After a result appears, **Lookup options** reopens the analyst question,
optional sources and request plan. The query and depth stay visible.

In a long result, the navigation bar shows the subject and the current
section. Use the subject link to return to the overview. Choose **Full report**
to see all sections together or print the report. Choose **One section** to
return to the tabbed view.

When comparing two answers, read both values: highlighted parts show where the text
differs. An unavailable answer is not an empty value.

For an unfamiliar abbreviation, choose **Explain terms** after the key
facts. Choose **Browse the full glossary** to search definitions. Press Escape to return to the
same place without leaving the result.

### Compare or present a few facts

1. Choose **Select facts** under **Key facts**, then tick the facts to keep on
   the shelf. On a narrow or short screen, choose
   **Review** to read the selected facts. **Go to field** focuses that fact
   in the overview. **Return to shelf** brings you back to the same item.
   Use **Remove** for one fact or **Clear shelf** for the whole selection.
2. Read **Checked** as the time the source was observed. A creation or expiry
   date describes an event, not the check. **Check time not recorded** means
   there is no usable source timestamp.
3. Choose **Present facts** before sharing the tab. Only labels appear until
   you choose **Reveal**. Select **One at a time** to move with **Previous**
   and **Next**. Changing facts or layouts, choosing **Hide all** or leaving
   the tab conceals the values and sources again.
4. Stop sharing before choosing **Return to full Lookup**. The shelf clears on
   a new result. It doesn't edit saved evidence or redact an export.

In **History**, use **Highlight source** to follow the same source
between the map, relationship list and timeline. A matching name alone
doesn't link records. **Clear highlight** returns to the full view.

### Compare results in this tab

Use **Keep result** on a completed host, IP or ASN Lookup. On a phone, open
**Workspace → Investigation panel**, choose **Work** and keep the current result.
Keep up to six results and select up to four to **Compare**. Switch between
**Values** and **Source coverage**. Select a value to inspect its source, or
choose **Edit selection → Resume** to reopen a kept Lookup without a new request.

**Add to tray** collects individual facts. The panel, its notes and its brief
are temporary. Reloading, switching workspaces or leaving the console clears
them. Use **Keep in Case** to retain evidence in your workspace.

### Troubleshoot a result

| If you see… | Check this first |
|---|---|
| No website details | Check the selected depth. Fast doesn't visit the site. |
| Sources that disagree | Open **Source quality → Compare source outcomes**. Compare their times and which question each source answered. |
| An incomplete result | Read that source's **Limitations and scope** before deciding whether a new request is necessary. |

**Request plan** lists the sources that will run for the target and this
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

---

[Application guide](application-guide.md) · Next: [Review links and files](application-intake.md)
