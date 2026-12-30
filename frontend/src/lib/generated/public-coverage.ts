// Generated from canonical runtime-neutral metadata. Do not edit by hand.
export const PUBLIC_COVERAGE = {
  "distinctions": [
    {
      "id": "implemented",
      "label": "What the software can check",
      "description": "The catalogue lists features built into the software, where they run and what evidence they can return."
    },
    {
      "id": "reviewed",
      "label": "What we test",
      "description": "Repeatable examples or checks against a versioned specification test how a feature handles results and failures. They do not test live services."
    },
    {
      "id": "runtime",
      "label": "Which sources responded during your lookup",
      "description": "Check the source status and observation time in your own result. A listed service may not have answered that request."
    },
    {
      "id": "optional",
      "label": "What needs extra setup",
      "description": "Some checks require a site setting, a specific mode, a file, credentials or separate authorisation."
    },
    {
      "id": "unsupported",
      "label": "What is outside the scope",
      "description": "For example, preparing a response does not send it, and ordinary Lookup does not start a separate active check."
    },
    {
      "id": "partial",
      "label": "What a partial result means",
      "description": "A source may fail or reach a limit before returning all the data. An omitted field does not prove that the record is missing."
    }
  ],
  "summary": {
    "capabilityFamilies": 37,
    "cliOperations": 65,
    "registrySnapshot": {
      "schema": "whoisleuth\u002eregistry-standards-coverage",
      "version": 1,
      "verifiedAt": "2026-12-05",
      "counts": {
        "activeTlds": 1435,
        "countryCode": 309,
        "nonCountryCode": 1126,
        "generic": 1108,
        "genericRestricted": 3,
        "sponsored": 14,
        "infrastructure": 1,
        "rdapBootstrapServiceGroups": 594,
        "genericAndRestrictedRdapCovered": 1111,
        "sponsoredRdapCovered": 12,
        "infrastructureRdapCovered": 0
      },
      "exceptionCount": 3,
      "interpretation": "This official-source snapshot describes published service coverage at the verification date. It does not test current reachability or decide registration, availability, ownership, safety, or maliciousness."
    }
  },
  "capabilities": [
    {
      "id": "lookup",
      "title": "Unified Lookup and bounded multi-target collection",
      "job": "investigate",
      "implemented": true,
      "reviewBasis": "Versioned capability contract and deterministic repository verification",
      "optionalOrConfigurationDependent": false,
      "executionPlanes": [
        "hosted_bounded_passive"
      ],
      "scanModes": [
        "fast",
        "compact",
        "deep",
        "monitor"
      ],
      "networkMode": "bounded_passive",
      "runtimeAvailability": "not_evaluated_by_public_catalogue",
      "outcomes": [
        "complete",
        "partial",
        "blocked",
        "unsupported",
        "unavailable",
        "budget_exhausted"
      ],
      "partialResultContract": "variant_specific",
      "limitations": [
        "Targets are disclosed only to the source families eligible for the selected mode.",
        "Fast, Compact, Deep and monitoring retain distinct request, evidence and storage boundaries.",
        "Only explicit selected-URL collection in a single full Deep Lookup sends a path and query; fragments are excluded.",
        "A source failure or omission remains explicit and never establishes absence or safety."
      ]
    },
    {
      "id": "rdap",
      "title": "RDAP registration and allocation evidence",
      "job": "investigate",
      "implemented": true,
      "reviewBasis": "Versioned capability contract and deterministic repository verification",
      "optionalOrConfigurationDependent": false,
      "executionPlanes": [
        "hosted_bounded_passive"
      ],
      "scanModes": [
        "fast",
        "compact",
        "deep",
        "monitor"
      ],
      "networkMode": "bounded_passive",
      "runtimeAvailability": "not_evaluated_by_public_catalogue",
      "outcomes": [
        "complete",
        "partial",
        "blocked",
        "unsupported",
        "unavailable",
        "budget_exhausted"
      ],
      "partialResultContract": "explicit_document",
      "limitations": [
        "Published registration and allocation data remains attributed to its RDAP service.",
        "Missing or redacted fields do not establish absence, ownership or operational control."
      ]
    },
    {
      "id": "rdap_nameserver_search",
      "title": "Registry-scoped RDAP nameserver search",
      "job": "investigate",
      "implemented": true,
      "reviewBasis": "Versioned capability contract and deterministic repository verification",
      "optionalOrConfigurationDependent": false,
      "executionPlanes": [
        "hosted_bounded_passive"
      ],
      "scanModes": [
        "deep"
      ],
      "networkMode": "bounded_passive",
      "runtimeAvailability": "not_evaluated_by_public_catalogue",
      "outcomes": [
        "complete",
        "partial",
        "blocked",
        "unsupported",
        "unavailable",
        "budget_exhausted"
      ],
      "partialResultContract": "explicit_document",
      "limitations": [
        "The query is limited to one selected registry and is not a global reverse-nameserver inventory."
      ]
    },
    {
      "id": "whois",
      "title": "Referral-aware WHOIS publication evidence",
      "job": "investigate",
      "implemented": true,
      "reviewBasis": "Versioned capability contract and deterministic repository verification",
      "optionalOrConfigurationDependent": false,
      "executionPlanes": [
        "hosted_bounded_passive"
      ],
      "scanModes": [
        "deep",
        "monitor"
      ],
      "networkMode": "bounded_passive",
      "runtimeAvailability": "not_evaluated_by_public_catalogue",
      "outcomes": [
        "complete",
        "partial",
        "blocked",
        "unsupported",
        "unavailable",
        "budget_exhausted"
      ],
      "partialResultContract": "explicit_document",
      "limitations": [
        "Registry and referral publications remain separately attributed and can disagree.",
        "Raw WHOIS payloads and expanded contact data are excluded from compact retention."
      ]
    },
    {
      "id": "availability",
      "title": "Authority-aware registration availability",
      "job": "investigate",
      "implemented": true,
      "reviewBasis": "Versioned capability contract and deterministic repository verification",
      "optionalOrConfigurationDependent": false,
      "executionPlanes": [
        "hosted_bounded_passive"
      ],
      "scanModes": [
        "fast",
        "compact",
        "deep",
        "monitor"
      ],
      "networkMode": "conditional_bounded_passive",
      "runtimeAvailability": "not_evaluated_by_public_catalogue",
      "outcomes": [
        "complete",
        "partial",
        "blocked",
        "unsupported",
        "unavailable",
        "budget_exhausted"
      ],
      "partialResultContract": "explicit_document",
      "limitations": [
        "Authoritative registration publications take precedence. When they are inconclusive, positive authoritative DNS delegation can support registered status at medium confidence.",
        "Missing DNS never proves availability. Page, mail and heuristic evidence cannot decide registration existence."
      ]
    },
    {
      "id": "domain_evidence",
      "title": "Bounded domain evidence collection",
      "job": "investigate",
      "implemented": true,
      "reviewBasis": "Versioned capability contract and deterministic repository verification",
      "optionalOrConfigurationDependent": false,
      "executionPlanes": [
        "hosted_bounded_passive"
      ],
      "scanModes": [
        "fast",
        "compact",
        "deep",
        "monitor"
      ],
      "networkMode": "conditional_bounded_passive",
      "runtimeAvailability": "not_evaluated_by_public_catalogue",
      "outcomes": [
        "complete",
        "partial",
        "blocked",
        "unsupported",
        "unavailable",
        "budget_exhausted"
      ],
      "partialResultContract": "explicit_per_source",
      "limitations": [
        "Each source retains its own state, observation time, completeness and limitations.",
        "Fast and Compact never inherit the richer Deep request or storage contract.",
        "A URL path and query are sent only after separate selection in a full Deep Lookup."
      ]
    },
    {
      "id": "dns_intelligence",
      "title": "DNS intelligence",
      "job": "investigate",
      "implemented": true,
      "reviewBasis": "Versioned capability contract and deterministic repository verification",
      "optionalOrConfigurationDependent": false,
      "executionPlanes": [
        "hosted_bounded_passive"
      ],
      "scanModes": [
        "deep",
        "monitor"
      ],
      "networkMode": "bounded_passive",
      "runtimeAvailability": "not_evaluated_by_public_catalogue",
      "outcomes": [
        "complete",
        "partial",
        "blocked",
        "unsupported",
        "unavailable",
        "budget_exhausted"
      ],
      "partialResultContract": "explicit_per_source",
      "limitations": [
        "Resolver answers are point-in-time publications and do not prove provider ownership or control."
      ]
    },
    {
      "id": "website_probe",
      "title": "Bounded homepage or selected static page evidence",
      "job": "investigate",
      "implemented": true,
      "reviewBasis": "Versioned capability contract and deterministic repository verification",
      "optionalOrConfigurationDependent": false,
      "executionPlanes": [
        "hosted_bounded_passive"
      ],
      "scanModes": [
        "deep"
      ],
      "networkMode": "bounded_passive",
      "runtimeAvailability": "not_evaluated_by_public_catalogue",
      "outcomes": [
        "complete",
        "partial",
        "blocked",
        "unsupported",
        "unavailable",
        "budget_exhausted"
      ],
      "partialResultContract": "explicit_per_source",
      "limitations": [
        "Static captured evidence is not a browser execution, vulnerability test or proof of page purpose.",
        "Selected-URL collection sends the path and query only after explicit selection; retained paths and page-derived text still require privacy review.",
        "Complete query-bearing URLs, cookies, credentials, scripts and raw page content are not retained."
      ]
    },
    {
      "id": "tls_intelligence",
      "title": "Bounded TLS connection and certificate evidence",
      "job": "assure",
      "implemented": true,
      "reviewBasis": "Versioned capability contract and deterministic repository verification",
      "optionalOrConfigurationDependent": false,
      "executionPlanes": [
        "hosted_bounded_passive"
      ],
      "scanModes": [
        "deep"
      ],
      "networkMode": "bounded_passive",
      "runtimeAvailability": "not_evaluated_by_public_catalogue",
      "outcomes": [
        "complete",
        "partial",
        "blocked",
        "unsupported",
        "unavailable",
        "budget_exhausted"
      ],
      "partialResultContract": "explicit_document",
      "limitations": [
        "PKIX, hostname, validity and connection states remain independent and point-in-time.",
        "A successful handshake is not a safety, ownership or intent verdict."
      ]
    },
    {
      "id": "certificate_transparency",
      "title": "Certificate Transparency search",
      "job": "investigate",
      "implemented": true,
      "reviewBasis": "Versioned capability contract and deterministic repository verification",
      "optionalOrConfigurationDependent": false,
      "executionPlanes": [
        "hosted_bounded_passive"
      ],
      "scanModes": [
        "deep"
      ],
      "networkMode": "bounded_passive",
      "runtimeAvailability": "not_evaluated_by_public_catalogue",
      "outcomes": [
        "complete",
        "partial",
        "blocked",
        "unsupported",
        "unavailable",
        "budget_exhausted"
      ],
      "partialResultContract": "explicit_document",
      "limitations": [
        "Search results are lower-bound public log observations and do not prove current deployment or control."
      ]
    },
    {
      "id": "security_txt",
      "title": "Optional security.txt collection",
      "job": "respond",
      "implemented": true,
      "reviewBasis": "Versioned capability contract and deterministic repository verification",
      "optionalOrConfigurationDependent": false,
      "executionPlanes": [
        "hosted_bounded_passive"
      ],
      "scanModes": [
        "deep"
      ],
      "networkMode": "bounded_passive",
      "runtimeAvailability": "not_evaluated_by_public_catalogue",
      "outcomes": [
        "complete",
        "partial",
        "blocked",
        "unsupported",
        "unavailable",
        "budget_exhausted"
      ],
      "partialResultContract": "explicit_document",
      "limitations": [
        "Publication is a source-attributed contact route, not proof that it is monitored or appropriate."
      ]
    },
    {
      "id": "external_intelligence",
      "title": "Selected optional intelligence providers",
      "job": "investigate",
      "implemented": true,
      "reviewBasis": "Versioned capability contract and deterministic repository verification",
      "optionalOrConfigurationDependent": true,
      "executionPlanes": [
        "hosted_bounded_passive"
      ],
      "scanModes": [
        "deep"
      ],
      "networkMode": "bounded_passive",
      "runtimeAvailability": "not_evaluated_by_public_catalogue",
      "outcomes": [
        "complete",
        "partial",
        "blocked",
        "unsupported",
        "unavailable",
        "budget_exhausted"
      ],
      "partialResultContract": "explicit_per_source",
      "limitations": [
        "Optional providers remain off unless configured and selected for one Deep Lookup.",
        "A provider report or miss remains attributed and is not proof of maliciousness, safety or absence."
      ]
    },
    {
      "id": "urlscan_search",
      "title": "Archived public scan verdict search",
      "job": "investigate",
      "implemented": true,
      "reviewBasis": "Versioned capability contract and deterministic repository verification",
      "optionalOrConfigurationDependent": true,
      "executionPlanes": [
        "hosted_bounded_passive"
      ],
      "scanModes": [
        "deep"
      ],
      "networkMode": "bounded_passive",
      "runtimeAvailability": "not_evaluated_by_public_catalogue",
      "outcomes": [
        "complete",
        "partial",
        "blocked",
        "unsupported",
        "unavailable",
        "budget_exhausted"
      ],
      "partialResultContract": "explicit_document",
      "limitations": [
        "Archived scan history is searched without submitting a new scan."
      ]
    },
    {
      "id": "urlhaus_host",
      "title": "Archived malware-host search",
      "job": "investigate",
      "implemented": true,
      "reviewBasis": "Versioned capability contract and deterministic repository verification",
      "optionalOrConfigurationDependent": true,
      "executionPlanes": [
        "hosted_bounded_passive"
      ],
      "scanModes": [
        "deep"
      ],
      "networkMode": "bounded_passive",
      "runtimeAvailability": "not_evaluated_by_public_catalogue",
      "outcomes": [
        "complete",
        "partial",
        "blocked",
        "unsupported",
        "unavailable",
        "budget_exhausted"
      ],
      "partialResultContract": "explicit_document",
      "limitations": [
        "One exact host search is performed without submitting a URL, file or report."
      ]
    },
    {
      "id": "threatfox_domain_ioc",
      "title": "Retained malware-indicator search",
      "job": "investigate",
      "implemented": true,
      "reviewBasis": "Versioned capability contract and deterministic repository verification",
      "optionalOrConfigurationDependent": true,
      "executionPlanes": [
        "hosted_bounded_passive"
      ],
      "scanModes": [
        "deep"
      ],
      "networkMode": "bounded_passive",
      "runtimeAvailability": "not_evaluated_by_public_catalogue",
      "outcomes": [
        "complete",
        "partial",
        "blocked",
        "unsupported",
        "unavailable",
        "budget_exhausted"
      ],
      "partialResultContract": "explicit_document",
      "limitations": [
        "One exact retained-indicator search is performed without submitting an indicator or sample."
      ]
    },
    {
      "id": "domain_feed_search",
      "title": "Optional cached domain-feed search",
      "job": "investigate",
      "implemented": true,
      "reviewBasis": "Versioned capability contract and deterministic repository verification",
      "optionalOrConfigurationDependent": true,
      "executionPlanes": [
        "hosted_bounded_passive"
      ],
      "scanModes": [],
      "networkMode": "bounded_passive",
      "runtimeAvailability": "not_evaluated_by_public_catalogue",
      "outcomes": [
        "complete",
        "partial",
        "blocked",
        "unsupported",
        "unavailable",
        "budget_exhausted"
      ],
      "partialResultContract": "explicit_per_source",
      "limitations": [
        "Disabled until operator configuration. Only explicit feed identifiers, exact hosts and literal terms are sent to the configured cache service; Brand and Case identities stay local.",
        "Queries do not contact candidate targets or enable monitoring. The service retains public feed snapshots, not search terms; refresh requests to fixed publishers contain no analyst selection.",
        "Manual browser and CLI file review remains available without this connection. Feed membership, file freshness and per-host observation times are separate; inclusion changes no score or availability decision."
      ]
    },
    {
      "id": "registrar_rdap",
      "title": "Eligible registrar RDAP follow-up",
      "job": "investigate",
      "implemented": true,
      "reviewBasis": "Versioned capability contract and deterministic repository verification",
      "optionalOrConfigurationDependent": false,
      "executionPlanes": [
        "hosted_bounded_passive"
      ],
      "scanModes": [
        "deep"
      ],
      "networkMode": "conditional_bounded_passive",
      "runtimeAvailability": "not_evaluated_by_public_catalogue",
      "outcomes": [
        "complete",
        "partial",
        "blocked",
        "unsupported",
        "unavailable",
        "budget_exhausted"
      ],
      "partialResultContract": "explicit_document",
      "limitations": [
        "At most one eligible registry-advertised HTTPS service is followed and it never overwrites registry evidence."
      ]
    },
    {
      "id": "network_context",
      "title": "Observed endpoint network context",
      "job": "investigate",
      "implemented": true,
      "reviewBasis": "Versioned capability contract and deterministic repository verification",
      "optionalOrConfigurationDependent": false,
      "executionPlanes": [
        "hosted_bounded_passive"
      ],
      "scanModes": [
        "deep"
      ],
      "networkMode": "conditional_bounded_passive",
      "runtimeAvailability": "not_evaluated_by_public_catalogue",
      "outcomes": [
        "complete",
        "partial",
        "blocked",
        "unsupported",
        "unavailable",
        "budget_exhausted"
      ],
      "partialResultContract": "explicit_document",
      "limitations": [
        "One observed public endpoint does not establish an origin host, hosting control or ownership."
      ]
    },
    {
      "id": "reverse_dns",
      "title": "Public-address reverse DNS",
      "job": "investigate",
      "implemented": true,
      "reviewBasis": "Versioned capability contract and deterministic repository verification",
      "optionalOrConfigurationDependent": false,
      "executionPlanes": [
        "hosted_bounded_passive"
      ],
      "scanModes": [
        "deep"
      ],
      "networkMode": "conditional_bounded_passive",
      "runtimeAvailability": "not_evaluated_by_public_catalogue",
      "outcomes": [
        "complete",
        "partial",
        "blocked",
        "unsupported",
        "unavailable",
        "budget_exhausted"
      ],
      "partialResultContract": "explicit_document",
      "limitations": [
        "PTR names are publisher-controlled context and do not prove ownership or service identity."
      ]
    },
    {
      "id": "network_directory",
      "title": "Selected network directory",
      "job": "investigate",
      "implemented": true,
      "reviewBasis": "Versioned capability contract and deterministic repository verification",
      "optionalOrConfigurationDependent": false,
      "executionPlanes": [
        "local_cli_network"
      ],
      "scanModes": [],
      "networkMode": "bounded_passive",
      "runtimeAvailability": "not_evaluated_by_public_catalogue",
      "outcomes": [
        "complete",
        "partial",
        "blocked",
        "unsupported",
        "unavailable",
        "budget_exhausted"
      ],
      "partialResultContract": "explicit_document",
      "limitations": [
        "One explicit ASN and minimal fields are sent to the fixed community-maintained directory. No contacts, bulk fetching, retries, cache, export file or hosted redistribution.",
        "The operator must acknowledge permitted operational use or existing provider permission. Membership and missing entries do not establish ownership, reachability or reputation."
      ]
    },
    {
      "id": "domain_posture",
      "title": "Owned-domain posture review",
      "job": "assure",
      "implemented": true,
      "reviewBasis": "Versioned capability contract and deterministic repository verification",
      "optionalOrConfigurationDependent": false,
      "executionPlanes": [
        "hosted_bounded_passive"
      ],
      "scanModes": [
        "deep"
      ],
      "networkMode": "bounded_passive",
      "runtimeAvailability": "not_evaluated_by_public_catalogue",
      "outcomes": [
        "complete",
        "partial",
        "blocked",
        "unsupported",
        "unavailable",
        "budget_exhausted"
      ],
      "partialResultContract": "explicit_per_source",
      "limitations": [
        "Posture findings describe bounded public registry, DNS and MTA-STS publication evidence and never change configuration.",
        "Inherited DMARC and direct parent delegation require a separate opt-in: up to 32 additional TXT questions within ten seconds cover ancestor policies, reporting-destination boundaries and authorisation. One parent NS discovery and A/AAAA discovery for at most two parent servers precede one pinned public-address DNS/TCP question per server. No messages are sent; recursive policy and direct referral observations remain separate."
      ]
    },
    {
      "id": "resolver_comparison",
      "title": "Selected resolver comparison",
      "job": "assure",
      "implemented": true,
      "reviewBasis": "Versioned capability contract and deterministic repository verification",
      "optionalOrConfigurationDependent": false,
      "executionPlanes": [
        "hosted_bounded_passive"
      ],
      "scanModes": [
        "deep"
      ],
      "networkMode": "bounded_passive",
      "runtimeAvailability": "not_evaluated_by_public_catalogue",
      "outcomes": [
        "complete",
        "partial",
        "blocked",
        "unsupported",
        "unavailable",
        "budget_exhausted"
      ],
      "partialResultContract": "explicit_per_source",
      "limitations": [
        "Explicitly selected HTTPS resolvers receive the hostname and A/AAAA questions. Four requests maximum; normal Lookup, Bulk and monitoring do not invoke this action.",
        "Resolver agreement is not authoritative truth or local DNSSEC validation. Provider retention policies apply.",
        "Off unless the deployment operator explicitly enables it; the emergency switch still disables it."
      ]
    },
    {
      "id": "web_archive_history",
      "title": "Web archive history",
      "job": "investigate",
      "implemented": true,
      "reviewBasis": "Versioned capability contract and deterministic repository verification",
      "optionalOrConfigurationDependent": false,
      "executionPlanes": [
        "hosted_bounded_passive"
      ],
      "scanModes": [
        "deep"
      ],
      "networkMode": "bounded_passive",
      "runtimeAvailability": "not_evaluated_by_public_catalogue",
      "outcomes": [
        "complete",
        "partial",
        "blocked",
        "unsupported",
        "unavailable",
        "budget_exhausted"
      ],
      "partialResultContract": "explicit_per_source",
      "limitations": [
        "The Internet Archive receives the registrable domain in two requests for its earliest and latest homepage captures. No page content, retries or automatic invocation by Lookup, Bulk or monitoring.",
        "Captures show when the archive recorded the homepage, not ownership or continuous operation. The archive’s own terms and privacy policy apply.",
        "Off unless the deployment operator explicitly enables it; the emergency switch still disables it."
      ]
    },
    {
      "id": "dnssec_validation",
      "title": "Explicit DNSSEC validation",
      "job": "assure",
      "implemented": true,
      "reviewBasis": "Versioned capability contract and deterministic repository verification",
      "optionalOrConfigurationDependent": true,
      "executionPlanes": [
        "local_cli_authorised_active"
      ],
      "scanModes": [
        "active"
      ],
      "networkMode": "bounded_authorised_active",
      "runtimeAvailability": "not_evaluated_by_public_catalogue",
      "outcomes": [
        "complete",
        "partial",
        "blocked",
        "unsupported",
        "unavailable",
        "budget_exhausted"
      ],
      "partialResultContract": "explicit_document",
      "limitations": [
        "The selected resolver receives the bounded DNS questions for this explicitly authorised run.",
        "DNSSEC assurance remains separate from routing, DANE, PKIX and ownership claims."
      ]
    },
    {
      "id": "mail_transport_review",
      "title": "Explicit mail transport review",
      "job": "assure",
      "implemented": true,
      "reviewBasis": "Versioned capability contract and deterministic repository verification",
      "optionalOrConfigurationDependent": true,
      "executionPlanes": [
        "local_cli_authorised_active"
      ],
      "scanModes": [
        "active"
      ],
      "networkMode": "bounded_authorised_active",
      "runtimeAvailability": "not_evaluated_by_public_catalogue",
      "outcomes": [
        "complete",
        "partial",
        "blocked",
        "unsupported",
        "unavailable",
        "budget_exhausted"
      ],
      "partialResultContract": "explicit_per_source",
      "limitations": [
        "The action never sends mail, authenticates, tests relay, enumerates recipients or retries automatically.",
        "DNSSEC, TLSA, DANE, PKIX, STARTTLS and SMTP states remain independently attributed."
      ]
    },
    {
      "id": "rendered_web_capture",
      "title": "Explicit local rendered web capture",
      "job": "investigate",
      "implemented": true,
      "reviewBasis": "Versioned capability contract and deterministic repository verification",
      "optionalOrConfigurationDependent": false,
      "executionPlanes": [
        "local_tool_authorised_active"
      ],
      "scanModes": [
        "active"
      ],
      "networkMode": "bounded_authorised_active",
      "runtimeAvailability": "not_evaluated_by_public_catalogue",
      "outcomes": [
        "complete",
        "partial",
        "blocked",
        "unavailable",
        "budget_exhausted"
      ],
      "partialResultContract": "explicit_document",
      "limitations": [
        "Each admitted resource request discloses its exact URL, including path and query, its GET or HEAD method, and ordinary allowlisted request headers to that public resource endpoint; DNS questions are disclosed to the configured resolver.",
        "Structured outputs exclude request paths, queries, headers and bodies, but the control-sanitised page title and screenshot retain page-controlled content that may reproduce a path or query.",
        "Rendered capture executes page JavaScript and remains separate from hosted Lookup and the distributable CLI.",
        "An optional local plan selects up to four subsequent URLs in fresh pages within the same total collection bounds; declared selection steps do not establish clicks, form submission or a redirect chain."
      ]
    },
    {
      "id": "rendered_capture_comparison",
      "title": "Offline rendered capture comparison",
      "job": "investigate",
      "implemented": true,
      "reviewBasis": "Versioned capability contract and deterministic repository verification",
      "optionalOrConfigurationDependent": false,
      "executionPlanes": [
        "local_tool_offline"
      ],
      "scanModes": [
        "offline"
      ],
      "networkMode": "none",
      "runtimeAvailability": "not_evaluated_by_public_catalogue",
      "outcomes": [
        "complete",
        "partial",
        "blocked",
        "unsupported",
        "unavailable"
      ],
      "partialResultContract": "explicit_document",
      "limitations": [
        "The comparator reads only two selected bounded local capture sets and makes no network request.",
        "It reports independent verified components and never emits a combined similarity, intent or maliciousness score."
      ]
    },
    {
      "id": "idn_confusables",
      "title": "Browser-local IDN and confusable analysis",
      "job": "investigate",
      "implemented": true,
      "reviewBasis": "Versioned capability contract and deterministic repository verification",
      "optionalOrConfigurationDependent": false,
      "executionPlanes": [
        "browser_local"
      ],
      "scanModes": [
        "fast",
        "deep",
        "offline"
      ],
      "networkMode": "none",
      "runtimeAvailability": "not_evaluated_by_public_catalogue",
      "outcomes": [
        "complete",
        "partial",
        "blocked",
        "unsupported",
        "unavailable",
        "stale"
      ],
      "partialResultContract": "explicit_document",
      "limitations": [
        "Local string similarity and script analysis do not establish impersonation, intent or maliciousness."
      ]
    },
    {
      "id": "analyst_cases",
      "title": "Saved analyst Cases and Review Item lifecycle",
      "job": "respond",
      "implemented": true,
      "reviewBasis": "Versioned capability contract and deterministic repository verification",
      "optionalOrConfigurationDependent": false,
      "executionPlanes": [
        "browser_local"
      ],
      "scanModes": [
        "offline"
      ],
      "networkMode": "none",
      "runtimeAvailability": "not_evaluated_by_public_catalogue",
      "outcomes": [
        "complete",
        "partial",
        "blocked",
        "unsupported",
        "unavailable",
        "stale"
      ],
      "partialResultContract": "explicit_document",
      "limitations": [
        "Cases and Review Items remain in the selected workspace unless deliberately exported: the current browser profile for the browser deployment, or the selected filesystem folder in the standalone local application.",
        "Review decisions retain stable subject identity, the reviewed material fingerprint, rationale, timestamps, expiry and bounded associations; current titles, evidence summaries and source values remain derived.",
        "Analyst assertions, response actions and Review Item lifecycle decisions never rewrite their source evidence or start collection, reporting, monitoring or enforcement.",
        "Missing, partial, stale, truncated or unavailable evidence cannot resolve a Review Item; changed material evidence and expired decisions return it to review."
      ]
    },
    {
      "id": "watchlists",
      "title": "Saved watchlists and monitoring views",
      "job": "assure",
      "implemented": true,
      "reviewBasis": "Versioned capability contract and deterministic repository verification",
      "optionalOrConfigurationDependent": false,
      "executionPlanes": [
        "browser_local"
      ],
      "scanModes": [
        "fast",
        "deep",
        "offline",
        "monitor"
      ],
      "networkMode": "none",
      "runtimeAvailability": "not_evaluated_by_public_catalogue",
      "outcomes": [
        "complete",
        "partial",
        "blocked",
        "unsupported",
        "unavailable",
        "stale"
      ],
      "partialResultContract": "explicit_per_source",
      "limitations": [
        "Saved monitoring state is not refreshed automatically unless a separately configured worker is used.",
        "A recorded change, its earlier value and up to four later values stay in the watchlist until they are reviewed or the domain or list is removed. A review states only that someone looked at the change."
      ]
    },
    {
      "id": "offline_review",
      "title": "Bounded local CLI review and derivation",
      "job": "investigate",
      "implemented": true,
      "reviewBasis": "Versioned capability contract and deterministic repository verification",
      "optionalOrConfigurationDependent": false,
      "executionPlanes": [
        "local_cli_offline"
      ],
      "scanModes": [
        "offline"
      ],
      "networkMode": "none",
      "runtimeAvailability": "not_evaluated_by_public_catalogue",
      "outcomes": [
        "complete",
        "partial",
        "blocked",
        "unsupported",
        "unavailable",
        "stale"
      ],
      "partialResultContract": "variant_specific",
      "limitations": [
        "Offline commands read only selected bounded local inputs and make no network request.",
        "Generated output remains under the operator's local retention and deletion control."
      ]
    },
    {
      "id": "portable_evidence",
      "title": "Portable evidence, verification and reviewed hand-off",
      "job": "assure",
      "implemented": true,
      "reviewBasis": "Versioned capability contract and deterministic repository verification",
      "optionalOrConfigurationDependent": true,
      "executionPlanes": [
        "browser_local",
        "local_cli_offline"
      ],
      "scanModes": [
        "offline"
      ],
      "networkMode": "none",
      "runtimeAvailability": "not_evaluated_by_public_catalogue",
      "outcomes": [
        "complete",
        "partial",
        "blocked",
        "unsupported",
        "unavailable",
        "stale"
      ],
      "partialResultContract": "variant_specific",
      "limitations": [
        "Integrity, structure, signature and content assurance remain separate checks.",
        "Browser exports require an explicit browser action; CLI exports, verification and review require an explicit CLI command.",
        "Sharing a generated artefact is a deliberate action outside the collection runtime.",
        "Evidence packages retain selected JSON, screenshots and opaque file bytes unchanged, without redaction. Whole-package encryption is optional; ordinary ZIPs and folders remain unencrypted. Review uploads nothing and changes no saved records; workspace import requires a separate preview and confirmation."
      ]
    },
    {
      "id": "runtime_diagnostics",
      "title": "CLI runtime diagnostics",
      "job": "platform",
      "implemented": true,
      "reviewBasis": "Versioned capability contract and deterministic repository verification",
      "optionalOrConfigurationDependent": false,
      "executionPlanes": [
        "local_cli_offline",
        "local_cli_network"
      ],
      "scanModes": [
        "offline"
      ],
      "networkMode": "conditional_bounded_passive",
      "runtimeAvailability": "not_evaluated_by_public_catalogue",
      "outcomes": [
        "complete",
        "partial",
        "blocked",
        "unsupported",
        "unavailable",
        "budget_exhausted"
      ],
      "partialResultContract": "variant_specific",
      "limitations": [
        "Network diagnostics run only with the explicit network option and use fixed diagnostic targets."
      ]
    },
    {
      "id": "retained_source_sync",
      "title": "Bounded public source editions",
      "job": "platform",
      "implemented": true,
      "reviewBasis": "Versioned capability contract and deterministic repository verification",
      "optionalOrConfigurationDependent": true,
      "executionPlanes": [
        "local_cli_network",
        "hosted_bounded_passive",
        "optional_worker"
      ],
      "scanModes": [],
      "networkMode": "conditional_bounded_passive",
      "runtimeAvailability": "not_evaluated_by_public_catalogue",
      "outcomes": [
        "complete",
        "blocked",
        "unavailable",
        "stale"
      ],
      "partialResultContract": "fail_closed",
      "limitations": [
        "Refreshes use fixed publishers and do not receive investigation targets, evidence or workspace data.",
        "An explicitly configured hosted worker retains public candidates, controls and active editions separately. The campaign reader is authenticated and reads one fixed active slot without fetching from publishers.",
        "The CLI writes only the selected local cache or review file and does not install a schedule. Explicit Lookup cache selection does not contact the publisher."
      ]
    },
    {
      "id": "workflow_execution",
      "title": "Approved local CLI workflow execution",
      "job": "investigate",
      "implemented": true,
      "reviewBasis": "Versioned capability contract and deterministic repository verification",
      "optionalOrConfigurationDependent": false,
      "executionPlanes": [
        "local_cli_offline",
        "local_cli_network"
      ],
      "scanModes": [
        "offline",
        "fast",
        "deep"
      ],
      "networkMode": "conditional_bounded_passive",
      "runtimeAvailability": "not_evaluated_by_public_catalogue",
      "outcomes": [
        "complete",
        "partial",
        "blocked"
      ],
      "partialResultContract": "explicit_step",
      "limitations": [
        "Only installed fixed-recipe steps can run, and each network invocation requires explicit approval.",
        "Analyst-selection placeholders pause without interpretation or collection."
      ]
    },
    {
      "id": "scheduled_monitoring",
      "title": "Optional scheduled monitoring worker",
      "job": "assure",
      "implemented": true,
      "reviewBasis": "Versioned capability contract and deterministic repository verification",
      "optionalOrConfigurationDependent": true,
      "executionPlanes": [
        "optional_worker"
      ],
      "scanModes": [
        "fast",
        "compact",
        "monitor"
      ],
      "networkMode": "bounded_passive",
      "runtimeAvailability": "not_evaluated_by_public_catalogue",
      "outcomes": [
        "complete",
        "partial",
        "blocked",
        "unavailable",
        "budget_exhausted"
      ],
      "partialResultContract": "explicit_per_source",
      "limitations": [
        "The worker retains only the documented compact encrypted projection and is not general evidence custody.",
        "Recorded changes stay in that projection until they are reviewed or the domain or list is removed. One shared review applies to everyone signed in to the deployment and does not name its author.",
        "Disabling collection does not delete retained ciphertext; deletion remains deliberate.",
        "An optional operator-configured alert receives only a generated watchlist ID, run status, change count and check time with fixed schema and explanation. Names, domains and evidence are excluded; delivery stops with the monitoring cycle."
      ]
    },
    {
      "id": "distributed_budgets",
      "title": "Optional distributed operation budgets",
      "job": "platform",
      "implemented": true,
      "reviewBasis": "Versioned capability contract and deterministic repository verification",
      "optionalOrConfigurationDependent": true,
      "executionPlanes": [
        "hosted_bounded_passive"
      ],
      "scanModes": [],
      "networkMode": "conditional_bounded_passive",
      "runtimeAvailability": "not_evaluated_by_public_catalogue",
      "outcomes": [
        "complete",
        "budget_exhausted",
        "unavailable"
      ],
      "partialResultContract": "fail_closed",
      "limitations": [
        "Budget records contain operation classes and bounded counters, not targets or evidence contents.",
        "Unavailable distributed controls make configured network-heavy operations fail closed."
      ]
    }
  ],
  "intentionallyExcluded": [
    "The catalogue does not claim to cover the entire internet or measure service uptime.",
    "A catalogue entry does not let you run arbitrary commands, paths, queries or protocols, submit reports, enforce decisions or start monitoring.",
    "A check alone cannot establish who owns or controls a site, whether it is safe or lawful, what someone intended or whether you have all the evidence.",
    "Missing, stale, unavailable, unsupported, partial, blocked or conflicting results do not establish absence."
  ]
} as const;
