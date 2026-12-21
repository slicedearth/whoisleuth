// Generated from canonical runtime-neutral metadata. Do not edit by hand.
export const PUBLIC_COVERAGE_SUMMARY = {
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
    "cliOperations": 64,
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
  "intentionallyExcluded": [
    "The catalogue does not claim to cover the entire internet or measure service uptime.",
    "A catalogue entry does not let you run arbitrary commands, paths, queries or protocols, submit reports, enforce decisions or start monitoring.",
    "A check alone cannot establish who owns or controls a site, whether it is safe or lawful, what someone intended or whether you have all the evidence.",
    "Missing, stale, unavailable, unsupported, partial, blocked or conflicting results do not establish absence."
  ]
} as const;
