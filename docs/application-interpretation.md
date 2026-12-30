# Interpret evidence

[Application guide](application-guide.md)

## Understanding evidence

### Reviewing an acquisition

**Acquisition due diligence** shows the target and the Lookup observation time
alongside registration/contact evidence, transition dependencies and manual
policy checks. Open **Review prompts** to jump to an area with missing evidence
or a manual check; its full source context remains beside the observation.
These shortcuts do not change your decision, complete a check or make a request.
Use the decision workspace to record the checks you have performed and any
remaining questions. The same presentation in the Demo stays fictional.

### Reopening an acquisition decision

In Lookup's **Acquisition due diligence → Analyst decision workspace**, select
**Reopen acquisition review** and choose the original JSON (up to 15 MiB). Its
version, structure, digest and target are checked before a preview appears, and
**Cancel** leaves your current work unchanged.

**Accept historical manual fields** restores only the decision, rationale and
selected checks; the current Lookup evidence and its observation time stay in
place. Keep the original file for its history. Before preparing a new packet,
reconfirm the decision and checks against the current evidence, since changing
either clears that confirmation. Nothing is looked up, bought, contacted or
submitted automatically, and synthetic packets are for demonstration only.

### Source states

Sources report states such as ready, partial, unavailable, blocked, rate-limited,
unsupported, stale, skipped, malformed and inconclusive. Incomplete evidence is
always shown as incomplete: a source that published nothing is different from one
that could not be queried, returned an unreadable answer or was not selected.
Truncation is flagged wherever the missing records could matter.

**Unsupported** RDAP or WHOIS means the registry publishes no such service for
that target, not that the lookup failed. **Skipped** means the chosen mode left the
query out or the registry requires permission. Timeouts and incomplete referral
chains are shown separately.

### Registration and availability

Only the registry decides whether a domain is registered. Registrar RDAP, WHOIS,
DNS, HTTP, certificate, page, provider and analyst evidence can support or
question that answer, but cannot declare a domain available.

In Lookup's Registration section, **Explain a lifecycle date** shows the original
text the parser used for Created, Expires or Last updated, its ISO form and a
conversion check. **Selection and provenance** explains which rule chose the
value. A date with no time is not treated as an exact event time.
Under **Expires**, the view also lists the published `expiration` and
`registrar expiration` events separately. A date published by one source is not
substituted for a date missing from the other, and neither confirms renewal.

For IP addresses and ASNs, registration and routing use their own records, and
domain availability does not apply.

### Risk and Opportunity

Risk is versioned, explainable triage. A low score does not mean a domain is safe,
and missing evidence never counts in a domain's favour. Each score shows its
contributing factors, uncertainty and changes.

Two saved scores are compared only when the same recorded model gave both. A score
without a recorded model can still be shown. A saved value outside 0 to 100 is not a
score, so it is left out instead of being moved to the nearest limit. A missing score
stays missing. The one exception is an old Monitor row that recorded neither a score
nor a model: Monitor works out a score to show, but never compares it.

Opportunity appears only in acquisition review and says nothing about whether a
domain is available, affordable or transferable.

Offline Risk calibration measures the model against your own reviewed data and
does not change the running model; see the
[CLI risk-calibrate command](https://www.whoisleuth.com/cli/commands#command-risk-calibrate).
The Case export for calibration is a snapshot taken when you open its review, with
a separate Case ID for each incident; reopen the review to include later edits.
For a fair measurement, label examples from independent evidence before looking
at their scores, and include authorised lookalikes, ordinary domains, confirmed
incidents and incomplete collections, not only cases that agree with the model.
Suspicious, unreviewed and closed-without-action dispositions are left out of the
binary metrics. Keep the examples you use to adjust a rule separate from those you
use to evaluate it. The repository's synthetic examples test the method; they are
not an estimate of real-world accuracy.

---

[Application guide](application-guide.md) · Next: [Back up and share your work](application-storage.md)
