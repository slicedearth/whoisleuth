# Operations and deployment

This guide covers the shared-login boundary, reverse-proxy trust, feature
policy, optional integrations, request controls, scheduled monitoring, Netlify
deployment, and the public deployment self-check.

## Authentication boundary

WHOISleuth uses one deployment-wide password rather than individual accounts.
Set:

- `SITE_PASSWORD` to the shared Console password;
- `SESSION_SECRET` to a separate random signing secret, such as 32 random bytes
  encoded as hex; and
- optionally, `SESSION_MAX_AGE_DAYS` to a whole number from 1 to 30. It
  defaults to 7.

Every investigation API route validates the signed session independently. The
login and boolean session-status routes are the narrow anonymous API exceptions
needed to enter the Console and render public navigation. Direct anonymous
navigation to protected pages returns to sign-in.

An absent or unusable Console password disables sign-in and stops the app
accepting existing sessions, even when a separate signing key is set.
Sessions are stateless and valid for the configured lifetime, which defaults
to 7 days and cannot exceed 30 days. Invalid lifetime configuration prevents
new sessions and rejects existing ones. Lowering the configured lifetime also
rejects tokens whose remaining lifetime exceeds the new maximum. Signing out
clears the cookie in that browser but cannot revoke a copied token. Rotate
`SESSION_SECRET` to invalidate all outstanding sessions. If an older deployment
omits it, the application derives a slower signing key from `SITE_PASSWORD`,
but an independent secret is recommended. Production logs report that fallback
without exposing either secret.

Deployments upgrading from the previous fixed 30-day session lifetime move to
the 7-day default unless `SESSION_MAX_AGE_DAYS` is set explicitly. Existing
cookies with more than 7 days remaining are rejected, so affected users must
sign in again after the deployment.

The shared login provides no individual identity, role, per-user audit trail,
or selective revocation. Every signed-in user can manage the same optional
hosted scheduled-watchlist state. Ordinary cases, profiles, and watchlists stay
in each browser profile.

## Reverse proxies

When Express runs behind a trusted reverse proxy, set `TRUST_PROXY=1` only if:

1. the proxy overwrites forwarded client headers; and
2. clients cannot connect directly to the Node process.

This lets per-IP limits use the trusted last-hop client address and lets
proxied HTTPS requests receive the appropriate transport handling. Other
forwarded values remain ignored. Without the setting, proxied users share the
proxy socket's request-limit bucket.

Do not enable proxy trust on a directly internet-facing Node process, where a
client could forge forwarded headers.

Deployed network functions use the platform-provided runtime `SITE_ID` (or the
legacy runtime marker) and a valid edge-assigned client address. Missing or
ambiguous identity returns
`503 RUNTIME_IDENTITY_UNAVAILABLE` before collection, rather than combining
unrelated callers in an unknown-address bucket. Do not supply arbitrary
forwarded headers to work around a misconfigured deployment.

The standalone local application separates anonymous session checks from
authenticated API capacity. Valid session fingerprints have bounded counters
and share the existing aggregate API ceiling; launch-link attempts retain
their own limit. No forwarded address can allocate a local identity.

## Emergency feature switches

The generated [capability and data-flow contract](capability-manifest.md)
describes the static execution, disclosure, budget, authorisation, retention,
export, scoring, cancellation, partial-result, and privacy boundary for every
capability family and installed CLI operation represented by the current
product contract. Runtime availability remains dynamic:
the authenticated capability report below applies deployment policy,
configuration, runtime support, and bounded-budget state without changing that
static contract.

The generated [privacy and data-flow catalogue](privacy-data-flow-catalogue.md)
and [JSON](privacy-data-flow-catalogue.json) list static recipients, retention
and export boundaries. They do not replace the authenticated runtime report.

Set a switch to `1`, `true`, `yes`, or `on` to disable that hosted feature:

| Environment variable | Effect |
| --- | --- |
| `WHOISLEUTH_DISABLE_LOOKUP` | Blocks unified Lookup and Bulk submissions. |
| `WHOISLEUTH_DISABLE_RDAP` | Blocks direct RDAP and omits it from unified Lookup and availability. |
| `WHOISLEUTH_DISABLE_RDAP_NAMESERVER_SEARCH` | Blocks the deliberate registry-scoped nameserver search in Discover. Disabling RDAP also blocks it. |
| `WHOISLEUTH_DISABLE_WHOIS` | Blocks direct WHOIS and omits it from Deep Lookup and availability. |
| `WHOISLEUTH_DISABLE_AVAILABILITY` | Blocks direct availability and omits it from unified Lookup. |
| `WHOISLEUTH_DISABLE_DNS_INTELLIGENCE` | Stops evidence and posture DNS queries while retaining transport DNS needed by enabled endpoints. |
| `WHOISLEUTH_DISABLE_WEBSITE_PROBE` | Stops homepage and favicon requests while retaining registration analysis. |
| `WHOISLEUTH_DISABLE_TLS_INTELLIGENCE` | Stops the one-connection TLS profile. |
| `WHOISLEUTH_DISABLE_CERTIFICATE_TRANSPARENCY` | Blocks Certificate Transparency search. |
| `WHOISLEUTH_DISABLE_DOMAIN_POSTURE` | Blocks official-domain posture audits. |
| `WHOISLEUTH_DISABLE_RESOLVER_COMPARISON` | Blocks the separate selected-resolver action even when it is enabled; disabling DNS intelligence also blocks it. |
| `WHOISLEUTH_DISABLE_WEB_ARCHIVE_HISTORY` | Blocks the separate web archive history action even when it is enabled. |

Selected resolver comparison sends the observed hostname to Cloudflare and
Google public DNS, so it is off unless the operator sets
`WHOISLEUTH_RESOLVER_COMPARISON_ENABLED=1` (exactly `1`). Until then the browser
shows it as not enabled for the deployment and the endpoint refuses before
validation or collection. The local CLI `resolver-compare` command is unaffected.
Review the privacy notice before enabling it on a public deployment.

Web archive history sends the registrable domain to the Internet Archive's
Wayback Machine capture index, so it is also off unless the operator sets
`WHOISLEUTH_WEB_ARCHIVE_HISTORY_ENABLED=1` (exactly `1`). The archive grants
access for scholarship and research; review its terms before enabling the action
on a public deployment. The local CLI `archive-history` command is unaffected.

The authenticated capability report comes from the same policy enforced by
Express and direct functions. A disabled endpoint returns HTTP 503 with
`errorCode: FEATURE_DISABLED`. Unified Lookup keeps disabled optional sources
explicit instead of treating them as absent evidence.

If a requested Deep source is disabled, the observation is marked incomplete
for persistence comparisons. Existing Deep-only case and watchlist fields are
not erased by a skipped source.

Express reads these values for each request. A serverless platform may require
an environment update or a new function instance before a changed value takes
effect.

The static build records the semantic application version and exact source
revision in the footer. Netlify supplies `COMMIT_REF`; other build systems can
set `WHOISLEUTH_BUILD_REVISION` to a 7-to-64-character hexadecimal commit ID.
When neither environment metadata nor a Git checkout is available, the footer
uses `local` and links to the repository root rather than claiming an exact
source revision.

`frontend/static/social-preview.svg` is the canonical social-preview source.
Run `node tools/brand-assets.mts --write` to render its 1280×640 PNG and derive
the logo, favicon and home-screen icon assets from their shared vector owner,
then inspect the result at 16px in light and dark browser tabs.

## Optional external intelligence

External adapters are disabled by default and run only for a Deep,
non-compact single-domain Lookup when the analyst selects them.

| Adapter | Enablement | Target disclosed | Important boundary |
| --- | --- | --- | --- |
| Archived public scan verdicts | `WHOISLEUTH_ENABLE_URLSCAN=1` and `URLSCAN_API_KEY` | Canonical registrable domain | Searches existing records only and never submits a scan. The search asks for public scans only, and a returned record is used only when it is marked public. The bounded response is parsed, but the finding fields of unlisted, private or unmarked records the account can see are not used, displayed, logged or retained, and those records leave the result partial. The result is also partial when more scans matched than the one bounded request returned, when the provider searched less than the requested 90 days, or when its reported totals or limits are unreadable or contradictory. |
| Archived malware-host records | `WHOISLEUTH_ENABLE_URLHAUS=1` and `ABUSECH_AUTH_KEY` | Canonical registrable domain | Performs one fixed host lookup. It never submits a URL, sample, or report. |
| Retained malware indicators | `WHOISLEUTH_ENABLE_THREATFOX=1` and `ABUSECH_AUTH_KEY` | Canonical registrable domain | Performs one exact-match search. It never submits an indicator or sample. |

The legacy `URLHAUS_AUTH_KEY` remains accepted for the malware-host adapter.

Every enabled optional adapter also requires an explicit
`WHOISLEUTH_DEPLOYMENT_PURPOSE=personal`, `internal`, or `commercial` value.
Current restricted-use providers are admitted only for `personal` deployments;
`internal`, `commercial`, missing, or invalid declarations fail closed. A
provider whose terms review is more than 180 days old also remains unavailable
until its policy fields and review date are deliberately updated. CI enforces
the same age bound with `npm run providers:policy-check`.

Each adapter has bounded response size, result count, timeout, concurrency, and
fair-use counters. It follows no credential-bearing redirect and keeps no
provider cache. Normalised results stay transient and outside browser-local
stores and structured Lookup exports.

Provider terms, privacy, commercial-use, attribution, retention, caching, and
redistribution decisions are declared in the versioned provider contract.
Review them again before enabling an adapter for a different deployment or use
case. A miss, outage, expired record, quota response, or unsupported target is
never evidence of safety.

The connector contract under `lib/threat-intelligence-contract.mts` defines the
bounded provider interface. It does not load arbitrary plugin code or enable a
provider on its own.

Cached domain-feed search is a separate, optional service rather than a Lookup
provider. See [domain-feed service operation](domain-feed-service.md) for its
loopback listener, fixed refresh sources, server-side connection, cache limits
and rollback. It remains disabled unless configured; manual file review is
available independently.

The optional [retained source edition channel](source-maintenance.md#refresh-a-data-edition-without-a-build)
is separate from domain-feed search and hosted monitoring. Its production-only
worker and cache handle fixed public intelligence data, never analyst targets
or saved investigations. After initial deployment and opt-in, data promotion,
hold and rollback use existing site storage without a build.
Registrar and infrastructure refreshes prepare review candidates; the signed-in
campaign range picker can retrieve only the active infrastructure edition.
CLI source sync is separate and runs under the local operator's scheduler.

## Request limits and operation admission

Express and functions share fixed-window request controls:

| Route family | Default ceiling |
| --- | ---: |
| Login | 10 attempts per 5 minutes per IPv4 address or IPv6 /64 |
| General API, including Lookup, RDAP, registry-scoped nameserver search, WHOIS, availability, certificate search, domain feed and posture | 1,000 requests per minute per client IP |
| Public contact route | 60 requests per 10 minutes per client IP |
| Prerendered HTML served through the Express limiter | 600 requests per minute per client IP |
| Scheduled-monitor management | 60 authenticated requests per minute per warm runtime and signed session, plus the general API limit |
| Hosted infrastructure edition | 10 authenticated reads per minute per warm runtime and signed session, plus the general API limit and function edge limit |

An exceeded limit returns HTTP 429 with `Retry-After`. The in-memory limiter is
global to one Express process but local to each warm serverless instance. It is
a burst control, not a distributed-abuse boundary or an upstream allowance.
IPv4-mapped addresses share the ordinary IPv4 bucket. IPv6 /64 aggregation
limits interface-address rotation but can also group users on one network;
rotation across prefixes or runtime instances needs deployment-wide controls.

Netlify also has these code-based rules, grouped by client IP and site domain.
These are the configured values, not confirmation that the edge applied them.
Check the post-processing log for each deployment, including warnings about
unsupported rules. A successful build alone does not verify enforcement.

| Route | Requests | Window (seconds) |
| --- | ---: | ---: |
| `/api/login` | 10 | 180 |
| `/api/lookup` | 1000 | 60 |
| `/api/contact-route` | 60 | 600 |
| `/api/domain-feed` | 60 | 600 |
| `/api/infrastructure-edition` | 30 | 600 |

The Lookup rule belongs to the redirect. The remaining rules are declared on
the functions. Direct function paths still enforce the applicable in-process
authentication, policy, rate and concurrency checks.

Network-heavy authenticated operations also acquire an immediate lease:

| Operation class | Included work | Per session | Per runtime instance |
| --- | --- | ---: | ---: |
| `registry_light` | Fast Lookup, RDAP, registry-scoped nameserver search, Fast availability | 12 | 36 |
| `registry_deep` | Deep Lookup, WHOIS, Deep availability | 4 | 12 |
| `certificate_search` | Certificate Transparency, web archive history and domain-feed search (shared) | 2 | 4 |
| `posture_audit` | Official-domain settings review or explicitly selected resolver comparison | 3 | 8 |

Closing an Express collection request cancels its active transports and stops
further retries, referrals and enrichment. Its lease remains held until the
started collector settles; a system DNS lookup that cannot be interrupted
still has to finish or reach its existing deadline. Posture audits use
separate resolver instances, so cancelling one does not cancel another.
Public RDAP bootstrap refreshes share one bounded request per bootstrap kind.
Cancelling one reader leaves the others running; the final reader's departure
cancels that transport. Target-specific requests retain independent cancellation.

Exhausted concurrency returns HTTP 429 with
`NETWORK_CONCURRENCY_LIMITED`. Leases are released after success or failure and
use irreversible session fingerprints rather than bearer tokens.

### Optional distributed operation controls

Set both `UPSTASH_REDIS_REST_URL` and `UPSTASH_REDIS_REST_TOKEN` to enforce the
same concurrency limits across runtime instances. An optional
`WHOISLEUTH_BUDGET_NAMESPACE` provides a 1 to 64 character deployment prefix.
No additional package is required.

The provider stores only an operation class, opaque lease identifier, expiry,
and one-way session fingerprint. It never receives query targets, responses,
evidence, notes, profiles, or session tokens. Provider failure returns HTTP 503
with `NETWORK_BUDGET_UNAVAILABLE` rather than silently reverting to local-only
limits.

`WHOISLEUTH_OPERATION_USAGE_LIMITS` can add global and feature-specific daily
and fixed 30-day ceilings:

```json
{
  "daily": 2000,
  "monthly": 20000,
  "features": {
    "bulk_deep": { "daily": 250, "monthly": 2500 },
    "certificate_transparency": { "daily": 100, "monthly": 1000 }
  }
}
```

The figures are examples, not plan recommendations. Choose them from measured
deployment costs and provider allowances. Usage policy requires both
distributed credentials; missing credentials or malformed policy fail closed.

Usage uses provider server time and fixed UTC-epoch-aligned 24-hour and 30-day
buckets. The 30-day bucket is not a calendar month or provider billing total.
An admitted operation is counted even when downstream collection later fails.
Exhaustion returns `NETWORK_USAGE_LIMITED` with its global or feature scope and
window.

## Optional hosted monitoring

The Netlify scheduled function runs every five minutes but remains a no-op
unless all required production values are configured:

- `WHOISLEUTH_SCHEDULED_MONITORING=1`;
- `WHOISLEUTH_SCHEDULED_MONITOR_KEY`, a valid 32-byte Base64 key; and
- `WHOISLEUTH_SCHEDULED_MONITOR_NAMESPACE`, a bounded namespace.

Set these for the Production deploy context only. Preview or branch deploys are
rejected before Blob access even if configuration is inherited.

The worker opens one site-wide Blob store, decrypts one bounded compact state
envelope in memory, and processes at most two existing Fast compact lookups and
eight internal deliveries within a 24-second soft budget. Its encrypted cursor
resumes bounded work after delays. When the same invocation has capacity for
a second lookup, saving the first result also reserves the next cursor. The
worker checks the reservation again before collection. If it stops between
lookups, another invocation can resume after the 75-second lease expires.
Provider failures, conflicts, inconclusive
observations, and deadlines cannot erase an earlier conclusive baseline.
The same deadline covers storage, registry bootstrap, collection and completion.
Expiry cancels active requests and defers unfinished observations; it does not
record them as failed. A storage write already sent may still have committed,
so the next tick rereads the cursor instead of blindly repeating the write.
The Blob SDK can retain internal retry timers after cancellation, but the
invocation-bound transport prevents those retries from making further requests.
The soft budget is not a guarantee of process termination at exactly 24 seconds.

An optional alert webhook is off by default. Set
`WHOISLEUTH_MONITOR_WEBHOOK_URL` to an HTTPS destination on the default port without
credentials or a fragment, and optionally `WHOISLEUTH_MONITOR_WEBHOOK_SECRET` (32–256
characters). After a scheduled run records at least one change, the worker posts
one `whoisleuth.monitor-alert` version 1 JSON document with the generated
`watchlistId`, run status, change count, check time and a fixed limitation.
The ID is the opaque UUID in the authenticated scheduled-watchlist status; it
lets the destination correlate alerts without receiving the name or domains.
Existing internal IDs that are not UUIDs are not shared. With a secret,
`X-WHOISleuth-Signature` carries
`sha256=` and the hex HMAC-SHA256 of `<X-WHOISleuth-Timestamp>.<body>`. Verify
the signature against the raw body and reject stale timestamps before acting.
Check the schema and version before interpreting the body. Reject an unsupported
version without acting on it. A successful HTTP status confirms transport only,
not that the destination acted. After a lost reply, check the receiving log;
do not replay an action on the assumption that delivery failed.
Delivery uses the address-checked
fetch path. It stops at the earlier of five seconds or cycle cancellation,
follows no redirect, ignores the response body and never retries. Alerts are
best effort; a missing alert does not change the recorded run. An
invalid value disables alerts only. Remove the URL and redeploy to stop alerts.

The private scheduled-function log can include `alertWebhook`: configuration
status (`disabled`, `unavailable` or `ready`) and counts of attempts, 2xx
acknowledgements (`delivered`), non-2xx responses (`rejected`) and failures.
An attempt not accounted for by an outcome ended without confirmation, for
example at the cycle deadline. A 2xx response does not verify downstream
handling. The log contains no destination, signature, watchlist ID or evidence.

Ordinary browser watchlists are not uploaded automatically. A signed-in analyst
must deliberately schedule one through Monitor and can replace, restore, pause,
resume, or delete a watchlist from the hosted compact logical state. That delete
rewrites the encrypted state object; it does not physically delete the Blob
object.

Replacing a hosted watchlist from the browser shows a review first: the exact
added, removed and retained domains after the same normalisation the save
uses, any interval change, the hosted history it replaces and any scan in
progress it stops. Cancelling sends nothing. The save names the reviewed copy
with its [content token](#content-tokens), checked inside the same atomic update; if
the hosted watchlist changed after review, including a scheduled run that added
history, the update is refused with `409` and `SCHEDULED_MONITOR_PRECONDITION_FAILED`
and the browser retires that review at once: it can't be sent again until a
hosted snapshot received after the refusal has been reviewed afresh. If a save
isn't confirmed for another reason, the review says so, and sending it again
repeats the same token. **Review again** plans the replacement afresh from
the current lists. It keeps an interval that you chose, until you choose another
one in the form.

Deleting a hosted copy from the browser carries the token of the copy that was on
screen. If a scheduled run or another person changed it first,
nothing is deleted and the browser loads the current copy, so the next
confirmation counts any new unreviewed changes.

A change sent to `POST /api/scheduled-monitor` has exactly two fields:

```json
{ "stateVersion": 2, "command": { "action": "update", "id": "<watchlist id>", "enabled": false } }
```

`stateVersion` is the version of the public requests and replies that the client was
written to use. It is separate from the version of the encrypted state, which can
change without it, so do not take either from the other. Do not copy it from a reply,
because it tells the host that the client understands the result. `command` holds the action and its own fields. A request
that lacks this form, adds another field beside it or names another version is
refused with `409` and `SCHEDULED_MONITOR_VERSION_MISMATCH` before storage is
opened. Nothing is changed, and the message says to reload the page. A page left
open during an update must therefore be reloaded before it can change a hosted
watchlist. Releases before 3.0 accept only a bare command, so they also refuse
this form without changing anything. See
[Upgrade from 2.14 to 3.0](releasing.md#upgrade-from-214-to-30).

Monitor says whether the change was refused, so it was not saved, or whether its
outcome is unknown. An unknown outcome stays unknown: a later list without the
change, or a refusal of another request, does not show that it was not saved.
Monitor does not send the change again. Reloading clears a schedule or
replacement that was chosen but not confirmed as saved, so Monitor offers a
**comparison note** first. Without one, choose the watchlist and interval again
after the reload.

1. Choose **Download comparison note**, reload the page and return to
   **Scheduled checks**.
2. Open the note there. Monitor compares it with the saved watchlist in this
   browser and the hosted copy that the new page loaded. It compares names,
   domains, schedules, revisions and times, not the rest of the evidence. It shows
   what differs, what is missing, and the chosen and current intervals. It also
   repeats what was known when the note was made: the choice was refused or not
   sent, it was sent without a confirmed result, or an earlier change for that
   watchlist was. A selection edited after sending is not described as sent.
3. Choose **Review with the current lists** for the ordinary replacement review,
   or **Fill in the form** for a watchlist that is not scheduled. Nothing is sent
   until you confirm that new review or choose **Schedule watchlist**.
4. Choose **Discard** if you no longer need the choice.

A note is a comparison, never an approval. It holds the action, the interval,
its times, what was known about sending it and keyed digests, not watchlist names, domains, IDs, evidence or
anything that the host would accept as a change. It records only new schedules
and replacements. Repeat a pause, resume, deletion or review from the current
lists.

To match a note, the browser keeps one random value in tab storage, sealed with
the workspace key when the workspace is encrypted. These limits apply:

- The value and its note expire after one hour. Expiry is checked whenever the
  value or an open note is used. While Scheduled checks is open, an expired value
  is removed at that time. Otherwise it can stay in tab storage, unusable, until
  Scheduled checks is next opened there, you sign out or the browser clears that
  tab's storage.
- A file that was changed, or whose fields, times or interval are not valid, is
  refused before anything is compared.
- Only the latest note works. Another note, **Discard**, saving the compared
  choice or signing out removes the value sooner. After signing in again, or in
  another workspace, an earlier note can't be opened.
- Tab storage is not a security boundary. A duplicated tab can start with its own
  copy, which **Discard** or signing out in the first tab does not remove at
  once. That copy keeps the same expiry.
- WHOISleuth has no accounts, so a note can't tell apart people who share the same
  signed-in tab.
- A browser that blocks tab storage, or a page not served over HTTPS or
  `localhost`, can't make a note. Monitor then asks you to write the choice down.
- Pages opened from releases before 3.0 don't offer notes.

#### Content tokens

Every watchlist in a reply to `GET` or `POST /api/scheduled-monitor` has a
`contentToken`. It names exactly the content shown for that watchlist, including
its schedule, scan progress and history, so a scheduled run changes it too. Send the
token of the copy that was reviewed as `expectedContent`:

| Command | `expectedContent` |
| --- | --- |
| `delete` | Required |
| `update` with an `entry`, whatever else it changes | Required |
| `update` of only the name, interval or enabled state | Optional, and checked when sent |
| `create` and `review` | Not accepted. A review names each change instead |

Return the token as it was received. Do not calculate it, read meaning from it or keep
it after the copy changes, because its form can change between releases. After a
confirmed change, use the token in that reply.

- A missing token where one is required, or one that names other content, is refused
  with `409` and `SCHEDULED_MONITOR_PRECONDITION_FAILED`. Nothing is changed. Read
  and review the current copy before you confirm again, and do not resend the change
  with a new token that nobody reviewed.
- A malformed token is refused with `400` and `SCHEDULED_MONITOR_INVALID_REQUEST`.

A change is saved only if the host can describe the result in the client's version.
If it cannot, the change is refused with `409` before it is saved:

- `SCHEDULED_MONITOR_VERSION_MISMATCH` means that a watchlist holds something this
  version cannot show. Reading the watchlists gives the same refusal instead of an
  incomplete copy. Reload the page, or update the client.
- `SCHEDULED_MONITOR_LIMIT_REACHED` can mean that the reply would be larger than 2
  MiB. Delete a hosted copy that is no longer needed, then try again.

Management storage work is bounded by a deadline and stops waiting when the
request is cancelled. If an update is not confirmed, refresh the hosted
watchlists before retrying: a write already sent to storage may have committed.

The authenticated management surface reports bounded count-only recovery
categories when malformed, duplicate, excessive or inconsistent stored records
are omitted or normalised. These diagnostics are ephemeral and contain no
targets, names, source records, lease tokens, ciphertext or raw stored values;
they are not added to the encrypted durable schema.

A hosted scan expires after two hours without completing a member check.
Reclaiming a lease does not count as progress. A failed or expired run keeps
the previous evidence and backs off for one hour. For an older enabled list
without an explicit next run, that hour starts at the last schedule update.

Capacity admission reserves part of the fixed schedule for delayed or resumed
work. The five-minute schedule can invoke the function 8,640 times in a 30-day
month or 8,928 times in a 31-day month, including no-op runs. Measure actual
usage against the deployment's plan before enabling it.

To stop Blob reads, writes, and lookups, set
`WHOISLEUTH_SCHEDULED_MONITORING=0` or remove it and redeploy. This does not
delete the encrypted Blob. To remove all retained monitoring state physically,
the deployment operator must delete the object whose key exactly equals the
configured `WHOISLEUTH_SCHEDULED_MONITOR_NAMESPACE` from the site-wide Blob
store named `whoisleuth-scheduled-monitor` through the hosting platform's Blob
administration, then verify that the object is absent. Remove the schedule
itself if no-op invocations must also stop. The Blob object contains ciphertext,
while the configured worker runtime receives the encryption key from its
deployment environment; encryption therefore does not protect against an
operator or hosting runtime with access to that environment.

The data key and namespace are required to open existing monitoring state.
Changing either does not re-encrypt that state. Preserve the original values
securely before rotation; restore them to recover access if appropriate. If the
key is lost or must remain revoked, disable monitoring and deliberately reset
the Blob as described above, then recreate the watchlists. Wrong keys and
damaged encrypted state produce the same management error; waiting alone will
not repair them, and the application never resets the stored data automatically.

## Portable single-host operation

The same Node build can serve the site and run the optional monitor and public
edition jobs on one host. Use a dedicated service user and a local disk;
keep this state outside the application checkout and served files. Do not use
a browser workspace, shared network filesystem or ephemeral container layer.
This option does not change the
managed deployment or install a timer.

1. Build the app with `npm run build` and serve it with `node server.mts`. Use
   the [session](#authentication-boundary) and [reverse-proxy](#reverse-proxies)
   controls above. Leave the state directory unset for a stateless install.
2. For durable jobs, create an empty private directory owned by the service
   user (mode `0700` on Unix). On Windows, use a local fixed NTFS drive with
   no junctions or symbolic links in the path. In Advanced Security Settings
   for **this new folder only**, disable inheritance, remove inherited entries
   and grant only the service account Full control for this folder, subfolders
   and files. The runtime checks ownership and permissions with the system
   Windows PowerShell. If it cannot verify them, it refuses to use the store.
   Set `WHOISLEUTH_OPERATION_STATE_DIRECTORY` to the absolute path in both
   processes and run `node tools/portable-operations.mts init` once. This
   exclusively creates `operation-state.sqlite3` (mode `0600` on Unix).
3. Optional monitoring uses the same explicit `WHOISLEUTH_SCHEDULED_MONITORING`,
   key and namespace settings as above. Signed-in users manage selected
   watchlists through Monitor. As the same service user, schedule
   `node tools/portable-operations.mts monitor --approve-network` every five
   minutes. Starting the web process alone never collects on a schedule.
4. For public data editions, set `RETAINED_SOURCE_EDITIONS=1` in both processes.
   Use `node tools/portable-operations.mts source-control <source> <file>` to
   load an explicitly reviewed control document. Run
   `node tools/portable-operations.mts sources --approve-network` on the chosen
   schedule. The accepted edition becomes available to eligible Deep Lookups
   and the infrastructure review without rebuilding. The same fixed publishers,
   review controls, deadlines and fallback rules apply; installed CLI cache
   files are independent. See [source maintenance](source-maintenance.md#hosted-controls)
   for the control format and review rules.

Use `source-status <source>` to check active and previous edition digests.
Add `--explain` for a read-only explanation of one source. It separates a
verified active edition (with only the dates its admission validates), an
explicit hold or other control, a missing edition and one that can't be
verified. A stored promotion, rollback or bundled-data instruction is reported
as an instruction, compared only with the verified active edition: matching its
starting point, its target, neither, or not assessed. It never says a refresh
is pending, running or finished. The explanation reads every slot in one
read-only transaction and never recovers an interrupted write: it reports a
busy, recovery-required or unavailable store without other claims, and a normal
job or runtime read performs recovery. The last attempt is a recorded time, not
an outcome, and the stored state may differ from a copy a running Lookup
process has cached. The default output is unchanged.
Use `source-staged <source>` to export a staged public edition for review and
`source-candidate <source> <file>` to admit an independently reviewed file to
the candidate slot. These commands do not collect or activate an edition.
Use a separate reviewed control to promote, roll back, hold or return to the
bundled data. The [optional large domain-feed index](domain-feed-service.md)
has its own process and cache directory and can run on the same machine.

Jobs execute once and report bounded JSON statuses. A rejected or interrupted
update does not replace unrelated state; inspect the status before retrying.
Use operating-system supervision, prevent overlapping runs where practical
and monitor runs and disk use. The database is limited to 128 MiB, with
additional room required for its temporary rollback journal. Keep the journal
beside the database after an interruption: SQLite uses it to recover the last
committed state on the next access. Do not delete it to clear an error. A busy
read may report temporary unavailability; it does not imply missing state.
Before copying or restoring it, stop the web process and the timers. Keep backups private and test
recovery; monitor state still requires its original encryption key and namespace.
Storing new work under another namespace does not delete old bytes. Disable the
timers and optional routes before physical removal of the database and its
backups. Removing it also removes its public source controls and editions.
Neither initialisation nor the application replaces a damaged or newer store.

## Netlify deployment

### Protected public contact route

The optional public `/contact` page exposes no address in the static HTML,
JavaScript bundle, footer, or unauthenticated configuration response. It uses a
free Cloudflare Turnstile widget and returns one configured role address only
after server-side verification. The browser POST accepts exactly a contact
category and token; the subject and message stay local until the user opens the
prepared email draft.

1. Create a managed Turnstile widget for every production hostname that serves
   this deployment.
2. Configure inbound role aliases with the operator's mail-routing provider.
   Use separate privacy, outbound-request, and security aliases that forward to
   a monitored private mailbox.
3. Set `TURNSTILE_SITE_KEY`, `TURNSTILE_SECRET_KEY`, and a comma-separated
   `TURNSTILE_ALLOWED_HOSTNAMES` list. Include each exact production hostname;
   use `localhost` only for local testing.
4. Set one or more of `WHOISLEUTH_PRIVACY_CONTACT`,
   `WHOISLEUTH_OUTBOUND_CONTACT`, and `WHOISLEUTH_SECURITY_CONTACT` to the
   corresponding role addresses. Categories without a valid configured route
   are not offered.
5. Verify that `/api/contact-route` returns the public site key and category
   names without any address, then complete one real challenge and confirm that
   the resulting draft opens locally. Do not log request bodies or verification
   tokens at an upstream proxy.

If any required challenge setting is absent or malformed, the page fails
closed and no address is revealed. The verification token is single-use and
hostname/action checked; no remote-IP field is forwarded by WHOISleuth.

### Site deployment

1. Connect the repository to Netlify or deploy it with the Netlify CLI.
2. Keep the repository root as the build base. `netlify.toml` runs
   `npm run build`, publishes `frontend/build`, and packages
   `netlify/functions/`.
3. Set `SITE_PASSWORD` and a separate `SESSION_SECRET` before the first
   production deployment. Optionally set `SESSION_MAX_AGE_DAYS` from 1 to 30;
   otherwise sessions default to 7 days.
4. Add optional provider, distributed-budget, or scheduled-monitor values only
   after reviewing their boundaries above.
5. Confirm the deploy log reports the code-based login and Lookup rate rules as
   applied.
6. Run the public deployment self-check and complete an authenticated browser
   smoke test.

Static routes such as `/lookup`, `/bulk`, and `/monitor` are independent
prerendered entries. API routes are rewrites to thin functions that call the
same shared modules as Express.

The build includes `404.html`, which the static host serves for unknown page
addresses with HTTP 404. Express serves the same page and returns bounded JSON
for unknown `/api/` endpoints. Neither response reflects the requested address;
the page needs no client runtime and is excluded from search indexing.

For `/api/availability` and `/api/lookup`, supply `q` once. Use `fast=1` or
`fast=true` for Fast. Omitting `fast`, or supplying `0` or `false`, selects Deep.
Lookup also accepts `compact` with the same four values; it defaults to off.
Repeated targets or mode flags and unrecognised mode values are rejected before collection.

Bulk makes one compact `/api/lookup` call per domain with bounded browser
concurrency. It does not hold one serverless invocation open for the complete
list.

Static HTML receives a deployment-wide response-header Content Security Policy
before parsing begins. SvelteKit also emits a stricter hash-restricted meta
policy for each prerendered page; browsers enforce both policies. The response
policy deliberately permits inline script and style so it remains compatible
with generated static pages, while the per-page policy restricts scripts to
the generated hash. Both policies keep network, object, form, base, image, and
font sources bounded, and the response policy additionally denies framing.
Express and direct JSON functions emit the same baseline response policy.

## Deployment self-check

Run:

```bash
npm run deployment:self-check -- https://your-deployment.example
```

Add `--json` for the versioned machine-readable report.

The command accepts one explicit HTTPS hostname origin and probes only seven
fixed same-origin paths. It makes at most ten requests, follows at most one
same-origin redirect without a query or fragment per GET probe, inspects at
most 64 KiB per response, allows five seconds per request, and has a 20-second
overall deadline. It uses the same public-address and DNS-rebinding controls as
other outbound requests.

The check verifies:

- the public homepage;
- anonymous session state;
- the bounded invalid-login response;
- the unpublished direct login-function path;
- protected capability and scheduled-monitor management boundaries;
- browser security headers; and
- `Cache-Control: no-store` on API responses.

It sends one fixed non-secret invalid value only to the configured same-origin
login route. It never accepts a real password, session cookie, API credential,
arbitrary path, or extra target. Network failure or capped output remains
inconclusive rather than becoming a pass or a deployment defect.

Complete an authenticated browser smoke test separately. The public self-check
cannot verify protected navigation or the effective signed-in capability view.

## Privacy and retention checklist

Before making a deployment available to others:

- adapt [the privacy notice](../PRIVACY.md) to the deployment operator;
- document any optional provider that is enabled;
- confirm that protected-route inputs and activity are outside any audience
  measurement;
- decide whether encrypted scheduled monitoring is required and affordable;
- verify browser and hosted deletion procedures;
- rotate secrets that may have been exposed; and
- keep raw registration contacts and analyst notes out of compact stores,
  telemetry, and unnecessary exports.
