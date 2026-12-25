// Generated from canonical runtime-neutral metadata. Do not edit by hand.
export const PUBLIC_CLI_INDEX = {
  "version": "2.14.0",
  "commandCount": 65,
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
      "networkEffect": "offline",
      "networkDefault": null,
      "options": "--help --output --force --config --profile --palette"
    },
    {
      "id": "doctor",
      "summary": "Check the local CLI runtime",
      "group": "utilities",
      "common": true,
      "networkEffect": "conditional_network",
      "networkDefault": "Offline unless --network",
      "options": "--help --output --force --config --profile --palette --network --json --summary-json --quiet --no-color"
    },
    {
      "id": "commands",
      "summary": "List installed command contracts",
      "group": "utilities",
      "common": true,
      "networkEffect": "offline",
      "networkDefault": null,
      "options": "--help --output --force --config --profile --palette --common --find --explain --group --mode --json --quiet --no-color"
    },
    {
      "id": "manual",
      "summary": "Print the generated manual page",
      "group": "utilities",
      "common": false,
      "networkEffect": "offline",
      "networkDefault": null,
      "options": "--help --output --force --config --profile --palette --recover-output"
    },
    {
      "id": "sources",
      "summary": "Synchronise a public source edition",
      "group": "utilities",
      "common": false,
      "networkEffect": "always_network",
      "networkDefault": null,
      "options": "--help --quiet"
    },
    {
      "id": "manifest",
      "summary": "Build an evidence manifest offline",
      "group": "assure",
      "common": false,
      "networkEffect": "offline",
      "networkDefault": null,
      "options": "--help --output --force --config --profile --palette --workflow --configuration-digest --package --bagit --passphrase-file --folder --json --quiet --no-color"
    },
    {
      "id": "map-observations",
      "summary": "Apply a declarative observation map offline",
      "group": "respond",
      "common": false,
      "networkEffect": "offline",
      "networkDefault": null,
      "options": "--help --output --force --config --profile --palette --input-format --json --quiet --no-color"
    },
    {
      "id": "oam-export",
      "summary": "Project external findings to Open Asset Model",
      "group": "respond",
      "common": false,
      "networkEffect": "offline",
      "networkDefault": null,
      "options": "--help --output --force --config --profile --palette --json --quiet --no-color"
    },
    {
      "id": "lookup",
      "summary": "Collect one domain, IP, or ASN",
      "group": "investigate",
      "common": true,
      "networkEffect": "conditional_network",
      "networkDefault": "Network unless --plan",
      "options": "--help --output --force --config --profile --palette --json --junit --markdown --html --no-attribution --fast --deep --exact-url --observer --vantage --plan --summary --verbose --browse --plain --linear --save-lookup --recover-output --strict-exit --fail-on --brand-profile --brand-id --source-edition --source-digest --source-cache --events --quiet --no-color"
    },
    {
      "id": "bulk",
      "summary": "Run bounded multi-target collection",
      "group": "investigate",
      "common": true,
      "networkEffect": "conditional_network",
      "networkDefault": "Network unless --plan",
      "options": "--help --output --force --config --profile --palette --json --jsonl --stream --junit --csv --csv-with-metadata --domains --queries --registered-only --inconclusive-only --errors-only --fast --deep --concurrency --checkpoint --resume --recover-output --events --plan --fail-on --brand-profile --brand-id --quiet --no-color"
    },
    {
      "id": "ct-search",
      "summary": "Search certificate observations",
      "group": "investigate",
      "common": false,
      "networkEffect": "always_network",
      "networkDefault": null,
      "options": "--help --output --force --config --profile --palette --previous --new-only --json --quiet --no-color"
    },
    {
      "id": "ct-intake",
      "summary": "Normalise certificate observations offline",
      "group": "investigate",
      "common": false,
      "networkEffect": "offline",
      "networkDefault": null,
      "options": "--help --output --force --config --profile --palette --json --quiet --no-color"
    },
    {
      "id": "discover",
      "summary": "Generate lookalike candidates offline",
      "group": "investigate",
      "common": true,
      "networkEffect": "offline",
      "networkDefault": null,
      "options": "--help --output --force --config --profile --palette --tlds --preset --families --keyboard --dictionary --snapshot --popularity-list --json --jsonl --domains --quiet --no-color"
    },
    {
      "id": "discover-scan",
      "summary": "Collect a supervised candidate review queue",
      "group": "investigate",
      "common": true,
      "networkEffect": "conditional_network",
      "networkDefault": "Network unless --plan",
      "options": "--help --output --force --config --profile --palette --tlds --preset --families --keyboard --dictionary --fast --deep --scan-limit --chunk-size --concurrency --resolver --allowlist --checkpoint --resume --observation-snapshot --recover-output --registered-only --inconclusive-only --acquisition-only --suppressed-only --events --plan --fail-on --brand-profile --brand-id --json --jsonl --csv --csv-with-metadata --domains --quiet --no-color"
    },
    {
      "id": "posture",
      "summary": "Review DNS and mail posture",
      "group": "investigate",
      "common": false,
      "networkEffect": "always_network",
      "networkDefault": null,
      "options": "--help --output --force --config --profile --palette --selectors --retired-selectors --mail-profile --include-inherited-dns --json --sarif --owned-domain --quiet --no-color"
    },
    {
      "id": "resolver-compare",
      "summary": "Compare selected DNS resolvers",
      "group": "investigate",
      "common": false,
      "networkEffect": "always_network",
      "networkDefault": null,
      "options": "--help --output --force --config --profile --palette --resolvers --json --quiet --no-color"
    },
    {
      "id": "peeringdb-context",
      "summary": "Read selected network-directory context",
      "group": "investigate",
      "common": false,
      "networkEffect": "always_network",
      "networkDefault": null,
      "options": "--help --permitted-use --quiet --no-color"
    },
    {
      "id": "archive-history",
      "summary": "Read web archive capture history",
      "group": "investigate",
      "common": false,
      "networkEffect": "always_network",
      "networkDefault": null,
      "options": "--help --output --force --config --profile --palette --json --quiet --no-color"
    },
    {
      "id": "http",
      "summary": "Inspect one homepage request",
      "group": "investigate",
      "common": false,
      "networkEffect": "always_network",
      "networkDefault": null,
      "options": "--help --output --force --config --profile --palette --json --quiet --no-color"
    },
    {
      "id": "tls",
      "summary": "Inspect one TLS connection",
      "group": "investigate",
      "common": false,
      "networkEffect": "always_network",
      "networkDefault": null,
      "options": "--help --output --force --config --profile --palette --json --quiet --no-color"
    },
    {
      "id": "dnssec-validate",
      "summary": "Validate an authorised DNSSEC chain",
      "group": "assure",
      "common": false,
      "networkEffect": "always_network",
      "networkDefault": null,
      "options": "--help --output --force --config --profile --palette --resolver --trust-anchor --owned-or-authorized --json --quiet --no-color"
    },
    {
      "id": "mail-transport",
      "summary": "Review selected authorised SMTP transports",
      "group": "assure",
      "common": false,
      "networkEffect": "always_network",
      "networkDefault": null,
      "options": "--help --output --force --config --profile --palette --resolver --trust-anchor --owned-or-authorized --active-probe --json --quiet --no-color"
    },
    {
      "id": "registry-support",
      "summary": "Explain local registry coverage",
      "group": "investigate",
      "common": false,
      "networkEffect": "offline",
      "networkDefault": null,
      "options": "--help --output --force --config --profile --palette --json --quiet --no-color"
    },
    {
      "id": "registry-doctor",
      "summary": "Diagnose saved registry collection",
      "group": "investigate",
      "common": false,
      "networkEffect": "offline",
      "networkDefault": null,
      "options": "--help --output --force --config --profile --palette --json --quiet --no-color"
    },
    {
      "id": "registry-cohort",
      "summary": "Build target-free registry quality timelines",
      "group": "investigate",
      "common": false,
      "networkEffect": "offline",
      "networkDefault": null,
      "options": "--help --output --force --config --profile --palette --json --quiet --no-color"
    },
    {
      "id": "registrar-route",
      "summary": "Show a registrar reporting route",
      "group": "respond",
      "common": false,
      "networkEffect": "offline",
      "networkDefault": null,
      "options": "--help --output --force --config --profile --palette --json --quiet --no-color"
    },
    {
      "id": "registry-scaffold",
      "summary": "Create a sanitised registry fixture scaffold",
      "group": "utilities",
      "common": false,
      "networkEffect": "offline",
      "networkDefault": null,
      "options": "--help --output --force --palette --profile --suffix --scenario"
    },
    {
      "id": "risk-calibrate",
      "summary": "Replay reviewed Risk labels offline",
      "group": "assure",
      "common": false,
      "networkEffect": "offline",
      "networkDefault": null,
      "options": "--help --output --force --config --profile --palette --json --summary-json --quiet --no-color"
    },
    {
      "id": "lookalike-calibrate",
      "summary": "Summarise reviewed lookalike yield offline",
      "group": "assure",
      "common": false,
      "networkEffect": "offline",
      "networkDefault": null,
      "options": "--help --output --force --config --profile --palette --json --quiet --no-color"
    },
    {
      "id": "verify-artifact",
      "summary": "Validate saved evidence offline",
      "group": "assure",
      "common": true,
      "networkEffect": "offline",
      "networkDefault": null,
      "options": "--help --output --force --config --profile --palette --passphrase-file --manifest --manifest-entry --package --bagit --folder --claim-pin --claim-file --pick-claim --json --strict-exit --quiet --no-color"
    },
    {
      "id": "interchange-report",
      "summary": "Report portable artefact fidelity offline",
      "group": "assure",
      "common": false,
      "networkEffect": "offline",
      "networkDefault": null,
      "options": "--help --output --force --config --profile --palette --passphrase-file --json --quiet --no-color"
    },
    {
      "id": "inspect-archive",
      "summary": "Inspect an archive locally",
      "group": "assure",
      "common": false,
      "networkEffect": "offline",
      "networkDefault": null,
      "options": "--help --output --force --config --profile --palette --passphrase-file --search --require-match --reveal --expect-content-digest --json --quiet --no-color"
    },
    {
      "id": "sign-artifact",
      "summary": "Sign a reviewed artefact locally",
      "group": "assure",
      "common": false,
      "networkEffect": "offline",
      "networkDefault": null,
      "options": "--help --output --force --config --profile --palette --private-key-file"
    },
    {
      "id": "verify-signature",
      "summary": "Verify a signed evidence package",
      "group": "assure",
      "common": false,
      "networkEffect": "offline",
      "networkDefault": null,
      "options": "--help --output --force --config --profile --palette --public-key-file --trust-store-file --json --quiet --no-color"
    },
    {
      "id": "source-report",
      "summary": "Build a target-free source report",
      "group": "investigate",
      "common": false,
      "networkEffect": "offline",
      "networkDefault": null,
      "options": "--help --output --force --config --profile --palette --json --quiet --no-color"
    },
    {
      "id": "compare",
      "summary": "Compare registry publications in one lookup",
      "group": "investigate",
      "common": false,
      "networkEffect": "offline",
      "networkDefault": null,
      "options": "--help --output --force --config --profile --palette --json --quiet --no-color"
    },
    {
      "id": "page-compare",
      "summary": "Compare saved static page evidence",
      "group": "investigate",
      "common": false,
      "networkEffect": "offline",
      "networkDefault": null,
      "options": "--help --output --force --config --profile --palette --json --quiet --no-color"
    },
    {
      "id": "mail-review",
      "summary": "Review saved passive mail evidence",
      "group": "investigate",
      "common": false,
      "networkEffect": "offline",
      "networkDefault": null,
      "options": "--help --output --force --config --profile --palette --json --quiet --no-color"
    },
    {
      "id": "mail-headers",
      "summary": "Review message headers offline",
      "group": "investigate",
      "common": false,
      "networkEffect": "offline",
      "networkDefault": null,
      "options": "--help --output --force --config --profile --palette --trusted-auth-header --json --quiet --no-color"
    },
    {
      "id": "verify-dkim",
      "summary": "Verify a DKIM signature against a supplied key",
      "group": "investigate",
      "common": false,
      "networkEffect": "offline",
      "networkDefault": null,
      "options": "--help --output --force --config --profile --palette --signature-index --json --strict-exit --quiet --no-color"
    },
    {
      "id": "intake",
      "summary": "Review selected files and identity events offline",
      "group": "investigate",
      "common": true,
      "networkEffect": "offline",
      "networkDefault": null,
      "options": "--help --output --force --config --profile --palette --json --reported-action --trusted-auth-header --intake-context --locate-selected --page-origin --strict-exit --quiet --no-color"
    },
    {
      "id": "review-evidence",
      "summary": "Review supplied evidence offline",
      "group": "investigate",
      "common": true,
      "networkEffect": "offline",
      "networkDefault": null,
      "options": "--help --output --force --config --profile --palette --assist-proof --mmdb --against-lookup --check-intended --require-intended --anchor-at --anchor-signature --anchor-ca --anchor-ca-sha256 --json --strict-exit --quiet --no-color"
    },
    {
      "id": "brief",
      "summary": "Build a decision brief from a saved lookup",
      "group": "investigate",
      "common": false,
      "networkEffect": "offline",
      "networkDefault": null,
      "options": "--help --output --force --config --profile --palette --json --quiet --no-color"
    },
    {
      "id": "case",
      "summary": "Review and update ordinary local case files",
      "group": "respond",
      "common": true,
      "networkEffect": "offline",
      "networkDefault": null,
      "options": "--help --output --force --config --profile --palette --case-id --domain --title --new-incident --text --note-file --input --expect-file-digest --receipt-digest --manifest-entry --passphrase-file --comparison-receipt-digest --comparison-manifest-entry --comparison-passphrase-file --show-values --browse --json --no-color"
    },
    {
      "id": "indicator-set",
      "summary": "Manage reviewed indicator revisions offline",
      "group": "respond",
      "common": false,
      "networkEffect": "offline",
      "networkDefault": null,
      "options": "--help --output --force --config --profile --palette --inventory --previous --json --quiet --no-color"
    },
    {
      "id": "case-pack",
      "summary": "Build a reviewed case package",
      "group": "respond",
      "common": true,
      "networkEffect": "offline",
      "networkDefault": null,
      "options": "--help --output --force --config --profile --palette --audience --reviewed --json --quiet --no-color"
    },
    {
      "id": "domain-control",
      "summary": "Build or review a domain control manifest",
      "group": "assure",
      "common": false,
      "networkEffect": "offline",
      "networkDefault": null,
      "options": "--help --output --force --config --profile --palette --json --quiet --no-color"
    },
    {
      "id": "monitor-once",
      "summary": "Run one bounded domain control review",
      "group": "assure",
      "common": false,
      "networkEffect": "always_network",
      "networkDefault": null,
      "options": "--help --output --force --config --profile --palette --previous --limit --concurrency --fail-on --json --junit --quiet --no-color"
    },
    {
      "id": "monitor-tick",
      "summary": "Run a resumable local monitoring cycle",
      "group": "assure",
      "common": false,
      "networkEffect": "conditional_network",
      "networkDefault": "Offline unless --approve-network",
      "options": "--help --output --force --config --profile --palette --state --preview-state --approve-network --json --events --quiet --no-color"
    },
    {
      "id": "monitor-review",
      "summary": "Review what changed in local monitoring",
      "group": "assure",
      "common": false,
      "networkEffect": "offline",
      "networkDefault": null,
      "options": "--help --output --force --config --profile --palette --select --acknowledge --json --quiet --no-color"
    },
    {
      "id": "assurance",
      "summary": "Review domain change, recovery, or retirement plans",
      "group": "assure",
      "common": false,
      "networkEffect": "offline",
      "networkDefault": null,
      "options": "--help --output --force --config --profile --palette --json --quiet --no-color"
    },
    {
      "id": "change-packet",
      "summary": "Build a reviewed change packet offline",
      "group": "respond",
      "common": false,
      "networkEffect": "offline",
      "networkDefault": null,
      "options": "--help --output --force --config --profile --palette --json --quiet --no-color"
    },
    {
      "id": "sharing-review",
      "summary": "Lint an artefact before deliberate sharing",
      "group": "respond",
      "common": false,
      "networkEffect": "offline",
      "networkDefault": null,
      "options": "--help --output --force --config --profile --palette --marking --recipient-scope --purpose --human-reviewed --personal-data-reviewed --redactions-confirmed --json --quiet --no-color"
    },
    {
      "id": "workflow-plan",
      "summary": "Plan a fixed investigation recipe",
      "group": "assure",
      "common": true,
      "networkEffect": "offline",
      "networkDefault": null,
      "options": "--help --output --force --config --profile --palette --list --explain --json --quiet --no-color"
    },
    {
      "id": "watchlist-review",
      "summary": "Review a local candidate watchlist handoff",
      "group": "assure",
      "common": false,
      "networkEffect": "offline",
      "networkDefault": null,
      "options": "--help --output --force --config --profile --palette --json --quiet --no-color"
    },
    {
      "id": "domain-feed",
      "summary": "Review a selected local plain-domain feed",
      "group": "investigate",
      "common": false,
      "networkEffect": "offline",
      "networkDefault": null,
      "options": "--help --output --force --config --profile --palette --select --json --quiet --no-color"
    },
    {
      "id": "workflow-run",
      "summary": "Execute approved fixed-recipe steps",
      "group": "assure",
      "common": false,
      "networkEffect": "conditional_network",
      "networkDefault": "Offline unless --approve-network",
      "options": "--help --output --force --config --profile --palette --select --use-artifact --confirm-review --approve-network --resume --interactive --preview --json --quiet --no-color"
    },
    {
      "id": "diff",
      "summary": "Compare two compatible retained artefacts",
      "group": "assure",
      "common": true,
      "networkEffect": "offline",
      "networkDefault": null,
      "options": "--help --output --force --config --profile --palette --left-session --right-session --browse --plain --linear --json --quiet --no-color"
    },
    {
      "id": "view",
      "summary": "Read or browse a saved Lookup or evidence export offline",
      "group": "investigate",
      "common": true,
      "networkEffect": "offline",
      "networkDefault": null,
      "options": "--help --output --force --config --profile --palette --source-cache --source-edition --browse --plain --linear --source-digest --previous --json --quiet --no-color"
    },
    {
      "id": "certificate-editions",
      "summary": "Compare two SSLBL editions across saved Deep Lookups",
      "group": "investigate",
      "common": false,
      "networkEffect": "offline",
      "networkDefault": null,
      "options": "--help --output --force --config --profile --palette --source-cache --source-edition --source-digest --previous --include-identifiers --json --quiet --no-color"
    },
    {
      "id": "mcp",
      "summary": "Serve selected evidence read-only over local MCP",
      "group": "utilities",
      "common": false,
      "networkEffect": "offline",
      "networkDefault": null,
      "options": "--help --preview-summary --preview --stdio --allow-model-disclosure"
    },
    {
      "id": "reconcile",
      "summary": "Reconcile independently labelled observations",
      "group": "assure",
      "common": false,
      "networkEffect": "offline",
      "networkDefault": null,
      "options": "--help --output --force --config --profile --palette --json --quiet --no-color"
    },
    {
      "id": "timeline",
      "summary": "Build same-domain history from saved lookups",
      "group": "assure",
      "common": false,
      "networkEffect": "offline",
      "networkDefault": null,
      "options": "--help --output --force --config --profile --palette --json --quiet --no-color"
    },
    {
      "id": "prior-registration",
      "summary": "Compare registration date with earlier observations",
      "group": "investigate",
      "common": false,
      "networkEffect": "offline",
      "networkDefault": null,
      "options": "--help --output --force --config --profile --palette --ct-results --archive-history --json --quiet --no-color"
    },
    {
      "id": "export",
      "summary": "Convert a lookup to an evidence report",
      "group": "respond",
      "common": true,
      "networkEffect": "offline",
      "networkDefault": null,
      "options": "--help --output --force --config --profile --palette --markdown --html --compact --no-attribution"
    }
  ],
  "examples": [
    {
      "command": "lookup",
      "input": "Domain name",
      "output": "Collection plan"
    },
    {
      "command": "review-evidence",
      "input": "Review input",
      "output": "Evidence review"
    },
    {
      "command": "view",
      "input": "Saved Lookup",
      "output": "Terminal view"
    },
    {
      "command": "diff",
      "input": "Saved Lookup",
      "output": "Terminal view"
    },
    {
      "command": "diff",
      "input": "Saved Lookup",
      "output": "Comparison report"
    },
    {
      "command": "workflow-plan",
      "input": "No file",
      "output": "Recipe list"
    },
    {
      "command": "case",
      "input": "Domain name",
      "output": "Case file"
    },
    {
      "command": "workflow-plan",
      "input": "Recipe ID",
      "output": "Recipe plan"
    },
    {
      "command": "case-pack",
      "input": "Case file",
      "output": "Handoff packet"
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
