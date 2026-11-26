// Generated from canonical runtime-neutral metadata. Do not edit by hand.
export const PUBLIC_CLI_INDEX = {
  "commandCount": 62,
  "groups": [
    "investigate",
    "respond",
    "assure",
    "utilities"
  ],
  "commands": [
    {
      "id": "completion",
      "summary": "Print shell completion",
      "group": "utilities",
      "common": false,
      "networkEffect": "offline"
    },
    {
      "id": "doctor",
      "summary": "Check the local CLI runtime",
      "group": "utilities",
      "common": true,
      "networkEffect": "conditional_network"
    },
    {
      "id": "commands",
      "summary": "List installed command contracts",
      "group": "utilities",
      "common": true,
      "networkEffect": "offline"
    },
    {
      "id": "manual",
      "summary": "Print the generated manual page",
      "group": "utilities",
      "common": false,
      "networkEffect": "offline"
    },
    {
      "id": "sources",
      "summary": "Synchronise a public source edition",
      "group": "utilities",
      "common": false,
      "networkEffect": "always_network"
    },
    {
      "id": "manifest",
      "summary": "Build an evidence manifest offline",
      "group": "assure",
      "common": false,
      "networkEffect": "offline"
    },
    {
      "id": "map-observations",
      "summary": "Apply a declarative observation map offline",
      "group": "respond",
      "common": false,
      "networkEffect": "offline"
    },
    {
      "id": "oam-export",
      "summary": "Project external findings to Open Asset Model",
      "group": "respond",
      "common": false,
      "networkEffect": "offline"
    },
    {
      "id": "lookup",
      "summary": "Collect one domain, IP, or ASN",
      "group": "investigate",
      "common": true,
      "networkEffect": "conditional_network"
    },
    {
      "id": "bulk",
      "summary": "Run bounded multi-target collection",
      "group": "investigate",
      "common": true,
      "networkEffect": "conditional_network"
    },
    {
      "id": "ct-search",
      "summary": "Search certificate observations",
      "group": "investigate",
      "common": false,
      "networkEffect": "always_network"
    },
    {
      "id": "ct-intake",
      "summary": "Normalise certificate observations offline",
      "group": "investigate",
      "common": false,
      "networkEffect": "offline"
    },
    {
      "id": "discover",
      "summary": "Generate lookalike candidates offline",
      "group": "investigate",
      "common": true,
      "networkEffect": "offline"
    },
    {
      "id": "discover-scan",
      "summary": "Collect a supervised candidate review queue",
      "group": "investigate",
      "common": true,
      "networkEffect": "conditional_network"
    },
    {
      "id": "posture",
      "summary": "Review DNS and mail posture",
      "group": "investigate",
      "common": false,
      "networkEffect": "always_network"
    },
    {
      "id": "resolver-compare",
      "summary": "Compare selected DNS resolvers",
      "group": "investigate",
      "common": false,
      "networkEffect": "always_network"
    },
    {
      "id": "peeringdb-context",
      "summary": "Read selected network-directory context",
      "group": "investigate",
      "common": false,
      "networkEffect": "always_network"
    },
    {
      "id": "archive-history",
      "summary": "Read web archive capture history",
      "group": "investigate",
      "common": false,
      "networkEffect": "always_network"
    },
    {
      "id": "http",
      "summary": "Inspect one homepage request",
      "group": "investigate",
      "common": false,
      "networkEffect": "always_network"
    },
    {
      "id": "tls",
      "summary": "Inspect one TLS connection",
      "group": "investigate",
      "common": false,
      "networkEffect": "always_network"
    },
    {
      "id": "dnssec-validate",
      "summary": "Validate an authorised DNSSEC chain",
      "group": "assure",
      "common": false,
      "networkEffect": "always_network"
    },
    {
      "id": "mail-transport",
      "summary": "Review selected authorised SMTP transports",
      "group": "assure",
      "common": false,
      "networkEffect": "always_network"
    },
    {
      "id": "registry-support",
      "summary": "Explain local registry coverage",
      "group": "investigate",
      "common": false,
      "networkEffect": "offline"
    },
    {
      "id": "registry-doctor",
      "summary": "Diagnose saved registry collection",
      "group": "investigate",
      "common": false,
      "networkEffect": "offline"
    },
    {
      "id": "registry-cohort",
      "summary": "Build target-free registry quality timelines",
      "group": "investigate",
      "common": false,
      "networkEffect": "offline"
    },
    {
      "id": "registrar-route",
      "summary": "Show a registrar reporting route",
      "group": "respond",
      "common": false,
      "networkEffect": "offline"
    },
    {
      "id": "registry-scaffold",
      "summary": "Create a sanitised registry fixture scaffold",
      "group": "utilities",
      "common": false,
      "networkEffect": "offline"
    },
    {
      "id": "risk-calibrate",
      "summary": "Replay reviewed Risk labels offline",
      "group": "assure",
      "common": false,
      "networkEffect": "offline"
    },
    {
      "id": "lookalike-calibrate",
      "summary": "Summarise reviewed lookalike yield offline",
      "group": "assure",
      "common": false,
      "networkEffect": "offline"
    },
    {
      "id": "verify-artifact",
      "summary": "Validate saved evidence offline",
      "group": "assure",
      "common": true,
      "networkEffect": "offline"
    },
    {
      "id": "interchange-report",
      "summary": "Report portable artefact fidelity offline",
      "group": "assure",
      "common": false,
      "networkEffect": "offline"
    },
    {
      "id": "inspect-archive",
      "summary": "Inspect an archive locally",
      "group": "assure",
      "common": false,
      "networkEffect": "offline"
    },
    {
      "id": "sign-artifact",
      "summary": "Sign a reviewed artefact locally",
      "group": "assure",
      "common": false,
      "networkEffect": "offline"
    },
    {
      "id": "verify-signature",
      "summary": "Verify a signed evidence package",
      "group": "assure",
      "common": false,
      "networkEffect": "offline"
    },
    {
      "id": "source-report",
      "summary": "Build a target-free source report",
      "group": "investigate",
      "common": false,
      "networkEffect": "offline"
    },
    {
      "id": "compare",
      "summary": "Compare registry publications in one lookup",
      "group": "investigate",
      "common": false,
      "networkEffect": "offline"
    },
    {
      "id": "page-compare",
      "summary": "Compare saved static page evidence",
      "group": "investigate",
      "common": false,
      "networkEffect": "offline"
    },
    {
      "id": "mail-review",
      "summary": "Review saved passive mail evidence",
      "group": "investigate",
      "common": false,
      "networkEffect": "offline"
    },
    {
      "id": "mail-headers",
      "summary": "Review message headers offline",
      "group": "investigate",
      "common": false,
      "networkEffect": "offline"
    },
    {
      "id": "intake",
      "summary": "Review selected files and identity events offline",
      "group": "investigate",
      "common": true,
      "networkEffect": "offline"
    },
    {
      "id": "review-evidence",
      "summary": "Review supplied evidence offline",
      "group": "investigate",
      "common": true,
      "networkEffect": "offline"
    },
    {
      "id": "brief",
      "summary": "Build a decision brief from a saved lookup",
      "group": "investigate",
      "common": false,
      "networkEffect": "offline"
    },
    {
      "id": "case",
      "summary": "Review and update ordinary local case files",
      "group": "respond",
      "common": true,
      "networkEffect": "offline"
    },
    {
      "id": "indicator-set",
      "summary": "Manage reviewed indicator revisions offline",
      "group": "respond",
      "common": false,
      "networkEffect": "offline"
    },
    {
      "id": "case-pack",
      "summary": "Build a reviewed case package",
      "group": "respond",
      "common": true,
      "networkEffect": "offline"
    },
    {
      "id": "domain-control",
      "summary": "Build or review a domain control manifest",
      "group": "assure",
      "common": false,
      "networkEffect": "offline"
    },
    {
      "id": "monitor-once",
      "summary": "Run one bounded domain control review",
      "group": "assure",
      "common": false,
      "networkEffect": "always_network"
    },
    {
      "id": "monitor-tick",
      "summary": "Run a resumable local monitoring cycle",
      "group": "assure",
      "common": false,
      "networkEffect": "conditional_network"
    },
    {
      "id": "assurance",
      "summary": "Review domain change, recovery, or retirement plans",
      "group": "assure",
      "common": false,
      "networkEffect": "offline"
    },
    {
      "id": "change-packet",
      "summary": "Build a reviewed change packet offline",
      "group": "respond",
      "common": false,
      "networkEffect": "offline"
    },
    {
      "id": "sharing-review",
      "summary": "Lint an artefact before deliberate sharing",
      "group": "respond",
      "common": false,
      "networkEffect": "offline"
    },
    {
      "id": "workflow-plan",
      "summary": "Plan a fixed investigation recipe",
      "group": "assure",
      "common": true,
      "networkEffect": "offline"
    },
    {
      "id": "watchlist-review",
      "summary": "Review a local candidate watchlist handoff",
      "group": "assure",
      "common": false,
      "networkEffect": "offline"
    },
    {
      "id": "domain-feed",
      "summary": "Review a selected local plain-domain feed",
      "group": "investigate",
      "common": false,
      "networkEffect": "offline"
    },
    {
      "id": "workflow-run",
      "summary": "Execute approved fixed-recipe steps",
      "group": "assure",
      "common": false,
      "networkEffect": "conditional_network"
    },
    {
      "id": "diff",
      "summary": "Compare two compatible retained artefacts",
      "group": "assure",
      "common": true,
      "networkEffect": "offline"
    },
    {
      "id": "view",
      "summary": "Read a saved Lookup or evidence export offline, or browse a saved Lookup",
      "group": "investigate",
      "common": true,
      "networkEffect": "offline"
    },
    {
      "id": "mcp",
      "summary": "Serve selected evidence read-only over local MCP",
      "group": "utilities",
      "common": false,
      "networkEffect": "offline"
    },
    {
      "id": "reconcile",
      "summary": "Reconcile independently labelled observations",
      "group": "assure",
      "common": false,
      "networkEffect": "offline"
    },
    {
      "id": "timeline",
      "summary": "Build same-domain history from saved lookups",
      "group": "assure",
      "common": false,
      "networkEffect": "offline"
    },
    {
      "id": "prior-registration",
      "summary": "Compare registration date with earlier observations",
      "group": "investigate",
      "common": false,
      "networkEffect": "offline"
    },
    {
      "id": "export",
      "summary": "Convert a lookup to an evidence report",
      "group": "respond",
      "common": true,
      "networkEffect": "offline"
    }
  ],
  "workflows": [
    {
      "id": "domain-triage",
      "label": "New domain triage",
      "objective": "Collect and preserve separately attributed registration, DNS, HTTP, TLS, page, and network-context evidence.",
      "subjectRequirement": "domain",
      "runnableByWorkflowRun": true
    },
    {
      "id": "lookalike-review",
      "label": "Lookalike candidate review",
      "objective": "Generate a bounded candidate queue, collect only the selected scope, and retain a reviewed candidate lookup.",
      "subjectRequirement": "brand_or_domain",
      "runnableByWorkflowRun": true
    },
    {
      "id": "owned-domain-review",
      "label": "Owned domain posture review",
      "objective": "Review current passive posture and compare supplied observations with an analyst-authored control manifest.",
      "subjectRequirement": "domain",
      "runnableByWorkflowRun": true
    },
    {
      "id": "historical-comparison",
      "label": "Historical observation comparison",
      "objective": "Collect a current observation and compare it with analyst-selected saved observations without merging source states.",
      "subjectRequirement": "domain",
      "runnableByWorkflowRun": true
    },
    {
      "id": "campaign-review",
      "label": "Campaign candidate review",
      "objective": "Prepare a bounded candidate set, collect a deliberately selected queue, and review retained evidence without asserting campaign attribution.",
      "subjectRequirement": "brand_or_domain",
      "runnableByWorkflowRun": true
    },
    {
      "id": "certificate-anomaly",
      "label": "Certificate anomaly review",
      "objective": "Review bounded certificate observations alongside current source-qualified domain evidence without treating issuance as proof of control or intent.",
      "subjectRequirement": "domain",
      "runnableByWorkflowRun": true
    },
    {
      "id": "registry-disagreement",
      "label": "Registry disagreement review",
      "objective": "Collect separately attributed registration evidence and review conflicting publications without selecting an arbitrary source as truth.",
      "subjectRequirement": "domain",
      "runnableByWorkflowRun": true
    },
    {
      "id": "evidence-handoff",
      "label": "Reviewed evidence handoff",
      "objective": "Verify, minimise, and package analyst-selected evidence for a deliberate handoff without transmitting or submitting it.",
      "subjectRequirement": "review_label",
      "runnableByWorkflowRun": true
    },
    {
      "id": "planned-domain-change",
      "label": "Planned domain change",
      "objective": "Review an analyst-authored desired state and prepare bounded change material without changing DNS, registry, mail, or hosted configuration.",
      "subjectRequirement": "domain",
      "runnableByWorkflowRun": true
    },
    {
      "id": "post-change-verification",
      "label": "Post-change verification",
      "objective": "Perform one explicit later observation and compare it with analyst-selected retained evidence after an authorised change.",
      "subjectRequirement": "domain",
      "runnableByWorkflowRun": true
    }
  ]
} as const;
