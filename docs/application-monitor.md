# Monitor changes

[Application guide](application-guide.md)

## Review inbox and monitoring

**Review inbox** brings together changes, evidence gaps and due follow-ups, with
Campaigns and Relationships alongside. Choose a queue using the buttons above
the results or, on a phone, the list above **Advanced filters**.
**Monitoring** holds Watchlists, Timeline,
Certificates and Custom rules. When Cases exist, Case reporting, decision
summaries and the follow-up calendar sit under **Case reports and follow-up
tools**.

After opening a Case from a focused Watchlist history, choose **Return to
Watchlist history** or use browser Back to recover the same list and domain.
This return only works in the same tab while the view is still available.

In **Campaigns → Brand campaign cohorts**, select an exact Case-linked Brand
Profile and open **Check a reported domain**. Choose one retained Case to see
direct shared values with other scoped Cases. The check does not use connected
favicon clusters or registrar timing groups as direct links. **Set aside
common infrastructure** lists Cases supported only by values marked common in
the retained evidence. Incomplete views remain incomplete; nothing is added to
the campaign or a response packet, and a lead is not proof of common control.

The Dashboard and the review inbox use the same queues, order and counts:

- **Needs action** holds work without a decision, and work whose review date or
  decision has run out.
- **Changed since review** holds only items that you decided on before and whose
  evidence has changed since.
- **Waiting on** lists open evidence requests, provider follow-ups and pending
  decisions, each with its reason and a link to the record. An item can appear
  here and in **Needs action** at the same time, and only recorded deadlines are
  shown.
- **Reviewed** holds resolved items whose evidence is still the same.

Urgent work and dates that have passed come first. A check that found no change
stays in the history and does not become a review item. When the display bound
is reached, actionable and changed items are selected before waiting items, and
waiting items before already reviewed items. The cap does not delete review
history, and displayed counts do not cover omitted items.

Each view names the saved records it opens. If a collection cannot be read, its
counts show as unavailable rather than zero; reload to try again. Use **Search**
(Ctrl/⌘ K) anywhere in the console to find a page or a saved record. **Storage and
display** shows where saved records are kept. The backend label and the public
homepage link sit beside it above the page heading.

### Watchlists

A watchlist opens with its name, when it was last checked and what is waiting for
a decision. **Changes awaiting review** comes first, followed by its history. The
activity chart, saved conditions and list management follow, so routine review
stays near the top on a phone. A check that covered only some of its fields says
which ones, and counts registration answers separately from web comparisons.
A scheduled run can finish successfully even if some page or favicon comparisons
are limited. **Not recorded** means the saved check lacks the count, as with
older scheduled histories. **Not collected** means a Fast check did not collect
website evidence.

### Review a change that several domains share

When two or more domains in a list changed in the same way at the same check,
**Shared changes** shows them as one row with their common earlier and later
values. Choose **Compare** to open all of them together:

- **Common values** lists the fields that match, and the number of domains that
  share all of them.
- Domains that differ are named with their own values.
- Domains without a comparable value are listed separately. That does not show
  that nothing changed.

A group whose domains share only the changed field is labelled **Same field
only**. That is a lead, not a shared value. Values that may have been shortened
are never treated as equal.

A group never records a decision. Mark each domain, for each Brand that watches
it, from the list below. If its evidence changed after you opened the group, the
review is refused and the current changes are shown. The Review inbox links a
domain to its group.

### Changes awaiting review

Watchlist history keeps the last 12 checks, so an older change leaves it. Every
check shows its date, totals and limits. When a history holds more than 50
changes, open a check to read them; a check with more than 25 shows them in
pages. A list with more than 100 domains has a **Find a domain** search above
**History focus**, which lists the first 100 matches. An older change is
not lost: **Changes awaiting review** keeps each one until you
mark it as reviewed or remove its domain or list. It shows the first value and
up to four later values. An ellipsis marks a place where a value was left out or
not recorded. A change that went back to its earlier value stays listed. A check
that failed or was incomplete neither adds nor clears a change.

Each time is when that domain itself was checked. Another domain in the list can
have been checked later. If the domain's own time was not recorded, the change
says so instead of using the time of the list. **Still the same at the latest
check** means that a later check found an equal value from the same source. If
the latest check shows a different value, or could not answer, the change says
that instead.

A change to a risk score needs two scores from the same known version of the risk
model, and the change names that version. A switch to another version is not a
change. A score from another version does not confirm, contradict or reverse an
earlier change. **Model not recorded** marks a score change that was saved before
the version was kept, and no later check can confirm it.

A change to the score alone appears in the check history but does not open a
review. When something else about the domain also changed, the score is listed
with it. A score that cannot be confirmed can then stop the item from being
resolved in the review inbox. You can still mark it as reviewed.

- **Mark as reviewed** covers only the changes on screen. If a newer change
  arrived, or another tab recorded a review, nothing is saved and the current
  changes are shown.
- Each Brand that watches a domain has its own review. Resolving the item in the
  review inbox also marks its changes as reviewed; setting it aside does not.
- A **review date** brings a domain back when it passes, even if nothing changed
  or no check is saved. Move or clear the date to finish it.
- A hosted list has one shared review for everyone signed in to that deployment.
  It is separate from the reviews in your saved watchlists. A restore from
  hosted monitoring says how many domains still need your own review.
- Exports and backups carry the changes and your reviews. A copy of a list that
  you already have adds its changes only if its latest check is newer than the
  one here and it would not replace any domain's dated check with an older or
  missing one. It then adds every change that this list does not have, even one
  found before the latest check here. Any other copy adds no changes.
- A review in a copy, newer or not, clears a change here only if it covered
  exactly the same one. If that cannot be shown, the change stays.
- A list remembers the changes that you reviewed by short codes, not by their
  values. After many reviews, it can no longer tell whether some changes in a
  newer copy were among them. It then lists them and says how many may already
  have been reviewed.

When space runs short, the values between the first and the latest go first.
After that, a domain keeps the names of its changed fields, their times and the
number of changes, and says that detail was shortened. If even
that does not fit, the check is not saved and the earlier data stays.

Lists saved by earlier versions say from when changes are complete, because
changes that had already left their history cannot be recovered. A check time
saved before then can be the time when a Bulk result arrived, not when the
domain was observed. The saved record does not say which ones, so the panel says
that they are uncertain instead of guessing.

### Find evidence coverage gaps

Open **Review evidence coverage** to compare the active members of your
saved lists. Choose 24 hours, 7, 30 or 90 days. The window ends when you open
the review; choose **Use current time** to advance it. A result exactly at
either end counts. The same domain can be current in one list and missing
a dated registration answer in another.

Filter by the reason, a list or a domain. Only a conclusive registration
result with its own observation time counts towards coverage. Earlier
baselines and the time a Bulk result arrived do not qualify. Paused lists
are named separately.

**Include saved Case checkpoints** reads the Lookup facts pinned to Cases
in this workspace. The four extra counts use the exact observed hostname,
so a matching checkpoint can cover the same domain in more than one list.
They do not use the registration time, a list's check time or the date you
saved the Case. Select a count to see its gaps:

- **DNS** needs A and AAAA results in the same checkpoint at the same time.
  An explicit, complete negative answer counts as a check.
- **Certificate** needs the TLS leaf certificate fingerprint. That does not
  verify trust, validity or renewal.
- **Mail** covers recorded MX hosts, not mail delivery or policy. A checkpoint
  without an MX host cannot fill that gap.
- **Website** covers a page title at the host that supplied the inspected
  page. A check of a selected URL does not qualify.

Each type uses the latest matching checkpoint and its own source time.
Ambiguous or missing times, incomplete results and older formats without
qualified source times leave a gap. No matching checkpoint does not mean
that a service is absent. Reading the counts starts no checks and saves
nothing.

Open a domain to see its history. When a page shows just one list, **Review
page in Bulk** transfers those displayed members only, up to 20, to the
usual Bulk input review. It does not start a check, change the saved
membership or create a schedule. A Bulk check does not create Case checkpoints.

### Move lists without their history

Use **Export JSON** for a full transfer, including check history, or for the CLI.
**Export without check history** makes a separate browser file for starting new
lists from their current members, values, comparison baselines and Brand context.
Earlier checks and changes awaiting review stay behind. A recipient cannot use
this copy to replace an existing list or infer that nothing changed earlier.
Keep the full export if you need to recover those decisions.

If the receiving version cannot interpret a required part, update it or use a
full export. The app names any unfamiliar optional parts before you decide
whether to import without them. Lists paused for membership recovery always
need the full export.

### Watchlist storage

**Watchlist storage**, below the saved lists, shows how much of the 2 MiB for
all lists is used and how much of the room for changes awaiting review. Open
**Size of each list** to see how much of each list is current evidence, check
history and changes awaiting review. Reviewed changes keep some space until it
is needed, and are the first to make room. After a save, larger lists are
measured again in the background, and the panel says **Measuring…** until their
sizes are known.

- From 80 per cent of the room for changes, a notice says that the next checks
  can keep fewer values, and which list has the most waiting. Review changes, or
  export the lists first to keep the values.
- From 90 per cent of the space for the other data, a notice names the list that
  takes the most. A save that does not fit is refused, and the saved lists stay
  as they are. Export a list that you no longer need, then delete it to make
  room.
- Opened lists have a limit of their own. Many similar lists can come close to it
  while they take little saved space. A separate notice appears from 90 per cent,
  and names the list that takes the most when opened.
- The preview of a Bulk save, and that of a restore from hosted monitoring, says
  how many domains would keep fewer earlier values, and how many would keep only
  their changed fields, times and counts. A save and an import say so afterwards.
  If another list changes that effect before you confirm, nothing is saved and
  you review the save again.
- As long as such changes wait, a notice says how many domains are affected. An
  export or backup from before then still has the values.

A field lists four later values at most, also when there is plenty of room, and
counts the others. That is not a sign of a lack of space, so it appears only in
**Size of each list**.

These sizes come from the same rule that a save applies, so they can fall when a
list has many similar domains and rise when page titles or nameservers differ.

### Watch conditions

A watch reason can name up to six conditions that it depends on: still
registered or still not registered, the same registrar, the same nameservers,
no mail server, a website that is still parked, and no password field. Choose
them under **Domain watch reasons and priorities**, where a preview shows what
will be saved for each domain. Only a condition that the latest saved check
confirms can be saved. It keeps the time of that check and, for a registrar or
nameservers, the value and its source.

**What would this have brought back?** applies the same rule to changes that are
still saved. It lists each change that would have asked for a review, the
changes that the conditions do not cover, and what the saved history cannot
show. It is a check of past evidence, not a forecast.

After each later check, a condition is in one of four states:

- **Holds**: the latest comparable answer still matches. The panel says whether
  a check after the confirmation found this, or none has been made since. While
  a change awaits review, a return requires a later, dated match from the same
  source.
- **Matches the latest saved check**: the answer matches, but that check may be
  older than a change that you already reviewed, as can happen after you restore
  an older copy. It is not shown as a return, and it asks for nothing. A later
  dated check from the same source settles it.
- **No longer holds**: the domain moves up in the review queue until you mark
  the change as reviewed or update the watch reason. A change that went back
  before you saw it still asks for a review.
- **Could not confirm**: the latest check failed, was incomplete, used another
  source, was a Fast check of a website or mail condition, has no recorded
  observation time, or was not made later than a change that is still waiting,
  as can happen after a restore. This is never read as a change or as
  confirmation.

A Bulk response normally has no observation time, so Monitor keeps only when it
arrived. A change found that way still asks for a review, but its time is shown
as unknown. A later Bulk save that also has only its arrival time cannot confirm
the change or a condition, even with the same value. One with an observation
time can. So can a hosted or local monitoring check, or a Lookup saved to a list
that holds only that domain.

An explicit Null MX and an MX record that was not seen are shown as different
facts. A new page title does not show that parking ended, and no password field
seen on the checked page does not show that the site has none.

Conditions only add a reason to look. They never hide another change, move a
review date, close a Case or start a check. Checks in the browser run while the
application is open, a local monitoring cycle runs when you start it, and hosted
Fast checks cannot answer website or mail conditions. Conditions stay in the
browser workspace, its exports and its backups. They are not sent to hosted
monitoring.

### Monitoring workload plan

Watchlist History includes a monitoring workload plan. Set a default purpose and
cadence, then override individual domains without changing the saved watchlist.
**Combine active Watchlists** includes other lists in this plan. A domain in
several lists gets one check, with the highest saved priority unless overridden.
Review the selection before downloading: the file includes those lists, their
history and private context. Local runs accept up to 100 distinct registrable
domains and need at least one daily attempt per domain.

The capacity preview compares the selected cadence with the local UTC-day quota,
including a scenario where all weekly checks fall on one day. For a worked
example, open **Simulate local checks**. Choose 7, 30 or 90 days, how often a
local cycle runs, and an optional interruption starting at midnight UTC.

- The simulation starts with a fresh plan, all groups due at midnight. A cycle
  has up to two attempts. The quota resets each UTC day. Each attempt is assumed
  to finish within the time limit. Actual requests, delays, source failures,
  storage limits and cost are not predicted.
- Domains with the same mode and interval run together. The oldest due group
  goes first, with priority breaking ties and ordering members within a group.
  The next check is due one interval after that group finishes. An unfinished
  group resumes first. After 48 hours without progress it expires; a new run
  can begin an hour after expiry is detected.
- Each target has one slot per interval from the start. A slot counts as
  missed on the day it closes if no attempt in that slot belongs to a group
  finished by the end of the simulation. Attempts in expired or unfinished
  groups still use quota. A weekly slot still open at the end is not missed.
- Catch-up measures how long it takes to finish every group due on return once.
  Missed checks are not replayed. Open **Daily limits and missed checks** for a
  breakdown by day or by domain.

The simulation never starts a check, reads a local scheduler state file or
installs a schedule. Its window, cycle frequency and downtime are not exported.
Download the plan for the CLI's `monitor-tick`, which previews it offline and, only
with explicit network approval, runs one collection cycle with private resumable
state. No background schedule is installed, and the resulting Watchlist export
can be imported back here. Hosted monitoring is configured separately and uses
Fast collection, so it can report registration changes but not page or mail
changes. To review the changes in a local state file, use
[`monitor-review`](cli-specialist.md#review-local-monitoring-changes).

Watchlists retain up to 12 distinct nameservers in sorted order. A list of
12 may be a clipped observation, including in older exports. Watchlist history
and scheduled alerts compare only sets of 1–11 names. A capped or unavailable
set leaves the last usable nameserver baseline in place. Other fields can
still record changes.

Each member keeps the time of its own last check and the source of its
registration values. In a scheduled run that time is the observation time
supplied with the result, or else the end of that member's own lookup, not the
end of the run. RDAP and WHOIS can publish different values for the same
registration, so a switch between them is not recorded as a registrar, date or
nameserver change. A value without a recorded publisher cannot confirm a
change or a condition. The first named answer sets that publisher's baseline.
If an older condition has no recorded publisher, confirm it again from a named
answer.

If a scheduled result is older than a member's stored check, or differs from it
at the same time, the stored check is kept. That lookup counts as limited, so
the run is partial and its history shows how many results it could use. A run
that keeps every stored check adds no history event. A partial website check
does not reduce the registration count. History totals refer to membership at
the time of each check, even after a list is shortened for scheduling.

**Relationships** finds groups and similar pairs across saved website snapshots,
with paged results that keep every domain in each group.
If the latest observations for a domain disagree at the same time, the
comparison cannot choose a current profile. In **Website profile snapshots**
in Lookup, compare two distinct observation times. A field missing from a
clipped list or one with rejected entries is not evidence that it was
removed. Conflicting values for one technology, posture check or dependency
are incomparable, regardless of their order.

Importing different evidence under the same snapshot ID and identical
observation and save times stops the import. If newer records fill the
storage limit, check the clock before saving another snapshot.

The **Retained evidence gallery** compares PNG images or text files saved in
different Cases. Search Case titles, references, domains, file names or declared
sources (file contents are not indexed), then choose **Use as reference** and
**Use as candidate**. The **Comparison pair** stays above the results while you
search for the other side, and **Swap reference and candidate** reverses it. Open a
file's details to check its attachment ID, hash and stored times before comparing.
**Compare selected text** or **Open selected PNGs** reads only the two chosen
files. If an original cannot be opened, use **Reference Case files** or
**Candidate Case files** to inspect or restore it, matching by hash rather than
file name. Changing either file or its source clears the comparison. Comparisons
do not save anything or classify threats.

In screenshot region search, choose **Compare without a logo or shared
component**. Add up to four masks inside the crop using pixel coordinates or
the drawing control. Compare the full and masked results. Direct matches rank
first; repetitive or low-detail regions may be inconclusive. A mask excludes
samples from matching, not pixels from the previews. Check Case destination
evidence independently, particularly when sites share templates. Rate the
first five suggested files for each search to see how many were useful or
false leads. Files without enough detail are counted separately.

In the gallery’s **PNG images** view, **Find a screenshot region in Cases**
starts with a selected local PNG. Drag a rectangle or enter its pixel
coordinates, then select up to eight retained PNGs. Only those originals are
verified and searched. A visual lead shows both cropped regions and the
retained file’s source. Flat or repeatedly matching regions may not yield a
lead, and different scales, layouts or colours can be missed. Files must be
still PNGs no larger than 8 MiB or eight megapixels each, with a 32-MiB
combined input limit. Nothing is indexed, saved or sent.

In **Timeline**, **Choose Case checkpoints** lets you pick two or three snapshots
from one Case and compare any two of them, including snapshots that are not next
to each other. Only the two selected points are compared, and the selection clears
when you leave the page.

---

[Application guide](application-guide.md) · Next: [Build a Case](application-cases.md)
