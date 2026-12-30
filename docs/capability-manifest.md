# Capability and data-flow contract

> Generated from `packages/contracts/capability-manifest.mts`. Run `npm run capabilities:check` to verify this file.

Contract: `whoisleuth.capability-manifest` version 1.

This catalogue describes existing execution, disclosure, retention and assurance boundaries. It does not enable a capability, make a request, grant authorisation, or replace the detailed privacy and operations guidance.

## Execution planes

| Plane | Boundary |
| --- | --- |
| Browser local | Local derivation, deliberate browser-profile retention and export. |
| Hosted bounded passive | Authenticated, feature-gated and budgeted collection through the hosted runtime. |
| Local CLI offline | Bounded local parsing, comparison, verification, reporting and planning with no request. |
| Local CLI network | Explicit bounded collection from the local CLI. |
| Local CLI authorised active | Isolated owned-or-authorised protocol action with an explicit acknowledgement. |
| Local tool offline | Separate optional local-tool processing with no network request. |
| Local tool authorised active | Separate optional local-tool collection after a specific authorisation acknowledgement. The capture companion is a locally assembled archive, not part of the hosted application or main CLI and not published to a package registry. |
| Optional worker | Separately configured bounded monitoring that is not general evidence custody. |

## Capability catalogue

| Capability | Job | Trigger | Planes | Scan modes | Network | Disclosure | Recipients | Credentials | Retention | Export | Scoring | Authorisation |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `lookup` — Unified Lookup and bounded multi-target collection | investigate | explicit browser action | hosted bounded passive | fast<br>compact<br>deep<br>monitor | bounded passive | normalised target<br>registry query<br>whois query<br>dns question<br>public ip address<br>homepage request<br>selected url request<br>tls handshake | registry service<br>dns resolver<br>target public service | none | transient | deliberate bounded | bounded risk and acquisition input | authenticated explicit action |
| `rdap` — RDAP registration and allocation evidence | investigate | authenticated request | hosted bounded passive | fast<br>compact<br>deep<br>monitor | bounded passive | normalised target<br>registry query | registry service | none | transient | deliberate bounded | bounded risk and acquisition input | authenticated request |
| `rdap_nameserver_search` — Registry-scoped RDAP nameserver search | investigate | explicit browser action | hosted bounded passive | deep | bounded passive | normalised target<br>registry query | registry service | none | transient | none | none | authenticated explicit action |
| `whois` — Referral-aware WHOIS publication evidence | investigate | authenticated request | hosted bounded passive | deep<br>monitor | bounded passive | normalised target<br>whois query | registry service | none | transient | deliberate bounded | bounded risk and acquisition input | authenticated request |
| `availability` — Authority-aware registration availability | investigate | authenticated request | hosted bounded passive | fast<br>compact<br>deep<br>monitor | conditional bounded passive | normalised target<br>registry query<br>dns question | registry service<br>dns resolver | none | transient | deliberate bounded | bounded risk and acquisition input | authenticated request |
| `domain_evidence` — Bounded domain evidence collection | investigate | authenticated request | hosted bounded passive | fast<br>compact<br>deep<br>monitor | conditional bounded passive | normalised target<br>dns question<br>homepage request<br>selected url request<br>tls handshake | dns resolver<br>target public service | none | transient | deliberate bounded | bounded risk and acquisition input | authenticated request |
| `dns_intelligence` — DNS intelligence | investigate | authenticated request | hosted bounded passive | deep<br>monitor | bounded passive | normalised target<br>dns question | dns resolver | none | transient | deliberate bounded | bounded risk input | authenticated request |
| `website_probe` — Bounded homepage or selected static page evidence | investigate | authenticated request | hosted bounded passive | deep | bounded passive | normalised target<br>dns question<br>homepage request<br>selected url request | dns resolver<br>target public service | none | transient | deliberate bounded | bounded risk and acquisition input | authenticated request |
| `tls_intelligence` — Bounded TLS connection and certificate evidence | assure | authenticated request | hosted bounded passive | deep | bounded passive | normalised target<br>dns question<br>tls handshake | dns resolver<br>target public service | none | transient | deliberate bounded | none | authenticated request |
| `certificate_transparency` — Certificate Transparency search | investigate | explicit browser action | hosted bounded passive | deep | bounded passive | certificate search term | certificate transparency service | none | transient | deliberate bounded | none | authenticated explicit action |
| `security_txt` — Optional security.txt collection | respond | explicit browser action | hosted bounded passive | deep | bounded passive | normalised target<br>dns question<br>homepage request | dns resolver<br>target public service | none | transient | deliberate bounded | none | authenticated explicit action |
| `external_intelligence` — Selected optional intelligence providers | investigate | explicit browser action | hosted bounded passive | deep | bounded passive | normalised registrable domain | configured intelligence provider | deployment optional | transient | none | bounded risk input | authenticated explicit action |
| `urlscan_search` — Archived public scan verdict search | investigate | explicit browser action | hosted bounded passive | deep | bounded passive | normalised registrable domain | configured intelligence provider | deployment optional | transient | none | bounded risk input | authenticated explicit action |
| `urlhaus_host` — Archived malware-host search | investigate | explicit browser action | hosted bounded passive | deep | bounded passive | normalised registrable domain | configured intelligence provider | deployment optional | transient | none | bounded risk input | authenticated explicit action |
| `threatfox_domain_ioc` — Retained malware-indicator search | investigate | explicit browser action | hosted bounded passive | deep | bounded passive | normalised registrable domain | configured intelligence provider | deployment optional | transient | none | bounded risk input | authenticated explicit action |
| `domain_feed_search` — Optional cached domain-feed search | investigate | explicit browser action | hosted bounded passive | None | bounded passive | selected feed search | configured intelligence provider | deployment optional | browser deliberate | deliberate bounded | none | authenticated explicit action |
| `registrar_rdap` — Eligible registrar RDAP follow-up | investigate | authenticated request | hosted bounded passive | deep | conditional bounded passive | normalised registrable domain<br>registry query | registry service | none | transient | deliberate bounded | none | authenticated request |
| `network_context` — Observed endpoint network context | investigate | authenticated request | hosted bounded passive | deep | conditional bounded passive | public ip address<br>registry query | registry service | none | transient | deliberate bounded | none | authenticated request |
| `reverse_dns` — Public-address reverse DNS | investigate | authenticated request | hosted bounded passive | deep | conditional bounded passive | public ip address<br>dns question | dns resolver | none | transient | deliberate bounded | none | authenticated request |
| `network_directory` — Selected network directory | investigate | explicit cli command | local cli network | None | bounded passive | normalised target | selected network directory | none | transient | none | none | explicit network approval |
| `domain_posture` — Owned-domain posture review | assure | explicit browser action | hosted bounded passive | deep | bounded passive | normalised target<br>registry query<br>dns question<br>mta sts policy request | registry service<br>dns resolver<br>target public service | none | transient | deliberate bounded | none | authenticated explicit action |
| `resolver_comparison` — Selected resolver comparison | assure | explicit browser action | hosted bounded passive | deep | bounded passive | normalised target<br>dns question | selected public resolver | none | transient | none | none | authenticated explicit action |
| `web_archive_history` — Web archive history | investigate | explicit browser action | hosted bounded passive | deep | bounded passive | normalised target | web archive service | none | transient | none | none | authenticated explicit action |
| `dnssec_validation` — Explicit DNSSEC validation | assure | explicit cli command | local cli authorised active | active | bounded authorised active | normalised target<br>dns question | selected public resolver | required public trust file | local output deliberate | local output | none | owned or authorised acknowledgement |
| `mail_transport_review` — Explicit mail transport review | assure | explicit cli command | local cli authorised active | active | bounded authorised active | normalised target<br>dns question<br>mail transport commands<br>tls handshake | selected public resolver<br>selected mail endpoint | required public trust file | local output deliberate | local output | none | owned or authorised acknowledgement |
| `rendered_web_capture` — Explicit local rendered web capture | investigate | explicit local tool | local tool authorised active | active | bounded authorised active | admitted resource request<br>dns question | target public service<br>dns resolver | none | local output deliberate | local output | none | authorised capture acknowledgement |
| `rendered_capture_comparison` — Offline rendered capture comparison | investigate | explicit local tool | local tool offline | offline | none | none | none | none | transient | local output | none | explicit action |
| `idn_confusables` — Browser-local IDN and confusable analysis | investigate | derived from current evidence | browser local | fast<br>deep<br>offline | none | none | none | none | transient | deliberate bounded | bounded risk input | inherited parent action |
| `analyst_cases` — Saved analyst Cases and Review Item lifecycle | respond | explicit browser action | browser local | offline | none | none | none | none | browser deliberate | deliberate bounded | none | explicit action |
| `watchlists` — Saved watchlists and monitoring views | assure | explicit browser action | browser local | fast<br>deep<br>offline<br>monitor | none | none | none | none | browser deliberate | deliberate bounded | none | explicit action |
| `offline_review` — Bounded local CLI review and derivation | investigate | explicit cli command | local cli offline | offline | none | none | none | none | local output deliberate | local output | none | explicit action |
| `portable_evidence` — Portable evidence, verification and reviewed hand-off | assure | variant specific | browser local<br>local cli offline | offline | none | none | none | variant specific | local output deliberate | deliberate bounded | none | explicit action |
| `runtime_diagnostics` — CLI runtime diagnostics | platform | explicit cli command | local cli offline<br>local cli network | offline | conditional bounded passive | fixed diagnostic probe | dns resolver<br>target public service<br>registry service | none | local output deliberate | metadata only | none | explicit network approval |
| `retained_source_sync` — Bounded public source editions | platform | variant specific | local cli network<br>hosted bounded passive<br>optional worker | None | conditional bounded passive | fixed public source check | fixed public source publisher<br>configured worker store | variant specific | local output deliberate | local output | none | explicit action |
| `workflow_execution` — Approved local CLI workflow execution | investigate | explicit cli command | local cli offline<br>local cli network | offline<br>fast<br>deep | conditional bounded passive | normalised target<br>registry query<br>whois query<br>dns question<br>public ip address<br>homepage request<br>tls handshake<br>mta sts policy request | registry service<br>dns resolver<br>target public service | none | local output deliberate | local output | none | explicit network approval |
| `scheduled_monitoring` — Optional scheduled monitoring worker | assure | operator schedule | optional worker | fast<br>compact<br>monitor | bounded passive | normalised target<br>registry query<br>dns question<br>encrypted compact watchlist<br>monitor alert summary | registry service<br>dns resolver<br>configured worker store<br>configured alert destination | worker encryption key | worker compact encrypted | deliberate bounded | none | worker configuration |
| `distributed_budgets` — Optional distributed operation budgets | platform | deployment configuration | hosted bounded passive | None | conditional bounded passive | operation control metadata | configured control provider | deployment optional | control only | metadata only | none | deployment configuration |

## CLI operation catalogue

The public command catalogue keeps its version 1 offline/network label for all 65 installed CLI operations. These operation records retain the more precise plane, activation, credential, export and scoring contract.

| Operation | Capability family | Legacy collection | Trigger | Planes | Network | Disclosure | Recipients | Credentials | Retention | Export | Scoring | Authorisation |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `command.cli.completion` | `offline_review` | offline | explicit cli command | local cli offline | none | none | none | none | local output deliberate | metadata only | none | explicit action |
| `command.cli.doctor` | `runtime_diagnostics` | network | explicit cli command | local cli offline<br>local cli network | conditional bounded passive | fixed diagnostic probe | dns resolver<br>target public service<br>registry service | none | local output deliberate | metadata only | none | explicit network approval |
| `command.cli.commands` | `offline_review` | offline | explicit cli command | local cli offline | none | none | none | none | local output deliberate | metadata only | none | explicit action |
| `command.cli.manual` | `offline_review` | offline | explicit cli command | local cli offline | none | none | none | none | local output deliberate | metadata only | none | explicit action |
| `command.cli.sources` | `retained_source_sync` | network | explicit cli command | local cli network | bounded passive | fixed public source check | fixed public source publisher | none | local output deliberate | local output | none | explicit action |
| `command.cli.manifest` | `portable_evidence` | offline | explicit cli command | local cli offline | none | none | none | optional secret passphrase file | local output deliberate | deliberate bounded | none | explicit action |
| `command.cli.map-observations` | `offline_review` | offline | explicit cli command | local cli offline | none | none | none | none | local output deliberate | local output | none | explicit action |
| `command.cli.oam-export` | `portable_evidence` | offline | explicit cli command | local cli offline | none | none | none | none | local output deliberate | deliberate bounded | none | explicit action |
| `command.cli.lookup` | `lookup` | network | explicit cli command | local cli offline<br>local cli network | conditional bounded passive | normalised target<br>registry query<br>dns question<br>whois query<br>homepage request<br>tls handshake<br>public ip address<br>selected url request | registry service<br>dns resolver<br>target public service | none | local output deliberate | local output | bounded risk and acquisition input | explicit action |
| `command.cli.bulk` | `lookup` | network | explicit cli command | local cli offline<br>local cli network | conditional bounded passive | normalised target<br>registry query<br>dns question<br>whois query<br>homepage request<br>tls handshake | registry service<br>dns resolver<br>target public service | none | local output deliberate | local output | bounded risk and acquisition input | explicit action |
| `command.cli.ct-search` | `certificate_transparency` | network | explicit cli command | local cli network | bounded passive | certificate search term | certificate transparency service | none | local output deliberate | local output | none | explicit action |
| `command.cli.ct-intake` | `offline_review` | offline | explicit cli command | local cli offline | none | none | none | none | local output deliberate | local output | none | explicit action |
| `command.cli.discover` | `offline_review` | offline | explicit cli command | local cli offline | none | none | none | none | local output deliberate | local output | none | explicit action |
| `command.cli.discover-scan` | `lookup` | network | explicit cli command | local cli offline<br>local cli network | conditional bounded passive | normalised target<br>registry query<br>dns question<br>whois query<br>homepage request<br>tls handshake | registry service<br>dns resolver<br>target public service | none | local output deliberate | local output | bounded risk and acquisition input | explicit action |
| `command.cli.posture` | `domain_posture` | network | explicit cli command | local cli network | bounded passive | normalised target<br>registry query<br>dns question<br>mta sts policy request | registry service<br>dns resolver<br>target public service | none | local output deliberate | local output | none | explicit action |
| `command.cli.resolver-compare` | `resolver_comparison` | network | explicit cli command | local cli network | bounded passive | normalised target<br>dns question | selected public resolver | none | local output deliberate | local output | none | explicit action |
| `command.cli.peeringdb-context` | `network_directory` | network | explicit cli command | local cli network | bounded passive | normalised target | selected network directory | none | local output deliberate | none | none | explicit network approval |
| `command.cli.archive-history` | `web_archive_history` | network | explicit cli command | local cli network | bounded passive | normalised target | web archive service | none | local output deliberate | local output | none | explicit action |
| `command.cli.http` | `website_probe` | network | explicit cli command | local cli network | bounded passive | normalised target<br>dns question<br>homepage request | dns resolver<br>target public service | none | local output deliberate | local output | none | explicit action |
| `command.cli.tls` | `tls_intelligence` | network | explicit cli command | local cli network | bounded passive | normalised target<br>dns question<br>tls handshake | dns resolver<br>target public service | none | local output deliberate | local output | none | explicit action |
| `command.cli.dnssec-validate` | `dnssec_validation` | network | explicit cli command | local cli authorised active | bounded authorised active | normalised target<br>dns question | selected public resolver | required public trust file | local output deliberate | local output | none | owned or authorised acknowledgement |
| `command.cli.mail-transport` | `mail_transport_review` | network | explicit cli command | local cli authorised active | bounded authorised active | normalised target<br>dns question<br>mail transport commands<br>tls handshake | selected public resolver<br>selected mail endpoint | required public trust file | local output deliberate | local output | none | owned or authorised acknowledgement |
| `command.cli.registry-support` | `offline_review` | offline | explicit cli command | local cli offline | none | none | none | none | local output deliberate | local output | none | explicit action |
| `command.cli.registry-doctor` | `offline_review` | offline | explicit cli command | local cli offline | none | none | none | none | local output deliberate | local output | none | explicit action |
| `command.cli.registry-cohort` | `offline_review` | offline | explicit cli command | local cli offline | none | none | none | none | local output deliberate | local output | none | explicit action |
| `command.cli.registrar-route` | `offline_review` | offline | explicit cli command | local cli offline | none | none | none | none | local output deliberate | local output | none | explicit action |
| `command.cli.registry-scaffold` | `offline_review` | offline | explicit cli command | local cli offline | none | none | none | none | local output deliberate | local output | none | explicit action |
| `command.cli.risk-calibrate` | `offline_review` | offline | explicit cli command | local cli offline | none | none | none | none | local output deliberate | local output | none | explicit action |
| `command.cli.lookalike-calibrate` | `offline_review` | offline | explicit cli command | local cli offline | none | none | none | none | local output deliberate | local output | none | explicit action |
| `command.cli.verify-artifact` | `portable_evidence` | offline | explicit cli command | local cli offline | none | none | none | optional secret passphrase file | local output deliberate | deliberate bounded | none | explicit action |
| `command.cli.interchange-report` | `portable_evidence` | offline | explicit cli command | local cli offline | none | none | none | optional secret passphrase file | local output deliberate | deliberate bounded | none | explicit action |
| `command.cli.inspect-archive` | `portable_evidence` | offline | explicit cli command | local cli offline | none | none | none | optional secret passphrase file | local output deliberate | deliberate bounded | none | explicit action |
| `command.cli.sign-artifact` | `portable_evidence` | offline | explicit cli command | local cli offline | none | none | none | required secret private key file | local output deliberate | deliberate bounded | none | explicit action |
| `command.cli.verify-signature` | `portable_evidence` | offline | explicit cli command | local cli offline | none | none | none | optional public key file | local output deliberate | deliberate bounded | none | explicit action |
| `command.cli.source-report` | `offline_review` | offline | explicit cli command | local cli offline | none | none | none | none | local output deliberate | local output | none | explicit action |
| `command.cli.compare` | `offline_review` | offline | explicit cli command | local cli offline | none | none | none | none | local output deliberate | local output | none | explicit action |
| `command.cli.page-compare` | `offline_review` | offline | explicit cli command | local cli offline | none | none | none | none | local output deliberate | local output | none | explicit action |
| `command.cli.mail-review` | `offline_review` | offline | explicit cli command | local cli offline | none | none | none | none | local output deliberate | local output | none | explicit action |
| `command.cli.mail-headers` | `offline_review` | offline | explicit cli command | local cli offline | none | none | none | none | local output deliberate | local output | none | explicit action |
| `command.cli.verify-dkim` | `offline_review` | offline | explicit cli command | local cli offline | none | none | none | none | local output deliberate | local output | none | explicit action |
| `command.cli.intake` | `offline_review` | offline | explicit cli command | local cli offline | none | none | none | none | local output deliberate | local output | none | explicit action |
| `command.cli.review-evidence` | `portable_evidence` | offline | explicit cli command | local cli offline | none | none | none | none | local output deliberate | deliberate bounded | none | explicit action |
| `command.cli.brief` | `offline_review` | offline | explicit cli command | local cli offline | none | none | none | none | local output deliberate | local output | none | explicit action |
| `command.cli.case` | `analyst_cases` | offline | explicit cli command | local cli offline | none | none | none | none | local output deliberate | local output | none | explicit action |
| `command.cli.indicator-set` | `portable_evidence` | offline | explicit cli command | local cli offline | none | none | none | none | local output deliberate | deliberate bounded | none | explicit action |
| `command.cli.case-pack` | `portable_evidence` | offline | explicit cli command | local cli offline | none | none | none | none | local output deliberate | deliberate bounded | none | explicit action |
| `command.cli.domain-control` | `portable_evidence` | offline | explicit cli command | local cli offline | none | none | none | none | local output deliberate | deliberate bounded | none | explicit action |
| `command.cli.monitor-once` | `lookup` | network | explicit cli command | local cli network | bounded passive | normalised target<br>registry query<br>whois query<br>dns question<br>public ip address<br>homepage request<br>tls handshake | registry service<br>dns resolver<br>target public service | none | local output deliberate | local output | none | explicit action |
| `command.cli.monitor-tick` | `lookup` | network | explicit cli command | local cli offline<br>local cli network | conditional bounded passive | normalised target<br>registry query<br>whois query<br>dns question<br>homepage request<br>tls handshake | registry service<br>dns resolver<br>target public service | none | local output deliberate | local output | none | explicit network approval |
| `command.cli.monitor-review` | `offline_review` | offline | explicit cli command | local cli offline | none | none | none | none | local output deliberate | local output | none | explicit action |
| `command.cli.assurance` | `portable_evidence` | offline | explicit cli command | local cli offline | none | none | none | none | local output deliberate | deliberate bounded | none | explicit action |
| `command.cli.change-packet` | `portable_evidence` | offline | explicit cli command | local cli offline | none | none | none | none | local output deliberate | deliberate bounded | none | explicit action |
| `command.cli.sharing-review` | `portable_evidence` | offline | explicit cli command | local cli offline | none | none | none | none | local output deliberate | deliberate bounded | none | explicit action |
| `command.cli.workflow-plan` | `offline_review` | offline | explicit cli command | local cli offline | none | none | none | none | local output deliberate | local output | none | explicit action |
| `command.cli.watchlist-review` | `offline_review` | offline | explicit cli command | local cli offline | none | none | none | none | local output deliberate | local output | none | explicit action |
| `command.cli.domain-feed` | `offline_review` | offline | explicit cli command | local cli offline | none | none | none | none | local output deliberate | local output | none | explicit action |
| `command.cli.workflow-run` | `workflow_execution` | network | explicit cli command | local cli offline<br>local cli network | conditional bounded passive | normalised target<br>registry query<br>whois query<br>dns question<br>public ip address<br>homepage request<br>tls handshake<br>mta sts policy request<br>certificate search term | registry service<br>dns resolver<br>target public service<br>certificate transparency service | none | local output deliberate | local output | none | explicit network approval |
| `command.cli.diff` | `offline_review` | offline | explicit cli command | local cli offline | none | none | none | none | local output deliberate | local output | none | explicit action |
| `command.cli.view` | `offline_review` | offline | explicit cli command | local cli offline | none | none | none | none | local output deliberate | local output | none | explicit action |
| `command.cli.certificate-editions` | `offline_review` | offline | explicit cli command | local cli offline | none | none | none | none | local output deliberate | local output | none | explicit action |
| `command.cli.mcp` | `offline_review` | offline | explicit cli command | local cli offline | none | none | none | none | local output deliberate | local output | none | explicit action |
| `command.cli.reconcile` | `offline_review` | offline | explicit cli command | local cli offline | none | none | none | none | local output deliberate | local output | none | explicit action |
| `command.cli.timeline` | `offline_review` | offline | explicit cli command | local cli offline | none | none | none | none | local output deliberate | local output | none | explicit action |
| `command.cli.prior-registration` | `offline_review` | offline | explicit cli command | local cli offline | none | none | none | none | local output deliberate | local output | none | explicit action |
| `command.cli.export` | `portable_evidence` | offline | explicit cli command | local cli offline | none | none | none | none | local output deliberate | deliberate bounded | none | explicit action |

### Conditional CLI variants

Variant rows override the aggregate operation boundary; no-request variants never inherit a collection disclosure or scoring claim.

| Operation | Variant | Trigger | Planes | Network | Disclosure | Recipients | Request budget | Response budget | Concurrency | Credentials | Retention | Export | Scoring | Authorisation | Cancellation | Partial results | Outcomes | Document states |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `command.cli.doctor` | `default_local` | explicit cli command | local cli offline | none | none | none | none | bounded runtime report | none | none | local output deliberate | metadata only | none | explicit action | not applicable | all or nothing | complete | None |
| `command.cli.doctor` | `network_opt_in` | explicit cli command | local cli network | bounded passive | fixed diagnostic probe | dns resolver<br>target public service<br>registry service | collector specific | bounded runtime report | command bounded | none | local output deliberate | metadata only | none | explicit network approval | client stops waiting | explicit per source | complete<br>partial | None |
| `command.cli.lookup` | `plan_fast` | explicit cli command | local cli offline | none | none | none | none | bounded runtime report | none | none | local output deliberate | metadata only | none | explicit action | bounded atomic | all or nothing | complete | None |
| `command.cli.lookup` | `plan_deep` | explicit cli command | local cli offline | none | none | none | none | bounded runtime report | none | none | local output deliberate | metadata only | none | explicit action | bounded atomic | all or nothing | complete | None |
| `command.cli.lookup` | `collect_fast` | explicit cli command | local cli network | bounded passive | normalised target<br>registry query<br>dns question | registry service<br>dns resolver | registry light | collector specific | command bounded | none | local output deliberate | local output | bounded risk and acquisition input | explicit action | client stops waiting | explicit per source | complete<br>partial | None |
| `command.cli.lookup` | `collect_deep` | explicit cli command | local cli network | bounded passive | normalised target<br>registry query<br>whois query<br>dns question<br>homepage request<br>tls handshake<br>public ip address<br>selected url request | registry service<br>dns resolver<br>target public service | registry deep | collector specific | command bounded | none | local output deliberate | local output | bounded risk and acquisition input | explicit action | client stops waiting | explicit per source | complete<br>partial | None |
| `command.cli.bulk` | `plan_fast` | explicit cli command | local cli offline | none | none | none | none | bounded runtime report | none | none | local output deliberate | metadata only | none | explicit action | bounded atomic | all or nothing | complete | None |
| `command.cli.bulk` | `plan_deep` | explicit cli command | local cli offline | none | none | none | none | bounded runtime report | none | none | local output deliberate | metadata only | none | explicit action | bounded atomic | all or nothing | complete | None |
| `command.cli.bulk` | `collect_fast` | explicit cli command | local cli network | bounded passive | normalised target<br>registry query<br>dns question | registry service<br>dns resolver | registry light | collector specific | command bounded | none | local output deliberate | local output | bounded risk and acquisition input | explicit action | queue stops admission | explicit per item | complete<br>partial | None |
| `command.cli.bulk` | `collect_deep` | explicit cli command | local cli network | bounded passive | normalised target<br>registry query<br>whois query<br>dns question<br>homepage request<br>tls handshake | registry service<br>dns resolver<br>target public service | registry deep | collector specific | command bounded | none | local output deliberate | local output | bounded risk and acquisition input | explicit action | queue stops admission | explicit per item | complete<br>partial | None |
| `command.cli.discover-scan` | `plan_fast` | explicit cli command | local cli offline | none | none | none | none | bounded runtime report | none | none | local output deliberate | metadata only | none | explicit action | bounded atomic | all or nothing | complete | None |
| `command.cli.discover-scan` | `plan_deep` | explicit cli command | local cli offline | none | none | none | none | bounded runtime report | none | none | local output deliberate | metadata only | none | explicit action | bounded atomic | all or nothing | complete | None |
| `command.cli.discover-scan` | `collect_fast` | explicit cli command | local cli network | bounded passive | normalised target<br>registry query<br>dns question | registry service<br>dns resolver | registry light | collector specific | command bounded | none | local output deliberate | local output | bounded risk and acquisition input | explicit action | queue stops admission | explicit per item | complete<br>partial | None |
| `command.cli.discover-scan` | `collect_deep` | explicit cli command | local cli network | bounded passive | normalised target<br>registry query<br>whois query<br>dns question<br>homepage request<br>tls handshake | registry service<br>dns resolver<br>target public service | registry deep | collector specific | command bounded | none | local output deliberate | local output | bounded risk and acquisition input | explicit action | queue stops admission | explicit per item | complete<br>partial | None |
| `command.cli.monitor-tick` | `preview` | explicit cli command | local cli offline | none | none | none | none | bounded local input | none | none | local output deliberate | local output | none | explicit action | bounded atomic | explicit document | complete<br>partial | None |
| `command.cli.monitor-tick` | `approved_cycle` | explicit cli command | local cli network | bounded passive | normalised target<br>registry query<br>whois query<br>dns question<br>homepage request<br>tls handshake | registry service<br>dns resolver<br>target public service | collector specific | collector specific | command bounded | none | local output deliberate | local output | none | explicit network approval | queue stops admission | explicit per item | complete<br>partial | None |
| `command.cli.workflow-run` | `unapproved_run` | explicit cli command | local cli offline | none | none | none | none | bounded local input | command bounded | none | local output deliberate | local output | none | explicit action | step stops admission | explicit step | complete<br>partial<br>blocked | complete<br>partial<br>awaiting network approval<br>awaiting analyst selection<br>awaiting review confirmation<br>step failed |
| `command.cli.workflow-run` | `approved_run` | explicit cli command | local cli offline<br>local cli network | conditional bounded passive | normalised target<br>registry query<br>whois query<br>dns question<br>public ip address<br>homepage request<br>tls handshake<br>mta sts policy request<br>certificate search term | registry service<br>dns resolver<br>target public service<br>certificate transparency service | workflow step specific | collector specific | command bounded | none | local output deliberate | local output | none | explicit network approval | step stops admission | explicit step | complete<br>partial<br>blocked | complete<br>partial<br>awaiting analyst selection<br>awaiting review confirmation<br>step failed |

## Hosted policy and budget bindings

Runtime configuration and admission remain with their existing enforcement owners. This table records the exact stable identities that the manifest validates against them.

| Capability | Feature policy | Hard dependencies | Operation budget variants |
| --- | --- | --- | --- |
| `lookup` | `lookup` | None | `lookup_fast` → `registry_light`<br>`lookup_deep` → `registry_deep`<br>`bulk_fast` → `registry_light`<br>`bulk_deep` → `registry_deep` |
| `rdap` | `rdap` | None | `rdap` → `registry_light` |
| `rdap_nameserver_search` | `rdap_nameserver_search` | `rdap` | `rdap_nameserver_search` → `registry_light` |
| `whois` | `whois` | None | `whois` → `registry_deep` |
| `availability` | `availability` | None | `availability_fast` → `registry_light`<br>`availability_deep` → `registry_deep` |
| `dns_intelligence` | `dns_intelligence` | None | Parent operation budget |
| `website_probe` | `website_probe` | None | Parent operation budget |
| `tls_intelligence` | `tls_intelligence` | None | Parent operation budget |
| `certificate_transparency` | `certificate_transparency` | None | `certificate_transparency` → `certificate_search` |
| `domain_feed_search` | None | None | `domain_feed_search` → `certificate_search` |
| `domain_posture` | `domain_posture` | `dns_intelligence` | `domain_posture` → `posture_audit` |
| `resolver_comparison` | `resolver_comparison` | `dns_intelligence` | `resolver_comparison` → `posture_audit` |
| `web_archive_history` | `web_archive_history` | None | `web_archive_history` → `certificate_search` |

### Worker-cycle bounds

| Capability | Maximum lookups | Maximum processed deliveries | Soft cycle budget | Minimum lookup window |
| --- | ---: | ---: | ---: | ---: |
| `scheduled_monitoring` | 2 | 8 | 24000 ms | 0 ms |

### Distributed-control bounds

| Capability | Request timeout | Response | Provider-unavailable retry hint | Request attempts | Automatic retries | Default lease | Lease range | Maximum counter |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| `distributed_budgets` | 4000 ms | 16384 bytes | 5 seconds | 1 | 0 | 300000 ms | 30000–900000 ms | 1000000000 |

### Rendered-capture bounds

| Capability | Requests | Hosts | URL length | Deadline | Per response | Aggregate transfer | Manifest | DOM digest | Screenshot | DOM elements | DOM projection | Visible-text input |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| `rendered_web_capture` | 100 | 30 | 2048 characters | 30000 ms | 4194304 bytes | 25165824 bytes | 1048576 bytes | 1048576 bytes | 10485760 bytes | 20000 | 262144 characters | 262144 bytes |

## Request and failure contracts

| Capability | Request budget | Response budget | Concurrency | Cancellation | Partial results | Normalised outcomes | Document states |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `lookup` | variant specific | collector specific | registry deep | variant specific | variant specific | complete<br>partial<br>blocked<br>unsupported<br>unavailable<br>budget exhausted | None |
| `rdap` | registry light | collector specific | registry light | bounded atomic | explicit document | complete<br>partial<br>blocked<br>unsupported<br>unavailable<br>budget exhausted | None |
| `rdap_nameserver_search` | registry light | collector specific | registry light | client stops waiting | explicit document | complete<br>partial<br>blocked<br>unsupported<br>unavailable<br>budget exhausted | None |
| `whois` | registry deep | collector specific | registry deep | bounded atomic | explicit document | complete<br>partial<br>blocked<br>unsupported<br>unavailable<br>budget exhausted | None |
| `availability` | variant specific | collector specific | registry light | bounded atomic | explicit document | complete<br>partial<br>blocked<br>unsupported<br>unavailable<br>budget exhausted | None |
| `domain_evidence` | collector specific | collector specific | registry deep | bounded atomic | explicit per source | complete<br>partial<br>blocked<br>unsupported<br>unavailable<br>budget exhausted | None |
| `dns_intelligence` | collector specific | collector specific | registry deep | bounded atomic | explicit per source | complete<br>partial<br>blocked<br>unsupported<br>unavailable<br>budget exhausted | None |
| `website_probe` | collector specific | collector specific | registry deep | bounded atomic | explicit per source | complete<br>partial<br>blocked<br>unsupported<br>unavailable<br>budget exhausted | None |
| `tls_intelligence` | collector specific | collector specific | registry deep | bounded atomic | explicit document | complete<br>partial<br>blocked<br>unsupported<br>unavailable<br>budget exhausted | None |
| `certificate_transparency` | certificate search | collector specific | certificate search | client stops waiting | explicit document | complete<br>partial<br>blocked<br>unsupported<br>unavailable<br>budget exhausted | None |
| `security_txt` | collector specific | collector specific | registry deep | client stops waiting | explicit document | complete<br>partial<br>blocked<br>unsupported<br>unavailable<br>budget exhausted | None |
| `external_intelligence` | collector specific | collector specific | registry deep | client stops waiting | explicit per source | complete<br>partial<br>blocked<br>unsupported<br>unavailable<br>budget exhausted | None |
| `urlscan_search` | collector specific | collector specific | registry deep | client stops waiting | explicit document | complete<br>partial<br>blocked<br>unsupported<br>unavailable<br>budget exhausted | None |
| `urlhaus_host` | collector specific | collector specific | registry deep | client stops waiting | explicit document | complete<br>partial<br>blocked<br>unsupported<br>unavailable<br>budget exhausted | None |
| `threatfox_domain_ioc` | collector specific | collector specific | registry deep | client stops waiting | explicit document | complete<br>partial<br>blocked<br>unsupported<br>unavailable<br>budget exhausted | None |
| `domain_feed_search` | certificate search | bounded runtime report | certificate search | cooperative | explicit per source | complete<br>partial<br>blocked<br>unsupported<br>unavailable<br>budget exhausted | None |
| `registrar_rdap` | collector specific | collector specific | registry deep | bounded atomic | explicit document | complete<br>partial<br>blocked<br>unsupported<br>unavailable<br>budget exhausted | None |
| `network_context` | collector specific | collector specific | registry deep | bounded atomic | explicit document | complete<br>partial<br>blocked<br>unsupported<br>unavailable<br>budget exhausted | None |
| `reverse_dns` | collector specific | collector specific | registry deep | bounded atomic | explicit document | complete<br>partial<br>blocked<br>unsupported<br>unavailable<br>budget exhausted | None |
| `network_directory` | collector specific | collector specific | command bounded | cooperative | explicit document | complete<br>partial<br>blocked<br>unsupported<br>unavailable<br>budget exhausted | None |
| `domain_posture` | posture audit | collector specific | posture audit | client stops waiting | explicit per source | complete<br>partial<br>blocked<br>unsupported<br>unavailable<br>budget exhausted | None |
| `resolver_comparison` | posture audit | collector specific | posture audit | client stops waiting | explicit per source | complete<br>partial<br>blocked<br>unsupported<br>unavailable<br>budget exhausted | None |
| `web_archive_history` | certificate search | collector specific | certificate search | client stops waiting | explicit per source | complete<br>partial<br>blocked<br>unsupported<br>unavailable<br>budget exhausted | None |
| `dnssec_validation` | authorised dnssec | collector specific | command bounded | client stops waiting | explicit document | complete<br>partial<br>blocked<br>unsupported<br>unavailable<br>budget exhausted | None |
| `mail_transport_review` | authorised mail transport | collector specific | command bounded | client stops waiting | explicit per source | complete<br>partial<br>blocked<br>unsupported<br>unavailable<br>budget exhausted | None |
| `rendered_web_capture` | authorised rendered capture | bounded rendered capture | single capture | cooperative | explicit document | complete<br>partial<br>blocked<br>unavailable<br>budget exhausted | None |
| `rendered_capture_comparison` | none | bounded local input | none | not applicable | explicit document | complete<br>partial<br>blocked<br>unsupported<br>unavailable | None |
| `idn_confusables` | none | none | none | not applicable | explicit document | complete<br>partial<br>blocked<br>unsupported<br>unavailable<br>stale | None |
| `analyst_cases` | none | bounded local input | none | not applicable | explicit document | complete<br>partial<br>blocked<br>unsupported<br>unavailable<br>stale | None |
| `watchlists` | none | bounded local input | none | not applicable | explicit per source | complete<br>partial<br>blocked<br>unsupported<br>unavailable<br>stale | None |
| `offline_review` | none | bounded local input | none | variant specific | variant specific | complete<br>partial<br>blocked<br>unsupported<br>unavailable<br>stale | None |
| `portable_evidence` | none | bounded portable document | none | variant specific | variant specific | complete<br>partial<br>blocked<br>unsupported<br>unavailable<br>stale | None |
| `runtime_diagnostics` | collector specific | bounded runtime report | command bounded | variant specific | variant specific | complete<br>partial<br>blocked<br>unsupported<br>unavailable<br>budget exhausted | None |
| `retained_source_sync` | collector specific | bounded portable document | command bounded | cooperative | fail closed | complete<br>blocked<br>unavailable<br>stale | None |
| `workflow_execution` | variant specific | bounded local input | command bounded | step stops admission | explicit step | complete<br>partial<br>blocked | complete<br>partial<br>awaiting network approval<br>awaiting analyst selection<br>awaiting review confirmation<br>step failed |
| `scheduled_monitoring` | worker cycle | bounded compact state | worker bounded | queue stops admission | explicit per source | complete<br>partial<br>blocked<br>unavailable<br>budget exhausted | None |
| `distributed_budgets` | control provider specific | bounded runtime report | none | not applicable | fail closed | complete<br>budget exhausted<br>unavailable | None |

### CLI request and failure contracts

| Operation | Request budget | Response budget | Concurrency | Cancellation | Partial results | Normalised outcomes | Document states |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `command.cli.completion` | none | bounded runtime report | none | not applicable | all or nothing | complete | None |
| `command.cli.doctor` | variant specific | bounded runtime report | command bounded | client stops waiting | explicit per source | complete<br>partial | None |
| `command.cli.commands` | none | bounded runtime report | none | not applicable | all or nothing | complete | None |
| `command.cli.manual` | none | bounded runtime report | none | not applicable | all or nothing | complete | None |
| `command.cli.sources` | collector specific | bounded portable document | command bounded | cooperative | fail closed | complete<br>blocked<br>unavailable | None |
| `command.cli.manifest` | none | bounded portable document | none | bounded atomic | all or nothing | complete | None |
| `command.cli.map-observations` | none | bounded local input | none | bounded atomic | explicit per item | complete<br>partial | None |
| `command.cli.oam-export` | none | bounded portable document | none | bounded atomic | explicit per item | complete<br>partial | None |
| `command.cli.lookup` | variant specific | collector specific | command bounded | client stops waiting | explicit per source | complete<br>partial | None |
| `command.cli.bulk` | variant specific | collector specific | command bounded | queue stops admission | explicit per item | complete<br>partial | None |
| `command.cli.ct-search` | certificate search | collector specific | command bounded | client stops waiting | explicit document | complete<br>partial | None |
| `command.cli.ct-intake` | none | bounded local input | none | bounded atomic | explicit per item | complete<br>partial | None |
| `command.cli.discover` | none | bounded local input | none | bounded atomic | explicit per item | complete<br>partial | None |
| `command.cli.discover-scan` | variant specific | collector specific | command bounded | queue stops admission | explicit per item | complete<br>partial | None |
| `command.cli.posture` | posture audit | collector specific | command bounded | client stops waiting | explicit per source | complete<br>partial | None |
| `command.cli.resolver-compare` | collector specific | collector specific | command bounded | client stops waiting | explicit per source | complete<br>partial | None |
| `command.cli.peeringdb-context` | collector specific | collector specific | command bounded | cooperative | explicit document | complete<br>partial | None |
| `command.cli.archive-history` | collector specific | collector specific | command bounded | client stops waiting | explicit per source | complete<br>partial | None |
| `command.cli.http` | collector specific | collector specific | command bounded | client stops waiting | explicit document | complete<br>partial | None |
| `command.cli.tls` | collector specific | collector specific | command bounded | client stops waiting | explicit document | complete<br>partial | None |
| `command.cli.dnssec-validate` | authorised dnssec | collector specific | command bounded | client stops waiting | explicit document | complete<br>partial | None |
| `command.cli.mail-transport` | authorised mail transport | collector specific | command bounded | client stops waiting | explicit per source | complete<br>partial | None |
| `command.cli.registry-support` | none | bounded local input | none | bounded atomic | all or nothing | complete | None |
| `command.cli.registry-doctor` | none | bounded local input | none | bounded atomic | explicit per source | complete<br>partial | None |
| `command.cli.registry-cohort` | none | bounded local input | none | bounded atomic | explicit per item | complete<br>partial | None |
| `command.cli.registrar-route` | none | bounded local input | none | bounded atomic | all or nothing | complete | None |
| `command.cli.registry-scaffold` | none | bounded local input | none | not applicable | all or nothing | complete | None |
| `command.cli.risk-calibrate` | none | bounded local input | none | bounded atomic | all or nothing | complete | None |
| `command.cli.lookalike-calibrate` | none | bounded local input | none | bounded atomic | all or nothing | complete | None |
| `command.cli.verify-artifact` | none | bounded portable document | none | bounded atomic | explicit document | complete<br>partial | None |
| `command.cli.interchange-report` | none | bounded portable document | none | bounded atomic | explicit document | complete<br>partial<br>unsupported<br>unavailable | None |
| `command.cli.inspect-archive` | none | bounded portable document | none | bounded atomic | explicit document | complete<br>partial<br>unavailable | None |
| `command.cli.sign-artifact` | none | bounded portable document | none | bounded atomic | all or nothing | complete | None |
| `command.cli.verify-signature` | none | bounded portable document | none | bounded atomic | explicit document | complete<br>partial<br>unavailable | None |
| `command.cli.source-report` | none | bounded local input | none | bounded atomic | explicit per item | complete<br>partial | None |
| `command.cli.compare` | none | bounded local input | none | bounded atomic | explicit per source | complete<br>partial | None |
| `command.cli.page-compare` | none | bounded local input | none | bounded atomic | explicit per source | complete<br>partial | None |
| `command.cli.mail-review` | none | bounded local input | none | bounded atomic | explicit per item | complete<br>partial | None |
| `command.cli.mail-headers` | none | bounded local input | none | bounded atomic | explicit per item | complete<br>partial | None |
| `command.cli.verify-dkim` | none | bounded local input | none | bounded atomic | explicit per item | complete<br>partial | None |
| `command.cli.intake` | none | bounded local input | none | bounded atomic | explicit per item | complete<br>partial | None |
| `command.cli.review-evidence` | none | bounded portable document | none | bounded atomic | explicit document | complete<br>partial<br>blocked | None |
| `command.cli.brief` | none | bounded local input | none | bounded atomic | explicit per source | complete<br>partial | None |
| `command.cli.case` | none | bounded local input | none | bounded atomic | all or nothing | complete | None |
| `command.cli.indicator-set` | none | bounded portable document | none | bounded atomic | all or nothing | complete | None |
| `command.cli.case-pack` | none | bounded portable document | none | bounded atomic | all or nothing | complete | None |
| `command.cli.domain-control` | none | bounded portable document | none | bounded atomic | explicit per source | complete<br>partial | None |
| `command.cli.monitor-once` | collector specific | collector specific | command bounded | queue stops admission | explicit per item | complete<br>partial | None |
| `command.cli.monitor-tick` | collector specific | collector specific | command bounded | queue stops admission | explicit per item | complete<br>partial | None |
| `command.cli.monitor-review` | none | bounded local input | none | bounded atomic | all or nothing | complete | None |
| `command.cli.assurance` | none | bounded portable document | none | bounded atomic | explicit per source | complete<br>partial | None |
| `command.cli.change-packet` | none | bounded portable document | none | bounded atomic | explicit document | complete<br>partial<br>blocked | None |
| `command.cli.sharing-review` | none | bounded portable document | none | bounded atomic | explicit document | complete<br>partial<br>blocked | None |
| `command.cli.workflow-plan` | none | bounded local input | none | not applicable | all or nothing | complete | None |
| `command.cli.watchlist-review` | none | bounded local input | none | bounded atomic | explicit per item | complete<br>partial | None |
| `command.cli.domain-feed` | none | bounded local input | none | cooperative | explicit per item | complete<br>partial | None |
| `command.cli.workflow-run` | variant specific | collector specific | command bounded | step stops admission | explicit step | complete<br>partial<br>blocked | complete<br>partial<br>awaiting network approval<br>awaiting analyst selection<br>awaiting review confirmation<br>step failed |
| `command.cli.diff` | none | bounded local input | none | bounded atomic | explicit per source | complete<br>partial | None |
| `command.cli.view` | none | bounded local input | none | bounded atomic | all or nothing | complete | None |
| `command.cli.certificate-editions` | none | bounded local input | none | bounded atomic | explicit per source | complete<br>partial | None |
| `command.cli.mcp` | none | bounded local input | none | bounded atomic | all or nothing | complete | None |
| `command.cli.reconcile` | none | bounded local input | none | bounded atomic | explicit per source | complete<br>partial | None |
| `command.cli.timeline` | none | bounded local input | none | bounded atomic | explicit per source | complete<br>partial | None |
| `command.cli.prior-registration` | none | bounded local input | none | bounded atomic | explicit per source | complete<br>partial | None |
| `command.cli.export` | none | bounded portable document | none | bounded atomic | all or nothing | complete | None |

## Browser and command-line workflows

Each command has one primary task. A related entry point does not guarantee identical inputs, options, requests or output. Use the operation records above for the exact execution boundary.

| Task | Browser entry | CLI commands | Difference |
| --- | --- | --- | --- |
| Check a target | `/lookup` | `lookup`, `http`, `tls` | The console groups results by target; the CLI also exposes individual checks. |
| Inspect infrastructure | `/lookup` | `posture`, `resolver-compare`, `peeringdb-context`, `archive-history`, `dnssec-validate` | Related evidence can appear in Lookup. Standalone requests and offline verification are command-specific. |
| Authorised mail transport | No direct entry | `mail-transport` | Explicit protocol checks require a local operator. Reading mail evidence is separate. |
| Compare or inspect retained files | `/lookup` | `compare`, `page-compare`, `diff`, `view`, `brief`, `prior-registration`, `review-evidence` | The console shows supported local previews; file formats, filters and terminal output differ. |
| Read a message, link or report | `/lookup`, `/link-inspector` | `mail-review`, `mail-headers`, `verify-dkim`, `intake` | Public inspection is limited to pasted links and text. File tools use the console or local CLI. |
| Triage a list | `/bulk` | `bulk` | Interactive review and saved sessions are browser features. File input and scripted output use the CLI. |
| Review candidate names | `/discover` | `discover`, `discover-scan` | Generation and collection are separate; running a scan is an explicit choice. |
| Review brands | `/brands` | `lookalike-calibrate` | Saved profiles remain in the workspace. File-based calibration does not update them. |
| Inspect registration support | `/registry-support` | `registry-support`, `registry-cohort`, `registrar-route` | Interactive support tables and local routing or cohort reports use different selections. |
| Maintain source editions | No direct entry | `registry-doctor`, `registry-scaffold`, `sources`, `source-report`, `risk-calibrate` | Local files, source maintenance and evaluation datasets are not edited by the site. |
| Review Cases and handoffs | `/cases` | `case`, `case-pack`, `sharing-review`, `change-packet` | Commands operate on supplied copies, not a live browser Case. Linked handoff downloads are browser-only. |
| Inspect an archive or original | `/dashboard`, `/cases` | `verify-artifact`, `inspect-archive` | Local command verification is not an import. The browser previews selected records before recovery. |
| Exchange evidence | `/cases`, `/lookup` | `export`, `manifest`, `indicator-set`, `interchange-report`, `oam-export`, `map-observations` | These commands offer additional conversions; a browser download is not a general interchange reader. |
| Sign or verify a file signature | No direct entry | `sign-artifact`, `verify-signature` | Signing material and detached signature checks stay with the local operator. |
| Review a change or assurance plan | `/brands`, `/monitor?view=timeline` | `domain-control`, `assurance`, `reconcile`, `timeline` | Stored history is workspace-specific. File-based reconciliation cannot alter a workspace. |
| Review certificates | `/monitor?view=certificates`, `/lookup` | `ct-search`, `ct-intake`, `certificate-editions` | A search, an imported observation and a comparison of retained editions are distinct operations. |
| Plan and run repeated checks | `/monitor?view=watchlists` | `monitor-once`, `monitor-tick`, `monitor-review`, `watchlist-review`, `domain-feed` | The console can simulate a plan. A simulation does not start a local run or configure a schedule. |
| Review saved work | `/monitor`, `/monitor?view=campaigns`, `/monitor?view=relationships`, `/monitor?view=rules` | No direct entry | The review inbox, campaign graph and interactive rule replay require workspace context. |
| Run local workflows | No direct entry | `workflow-plan`, `workflow-run`, `mcp` | Local process control and automation do not run in the hosted browser. |
| Review examples and interpretation | `/resources`, `/examples`, `/coverage`, `/methodology` | No direct entry | Interactive examples and reference navigation are published resources, not installed commands. |
| Find command help | `/cli`, `/cli/commands` | `commands`, `manual` | The public reference describes the site version; installed help describes your copy. |
| Check an installation | No direct entry | `completion`, `doctor` | Shell setup and runtime checks depend on the local installation. |

## Lookup evidence handoffs

Scope: registration, address and mail projections in the cross-consumer checks. A field outside a row is not promised in that projection. An observation time belongs to its source; a receipt time is never a substitute.

| Projection | Fields | Time retained | Limited evidence | Selection | Why |
| --- | --- | --- | --- | --- | --- |
| Lookup page | registrar, created, expires, nameservers | per source | marked | publication | Registration key facts attribute a publication. Resolver results have a separate evidence view. |
| Case snapshot | registrar, created, expires, nameservers, mx, spf, dmarc | observed check only; dated mail only | found records only | qualified | A compact history point keeps mail flags and one check time, not the detailed address answers or per-source clocks. |
| Case checkpoints | registrar, created, expires, nameservers, a, aaaa, mx, spf, dmarc | per source; dated only | marked | publication | Selected facts keep their own time and limits. An undated fact cannot support a dated checkpoint. |
| Case recheck from a saved Lookup | registrar, created, expires, nameservers, a, aaaa, mx, spf, dmarc | per source; dated only | marked | publication | A recheck requires an observation clock. The file’s save time cannot replace it. |
| Case recheck from an export | registrar, created, expires, nameservers, a, aaaa | per source; dated only | marked | publication | The portable recheck reader does not admit mail flags from the separate claim projection. |
| export replay | registrar, created, expires, nameservers, a, aaaa | per source | marked | publication | Replay lists the recorded facts, not the separate mail claims or a compact check time. |
| command-line brief | registrar, created, expires, nameservers, mx, spf, dmarc | per source | marked | qualified | The summary retains source-qualified registration and mail facts, not address lists. |
| Bulk row | registrar, created, expires, nameservers, a, aaaa, mx, spf, dmarc | no field clock; dated mail only | marked | qualified | A compact row has source and query states but no individual publication clocks. |
| saved Bulk session | registrar, created, expires, nameservers, a, aaaa, mx, spf, dmarc | no field clock; dated mail only | marked | qualified | The saved summary drops per-query diagnostics. Empty address lists cannot establish absence. |
| Monitor from Lookup | registrar, created, expires, nameservers, mx, spf, dmarc | observed check only | withheld | qualified | The list keeps dated checks, not address sets or a limit per value. Limited values cannot form baselines. |
| Monitor from Bulk | registrar, created, expires, nameservers, mx, spf, dmarc | receipt check only | withheld | qualified | The row supplies only receipt time. No address sets or limited values enter the change baseline. |
| scheduled Monitor check | registrar, created, expires, nameservers, mx, spf, dmarc | observed check only | withheld | qualified | The schedule records its check and selected publication. It drops address lists and cannot store per-value limits. |

## Privacy limitations

### Unified Lookup and bounded multi-target collection

- Targets are disclosed only to the source families eligible for the selected mode.
- Fast, Compact, Deep and monitoring retain distinct request, evidence and storage boundaries.
- Only explicit selected-URL collection in a single full Deep Lookup sends a path and query; fragments are excluded.
- A source failure or omission remains explicit and never establishes absence or safety.

### RDAP registration and allocation evidence

- Published registration and allocation data remains attributed to its RDAP service.
- Missing or redacted fields do not establish absence, ownership or operational control.

### Registry-scoped RDAP nameserver search

- The query is limited to one selected registry and is not a global reverse-nameserver inventory.

### Referral-aware WHOIS publication evidence

- Registry and referral publications remain separately attributed and can disagree.
- Raw WHOIS payloads and expanded contact data are excluded from compact retention.

### Authority-aware registration availability

- Authoritative registration publications take precedence. When they are inconclusive, positive authoritative DNS delegation can support registered status at medium confidence.
- Missing DNS never proves availability. Page, mail and heuristic evidence cannot decide registration existence.

### Bounded domain evidence collection

- Each source retains its own state, observation time, completeness and limitations.
- Fast and Compact never inherit the richer Deep request or storage contract.
- A URL path and query are sent only after separate selection in a full Deep Lookup.

### DNS intelligence

- Resolver answers are point-in-time publications and do not prove provider ownership or control.

### Bounded homepage or selected static page evidence

- Static captured evidence is not a browser execution, vulnerability test or proof of page purpose.
- Selected-URL collection sends the path and query only after explicit selection; retained paths and page-derived text still require privacy review.
- Complete query-bearing URLs, cookies, credentials, scripts and raw page content are not retained.

### Bounded TLS connection and certificate evidence

- PKIX, hostname, validity and connection states remain independent and point-in-time.
- A successful handshake is not a safety, ownership or intent verdict.

### Certificate Transparency search

- Search results are lower-bound public log observations and do not prove current deployment or control.

### Optional security.txt collection

- Publication is a source-attributed contact route, not proof that it is monitored or appropriate.

### Selected optional intelligence providers

- Optional providers remain off unless configured and selected for one Deep Lookup.
- A provider report or miss remains attributed and is not proof of maliciousness, safety or absence.

### Archived public scan verdict search

- Archived scan history is searched without submitting a new scan.

### Archived malware-host search

- One exact host search is performed without submitting a URL, file or report.

### Retained malware-indicator search

- One exact retained-indicator search is performed without submitting an indicator or sample.

### Optional cached domain-feed search

- Disabled until operator configuration. Only explicit feed identifiers, exact hosts and literal terms are sent to the configured cache service; Brand and Case identities stay local.
- Queries do not contact candidate targets or enable monitoring. The service retains public feed snapshots, not search terms; refresh requests to fixed publishers contain no analyst selection.
- Manual browser and CLI file review remains available without this connection. Feed membership, file freshness and per-host observation times are separate; inclusion changes no score or availability decision.

### Eligible registrar RDAP follow-up

- At most one eligible registry-advertised HTTPS service is followed and it never overwrites registry evidence.

### Observed endpoint network context

- One observed public endpoint does not establish an origin host, hosting control or ownership.

### Public-address reverse DNS

- PTR names are publisher-controlled context and do not prove ownership or service identity.

### Selected network directory

- One explicit ASN and minimal fields are sent to the fixed community-maintained directory. No contacts, bulk fetching, retries, cache, export file or hosted redistribution.
- The operator must acknowledge permitted operational use or existing provider permission. Membership and missing entries do not establish ownership, reachability or reputation.

### Owned-domain posture review

- Posture findings describe bounded public registry, DNS and MTA-STS publication evidence and never change configuration.
- Inherited DMARC and direct parent delegation require a separate opt-in: up to 32 additional TXT questions within ten seconds cover ancestor policies, reporting-destination boundaries and authorisation. One parent NS discovery and A/AAAA discovery for at most two parent servers precede one pinned public-address DNS/TCP question per server. No messages are sent; recursive policy and direct referral observations remain separate.

### Selected resolver comparison

- Explicitly selected HTTPS resolvers receive the hostname and A/AAAA questions. Four requests maximum; normal Lookup, Bulk and monitoring do not invoke this action.
- Resolver agreement is not authoritative truth or local DNSSEC validation. Provider retention policies apply.
- Off unless the deployment operator explicitly enables it; the emergency switch still disables it.

### Web archive history

- The Internet Archive receives the registrable domain in two requests for its earliest and latest homepage captures. No page content, retries or automatic invocation by Lookup, Bulk or monitoring.
- Captures show when the archive recorded the homepage, not ownership or continuous operation. The archive’s own terms and privacy policy apply.
- Off unless the deployment operator explicitly enables it; the emergency switch still disables it.

### Explicit DNSSEC validation

- The selected resolver receives the bounded DNS questions for this explicitly authorised run.
- DNSSEC assurance remains separate from routing, DANE, PKIX and ownership claims.

### Explicit mail transport review

- The action never sends mail, authenticates, tests relay, enumerates recipients or retries automatically.
- DNSSEC, TLSA, DANE, PKIX, STARTTLS and SMTP states remain independently attributed.

### Explicit local rendered web capture

- Each admitted resource request discloses its exact URL, including path and query, its GET or HEAD method, and ordinary allowlisted request headers to that public resource endpoint; DNS questions are disclosed to the configured resolver.
- Structured outputs exclude request paths, queries, headers and bodies, but the control-sanitised page title and screenshot retain page-controlled content that may reproduce a path or query.
- Rendered capture executes page JavaScript and remains separate from hosted Lookup and the distributable CLI.
- An optional local plan selects up to four subsequent URLs in fresh pages within the same total collection bounds; declared selection steps do not establish clicks, form submission or a redirect chain.

### Offline rendered capture comparison

- The comparator reads only two selected bounded local capture sets and makes no network request.
- It reports independent verified components and never emits a combined similarity, intent or maliciousness score.

### Browser-local IDN and confusable analysis

- Local string similarity and script analysis do not establish impersonation, intent or maliciousness.

### Saved analyst Cases and Review Item lifecycle

- Cases and Review Items remain in the selected workspace unless deliberately exported: the current browser profile for the browser deployment, or the selected filesystem folder in the standalone local application.
- Review decisions retain stable subject identity, the reviewed material fingerprint, rationale, timestamps, expiry and bounded associations; current titles, evidence summaries and source values remain derived.
- Analyst assertions, response actions and Review Item lifecycle decisions never rewrite their source evidence or start collection, reporting, monitoring or enforcement.
- Missing, partial, stale, truncated or unavailable evidence cannot resolve a Review Item; changed material evidence and expired decisions return it to review.

### Saved watchlists and monitoring views

- Saved monitoring state is not refreshed automatically unless a separately configured worker is used.
- A recorded change, its earlier value and up to four later values stay in the watchlist until they are reviewed or the domain or list is removed. A review states only that someone looked at the change.

### Bounded local CLI review and derivation

- Offline commands read only selected bounded local inputs and make no network request.
- Generated output remains under the operator's local retention and deletion control.

### Portable evidence, verification and reviewed hand-off

- Integrity, structure, signature and content assurance remain separate checks.
- Browser exports require an explicit browser action; CLI exports, verification and review require an explicit CLI command.
- Sharing a generated artefact is a deliberate action outside the collection runtime.
- Evidence packages retain selected JSON, screenshots and opaque file bytes unchanged, without redaction. Whole-package encryption is optional; ordinary ZIPs and folders remain unencrypted. Review uploads nothing and changes no saved records; workspace import requires a separate preview and confirmation.

### CLI runtime diagnostics

- Network diagnostics run only with the explicit network option and use fixed diagnostic targets.

### Bounded public source editions

- Refreshes use fixed publishers and do not receive investigation targets, evidence or workspace data.
- An explicitly configured hosted worker retains public candidates, controls and active editions separately. The campaign reader is authenticated and reads one fixed active slot without fetching from publishers.
- The CLI writes only the selected local cache or review file and does not install a schedule. Explicit Lookup cache selection does not contact the publisher.

### Approved local CLI workflow execution

- Only installed fixed-recipe steps can run, and each network invocation requires explicit approval.
- Analyst-selection placeholders pause without interpretation or collection.

### Optional scheduled monitoring worker

- The worker retains only the documented compact encrypted projection and is not general evidence custody.
- Recorded changes stay in that projection until they are reviewed or the domain or list is removed. One shared review applies to everyone signed in to the deployment and does not name its author.
- Disabling collection does not delete retained ciphertext; deletion remains deliberate.
- An optional operator-configured alert receives only a generated watchlist ID, run status, change count and check time with fixed schema and explanation. Names, domains and evidence are excluded; delivery stops with the monitoring cycle.

### Optional distributed operation budgets

- Budget records contain operation classes and bounded counters, not targets or evidence contents.
- Unavailable distributed controls make configured network-heavy operations fail closed.

## CLI privacy limitations

| Operation | Fixed limitations |
| --- | --- |
| `command.cli.completion` | The command emits fixed installed metadata and makes no network request or local evidence read. |
| `command.cli.doctor` | Network diagnostics are opt-in and use only fixed public diagnostic destinations. |
| `command.cli.commands` | The command emits fixed installed metadata and makes no network request or local evidence read. |
| `command.cli.manual` | The command emits fixed installed metadata and makes no network request or local evidence read. |
| `command.cli.sources` | Each explicit invocation fetches only the selected public catalogue and reads or writes only its selected local file and transient lock.<br>No lookup target, local file content or credentials are sent. Review candidates are not applied automatically. |
| `command.cli.manifest` | The command reads only selected bounded local input and makes no network request.<br>Output remains under the operator's local retention and deletion control. |
| `command.cli.map-observations` | The command reads only selected bounded local input and makes no network request.<br>Output remains under the operator's local retention and deletion control. |
| `command.cli.oam-export` | The command reads only selected bounded local input and makes no network request.<br>Output remains under the operator's local retention and deletion control. |
| `command.cli.lookup` | Only the source families eligible for the selected command and mode receive the bounded target representation.<br>The plan variant is request-free; collection retains the selected command and mode's evidence and persistence contract. |
| `command.cli.bulk` | Only the source families eligible for the selected command and mode receive the bounded target representation.<br>The plan variant is request-free; collection retains the selected command and mode's evidence and persistence contract. |
| `command.cli.ct-search` | The bounded search term is sent to the fixed Certificate Transparency search service. |
| `command.cli.ct-intake` | The command reads only selected bounded local input and makes no network request.<br>Output remains under the operator's local retention and deletion control. |
| `command.cli.discover` | The command reads only selected bounded local input and makes no network request.<br>Output remains under the operator's local retention and deletion control. |
| `command.cli.discover-scan` | Only the source families eligible for the selected command and mode receive the bounded target representation.<br>The plan variant is request-free; collection retains the selected command and mode's evidence and persistence contract. |
| `command.cli.posture` | The posture review performs bounded RDAP, DNS and MTA-STS publication checks without changing configuration. |
| `command.cli.resolver-compare` | The explicitly selected resolvers receive four bounded A/AAAA questions over HTTPS. No target connection, retry or automatic invocation by other commands. |
| `command.cli.peeringdb-context` | One ASN is sent to the selected fixed directory for acknowledged permitted operational use or existing provider permission. No contact expansion, cache, output file or automatic invocation. Provider terms still apply. |
| `command.cli.archive-history` | The Internet Archive receives the registrable domain in two bounded requests for its earliest and latest homepage captures. No page content, retry or automatic invocation by other commands. |
| `command.cli.http` | The target public service receives one bounded SSRF-guarded homepage workflow. |
| `command.cli.tls` | The selected public endpoint receives one bounded certificate connection. |
| `command.cli.dnssec-validate` | The selected resolver receives the bounded questions only after the owned-or-authorised acknowledgement.<br>The local trust anchor is read from the selected file and is never transmitted. |
| `command.cli.mail-transport` | The command requires both owned-or-authorised and active-probe acknowledgements.<br>It never sends mail, authenticates, tests relay, enumerates recipients or retries automatically. |
| `command.cli.registry-support` | The command reads only selected bounded local input and makes no network request.<br>Output remains under the operator's local retention and deletion control. |
| `command.cli.registry-doctor` | The command reads only selected bounded local input and makes no network request.<br>Output remains under the operator's local retention and deletion control. |
| `command.cli.registry-cohort` | The command reads only selected bounded local input and makes no network request.<br>Output remains under the operator's local retention and deletion control. |
| `command.cli.registrar-route` | The command reads only selected bounded local input and makes no network request.<br>Output remains under the operator's local retention and deletion control. |
| `command.cli.registry-scaffold` | The command reads only selected bounded local input and makes no network request.<br>Output remains under the operator's local retention and deletion control. |
| `command.cli.risk-calibrate` | The command reads only selected bounded local input and makes no network request.<br>Output remains under the operator's local retention and deletion control. |
| `command.cli.lookalike-calibrate` | The command reads only selected bounded local input and makes no network request.<br>Output remains under the operator's local retention and deletion control. |
| `command.cli.verify-artifact` | The command reads only selected bounded local input and makes no network request.<br>Output remains under the operator's local retention and deletion control. |
| `command.cli.interchange-report` | The command reads only selected bounded local input and makes no network request.<br>Output remains under the operator's local retention and deletion control. |
| `command.cli.inspect-archive` | The command reads only selected bounded local input and makes no network request.<br>Output remains under the operator's local retention and deletion control. |
| `command.cli.sign-artifact` | The command reads only selected bounded local input and makes no network request.<br>Output remains under the operator's local retention and deletion control. |
| `command.cli.verify-signature` | The command reads only selected bounded local input and makes no network request.<br>Output remains under the operator's local retention and deletion control. |
| `command.cli.source-report` | The command reads only selected bounded local input and makes no network request.<br>Output remains under the operator's local retention and deletion control. |
| `command.cli.compare` | The command reads only selected bounded local input and makes no network request.<br>Output remains under the operator's local retention and deletion control. |
| `command.cli.page-compare` | The command reads only selected bounded local input and makes no network request.<br>Output remains under the operator's local retention and deletion control. |
| `command.cli.mail-review` | The command reads only selected bounded local input and makes no network request.<br>Output remains under the operator's local retention and deletion control. |
| `command.cli.mail-headers` | The command reads only selected bounded local input and makes no network request.<br>Output remains under the operator's local retention and deletion control. |
| `command.cli.verify-dkim` | The command reads only selected bounded local input and makes no network request.<br>Output remains under the operator's local retention and deletion control. |
| `command.cli.intake` | The command reads only selected bounded local input and makes no network request.<br>Output remains under the operator's local retention and deletion control. |
| `command.cli.review-evidence` | The command reads only selected bounded local input and makes no network request.<br>Output remains under the operator's local retention and deletion control. |
| `command.cli.brief` | The command reads only selected bounded local input and makes no network request.<br>Output remains under the operator's local retention and deletion control. |
| `command.cli.case` | The command reads only selected bounded local input and makes no network request.<br>Output remains under the operator's local retention and deletion control. |
| `command.cli.indicator-set` | The command reads only selected bounded local input and makes no network request.<br>Output remains under the operator's local retention and deletion control. |
| `command.cli.case-pack` | The command reads only selected bounded local input and makes no network request.<br>Output remains under the operator's local retention and deletion control. |
| `command.cli.domain-control` | The command reads only selected bounded local input and makes no network request.<br>Output remains under the operator's local retention and deletion control. |
| `command.cli.monitor-once` | The one-shot monitor reads selected local control state and performs only the bounded scheduled review collection.<br>Its checkpoint and review evidence do not calculate Risk or Opportunity scores. |
| `command.cli.monitor-tick` | A selected private local file retains compact evidence, quota counters and the existing dispatcher cursor; no hosted schedule is enabled.<br>The plan selects collection purpose and cadence independently from review priority. No Brand-based risk score is calculated. |
| `command.cli.monitor-review` | The command reads only selected bounded local input and makes no network request.<br>Output remains under the operator's local retention and deletion control. |
| `command.cli.assurance` | The command reads only selected bounded local input and makes no network request.<br>Output remains under the operator's local retention and deletion control. |
| `command.cli.change-packet` | The command reads only selected bounded local input and makes no network request.<br>Output remains under the operator's local retention and deletion control. |
| `command.cli.sharing-review` | The command reads only selected bounded local input and makes no network request.<br>Output remains under the operator's local retention and deletion control. |
| `command.cli.workflow-plan` | The command reads only selected bounded local input and makes no network request.<br>Output remains under the operator's local retention and deletion control. |
| `command.cli.watchlist-review` | The command reads only selected bounded local input and makes no network request.<br>Output remains under the operator's local retention and deletion control. |
| `command.cli.domain-feed` | The command reads only selected bounded local input and makes no network request.<br>Output remains under the operator's local retention and deletion control. |
| `command.cli.workflow-run` | Only fixed installed recipe steps can run, and every network invocation requires explicit approval. |
| `command.cli.diff` | The command reads only selected bounded local input and makes no network request.<br>Output remains under the operator's local retention and deletion control. |
| `command.cli.view` | The command reads only selected bounded local input and makes no network request.<br>Output remains under the operator's local retention and deletion control. |
| `command.cli.certificate-editions` | The command reads only selected bounded local input and makes no network request.<br>Output remains under the operator's local retention and deletion control. |
| `command.cli.mcp` | The command reads only selected bounded local input and makes no network request.<br>Output remains under the operator's local retention and deletion control. |
| `command.cli.reconcile` | The command reads only selected bounded local input and makes no network request.<br>Output remains under the operator's local retention and deletion control. |
| `command.cli.timeline` | The command reads only selected bounded local input and makes no network request.<br>Output remains under the operator's local retention and deletion control. |
| `command.cli.prior-registration` | The command reads only selected bounded local input and makes no network request.<br>Output remains under the operator's local retention and deletion control. |
| `command.cli.export` | The command reads only selected bounded local input and makes no network request.<br>Output remains under the operator's local retention and deletion control. |

## Invariants

- Availability is dynamic state, not an execution plane.
- A capability family link does not override an operation's execution plane, trigger, credential or request contract.
- Fast, Compact, Deep, monitoring, offline review and authorised active actions remain distinct.
- Partial, blocked, unsupported, unavailable, stale and budget-exhausted document outcomes remain explicit; cancellation is reported separately.
- The manifest contains only fixed metadata; it cannot contain a target, credential, runtime secret or collected evidence value.
