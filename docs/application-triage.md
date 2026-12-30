# Discover and triage candidates

[Application guide](application-guide.md)

## Discover

Discover offers three ways to find candidates:

- generate lookalikes from a domain, Brand Profile or your own dictionary;
- search Certificate Transparency logs and compare the returned names; and
- search one registry's RDAP service by nameserver.

No Brand Profile is needed to generate names from a brand label or registrable
domain (the part you register, such as `example.test` rather than
`shop.example.test`). Generation supports multi-part suffixes such as `co.uk`.
Use the domain ending in the **TLDs** field, such as `example` in the fictional
exercises. Generation does not quietly shorten a subdomain or URL to a
different seed. **One example from each family** shows what every selected family
does to a fictional name before you generate a list. Each candidate records how
it was generated. A custom dictionary
stays in the current tab. Only selected candidates enter the Bulk queue.
Lookalikes and Name ideas can also pass the generated set within that tab
to show coverage, including excluded names. Bulk does not scan those names
unless you select them. Use Back from Bulk in the same tab to return to a
complete generated list and your selection. Current exclusions still apply;
generation settings reset. A reload discards the list.

Without a Brand Profile, **Visual match to seed** names the input a candidate
resembles. It is a generation cue, not evidence of a connection between sites.

On a phone, expand **Filters and sort** to narrow the candidates by mutation
family or change their order. Select a name to show the available actions.
Use **Save to shortlist** to keep selected names without collecting a Lookup
or creating a Brand Profile. It appears above the separate Brand review action.
Existing shortlist evidence stays unchanged; new
entries have unknown availability and no score. Open the shortlist in Bulk
and choose **Load for scan** to review the queue before starting collection.

To measure review yield, select generated lookalikes and open **Calibrate
lookalike review yield**. Start a sample, label only candidates you have reviewed
and download the dataset if you want to run `whoisleuth lookalike-calibrate`.
It contains sample IDs, dispositions and mutation families, not domains or
notes. One candidate can count in multiple families. The counts describe the
chosen sample, not detection accuracy across unreviewed domains, and do not
change generation or ranking. A new generation starts a fresh sample.

**Popularity list** marks candidates that appear in a ranked domain list you have
downloaded, such as a Tranco CSV, with the rank the list gives them. The list
stays in the tab and is never uploaded. Candidates that continue to Bulk carry
their rank and the list's SHA-256, which the CLI reports for the same file, so a
rank can be cited against the exact list. Bulk can save the rank and digest
under **Analyst context** in a Case. If that Case is full, Bulk still refreshes
the evidence and tells you the rank was not saved. Import preserves existing
list slots and reports incoming ranks that do not fit. Public packs leave
retained ranks out. A rank does not make a candidate safe or connect it to the brand.

**Excluded by exact profile match** lists candidates hidden by the active
profile's official, partner or allowlist entries, with the matching declaration
for each. Exclusions match exact names only, and an excluded domain is not marked
as safe.

A certificate log entry shows that a certificate was issued for a name, not that
it is in use today or who controls it. Where the certificate source publishes no
log time for some certificates, Discover and Bulk show their validity starts
separately as context. Observed dates, including Bulk CSV, remain log times. Shared certificates and similar names are
leads to review. Nameserver search covers only the selected registry, so it is a
partial list rather than a complete reverse lookup.

## Bulk

Bulk compares many domains at once: up to 500 in Fast mode and up to 50 in
compact Deep mode. Each domain is a separate request, so progress and pacing stay
visible.

When a scan finishes, its inputs shrink to one line with the outcome counts so
the results come first. The result views, filters and current selection stay in
reach above the rows. The heading says how many rows the filters hide, and the
selection line says how many selected domains an action would leave out. **Edit inputs** reopens the domain list, and
the scan button runs the same list again. Loading a new list from a group or
file opens the inputs. Opening a saved session shows its retained results
without collecting again.

In **List**, select a domain to fill the Lookup form without collecting.
For more than 100 results, use the arrows to change pages. The up arrow
takes you to the first result on the current page. On desktop, mark rows
across pages to compare up to four results or review up to 100 together.
Filters hide marks without clearing them. Only marks matching the current
view count towards these actions. Marks and column arrangements stay in
this tab, not in a saved session.
**Risk factors** explains the retained assessment and whether a Brand Profile
was used. **Show details** reveals secondary fields on compact screens.
The **Website** field distinguishes not collected, incomplete, unavailable and
unknown evidence; it does not infer that a site is absent.
**Back to Bulk results** restores the in-memory
batch, the originating List row and its open details without rescanning.
Reopen **Shortlist** near the result controls. A reload discards this temporary
return context; use a saved session to keep results for later.

Filters separate registered, unregistered, inconclusive, failed and
source-limited results. Candidates from a Certificate Transparency search show
their earliest and latest certificate observations, and are marked **Certificate
logged before current registration** when the earliest predates the registry
creation date by more than 48 hours.

Relationship summaries name the exact field behind a shared address, nameserver,
mail server or certificate; shared infrastructure is common and does not by itself
link domains.

With exactly two results or two shortlisted results, **Domain comparison** shows
every compared field. **Show rows** narrows the table to recorded differences or
to unresolved rows (conflicting, one-sided, not recorded or unavailable
evidence). In a live Deep batch, a complete DNS answer can be compared even if
another query failed. Saved sessions keep the DNS summary, not each query's
outcome, so reloading a partial result can leave more rows unresolved.
The totals and **Export comparison** always cover every row, and a
new pair starts from all rows. An empty Differences view is not equivalence
while unresolved rows remain. **View result row** opens that exact retained
result on its page of the current list without changing filters, sort, saved
views or the shortlist. If the current filters exclude it, Bulk says so and
offers **Show only this result**. If your own sort or filter changes move it to
another page, the list says which page and offers to show it there. **Return to
comparison** goes back to the same comparison choice and link while the same two
results are still compared in the same order; otherwise it says the comparison is
no longer shown. If the results have since been replaced, nothing is opened.

You can save Bulk sessions, named views and per-domain review state. Saved
sessions contain your targets, so treat them as investigation data.

- **Load** restores a saved session's results without collecting again.
- A named session on Dashboard opens its recorded results directly. If the tab already has Bulk work, choose whether to replace that working view. Saved records are not changed. **Edit inputs** opens the queue for a new scan.
- **Resume unstarted** keeps those results and collects only the domains that
  have none.
- **Retry errors** repeats only the confirmed batch of failed rows (up to
  200 Fast or 50 Deep). **Deep rescan selected** requires at most 50 rows.
- **Review retry plan** lists the reason for each target. Staleness uses
  each row’s observation time, not the session start. Missing or future
  times are unknown and do not trigger a retry by themselves.
- A changed registration decision can replace a row even when fewer sources
  responded. If a retry failed or lost coverage, open **Why results were
  kept** to see which domains kept their earlier evidence and why.
- If the server reports an exhausted usage allowance, the queue stops.
  Check the retained rows before resuming when the allowance resets.

Selected rows can continue to Cases, exports or response preparation; selecting
them does not contact any provider.

**Save selected** previews adding the selected domains to a Monitor watchlist
while keeping its other members. **Save to Monitor** previews replacing the
watchlist, listing exactly which members are kept, added or removed. Both need
your confirmation, and a watchlist changed in another tab needs a fresh review.

Selected CSV exports include a manifest with the exact selection, filters, source
states and observation times. Exporting does not refresh evidence.

---

[Application guide](application-guide.md) · Next: [Review brand coverage](application-brands.md)
