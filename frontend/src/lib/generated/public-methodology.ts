// Generated from canonical runtime-neutral metadata. Do not edit by hand.
export const PUBLIC_METHODOLOGY = {
  "topics": [
    {
      "id": "authority",
      "title": "How to tell whether a domain is registered",
      "summary": "Authoritative registration publications take precedence. If they are inconclusive, positive authoritative DNS delegation can support registered status at medium confidence. That means the parent zone lists nameservers for the domain. Missing DNS never proves availability. A website, mail service or analyst report alone cannot decide registration.",
      "states": [
        "complete",
        "partial",
        "unavailable",
        "unsupported",
        "conflicting",
        "stale"
      ]
    },
    {
      "id": "families",
      "title": "Keep each source separate",
      "summary": "A registry record, DNS answer, network route, certificate, connection, HTTP response and captured page each describe something different. Read each with its own source and limits. Imported files, local records and analyst notes also keep their own origins.",
      "states": [
        "observed",
        "derived",
        "imported",
        "analyst-authored"
      ]
    },
    {
      "id": "evidence-state",
      "title": "When a check cannot answer the question",
      "summary": "A timeout does not mean a record is missing. Check whether the source answered, which fields it returned and when. Skipped, blocked, unsupported, rate-limited, incomplete, unreadable and stale results leave questions open.",
      "states": [
        "complete",
        "partial",
        "unavailable",
        "unsupported",
        "conflicting",
        "stale"
      ]
    },
    {
      "id": "triage",
      "title": "Use scores to decide what to review first",
      "summary": "Risk and Opportunity help prioritise work. Read the factors, scoring version and limitations before comparing scores. Neither score proves ownership, legitimacy, safety or harmful intent.",
      "states": [
        "explainable",
        "versioned",
        "bounded",
        "secondary"
      ]
    },
    {
      "id": "review-items",
      "title": "Review Items and explicit decisions",
      "summary": "The inbox keeps earlier decisions and can reopen an item when relevant evidence changes. A blank field is not a decision. Record your choice explicitly.",
      "states": [
        "due",
        "acknowledged",
        "snoozed",
        "dismissed",
        "reopened"
      ]
    },
    {
      "id": "modes",
      "title": "Choose the right kind of check",
      "summary": "Fast, Deep, Compact, Bulk and monitoring differ in what they request, save and score. Check the collection plan, including what happens if a request fails or you cancel. Offline review works with evidence you supply.",
      "states": [
        "fast",
        "deep",
        "compact",
        "bulk",
        "offline",
        "monitor"
      ]
    },
    {
      "id": "jobs",
      "title": "Three analyst jobs",
      "summary": "Investigate to collect and review evidence. Respond to record a decision and prepare a request. Assure to check what changed, verify saved files and review controls.",
      "states": [
        "investigate",
        "respond",
        "assure"
      ]
    },
    {
      "id": "non-inference",
      "title": "What the evidence cannot prove",
      "summary": "Two similar sites can share a server without sharing an operator. A certificate, score, registry entry, resemblance or missing record alone cannot tell you who controls a site, whether it is safe or lawful, or what anyone intended.",
      "states": [
        "no safety verdict",
        "no ownership claim",
        "no attribution claim",
        "no intent claim"
      ]
    }
  ],
  "examples": [
    {
      "id": "conflicting-page-accounts",
      "title": "Two reviews of a page disagree",
      "claim": "A password form appeared in the supplied capture.",
      "conclusion": "The capture supports that limited statement. It does not establish what every visitor saw, who controlled the page or whether credentials were submitted.",
      "sources": [
        {
          "id": "capture",
          "role": "Supporting observation",
          "label": "Selected page observation",
          "value": "A form asking for a password appears in the supplied fictional capture.",
          "source": "Analyst supplied fictional capture",
          "observedAt": "2026-08-22T00:00:00.000Z",
          "completeness": "partial",
          "sourceState": "partial",
          "observationHostname": "example.test",
          "limitations": [
            "One supplied page only. No credentials were submitted."
          ]
        },
        {
          "id": "other-review",
          "role": "Different finding",
          "label": "Separate page review",
          "value": "A separate supplied review reports that no password form was seen.",
          "source": "Fictional separate reviewer account",
          "observedAt": "2026-08-22T00:00:00.000Z",
          "completeness": "partial",
          "sourceState": "partial",
          "observationHostname": "example.test",
          "limitations": [
            "The reviewed path and viewport were not recorded. This cannot resolve the supplied capture."
          ]
        }
      ],
      "unknowns": [
        "The other review did not record the page path or the size of the visible page area. The results are not directly comparable.",
        "We do not know what the page shows now, who runs it or whether anyone entered a password."
      ],
      "rule": {
        "href": "#method-families",
        "label": "Keep each source separate"
      },
      "example": {
        "href": "/examples#example-case-assess-input",
        "label": "Inspect the fictional assessment input"
      }
    },
    {
      "id": "unavailable-page-recheck",
      "title": "A later recheck did not complete",
      "claim": "The password form has been removed.",
      "conclusion": "Not established. The recheck returned no later page content. The earlier capture is not evidence for or against the current state.",
      "sources": [
        {
          "id": "earlier-capture",
          "role": "Earlier capture only",
          "label": "Selected page observation",
          "value": "A form asking for a password appears in the supplied fictional capture.",
          "source": "Analyst supplied fictional capture",
          "observedAt": "2026-08-22T00:00:00.000Z",
          "completeness": "partial",
          "sourceState": "partial",
          "observationHostname": "example.test",
          "limitations": [
            "One supplied page only. No credentials were submitted."
          ]
        },
        {
          "id": "recheck",
          "role": "Unavailable later observation",
          "label": "Incomplete page recheck",
          "value": "The later capture did not complete.",
          "source": "Fictional later capture",
          "observedAt": "2026-08-23T00:00:00.000Z",
          "completeness": "partial",
          "sourceState": "unavailable",
          "observationHostname": null,
          "limitations": [
            "No later page content is available."
          ]
        }
      ],
      "unknowns": [
        "We cannot tell whether the form is still there. A fresh check of the same page under similar conditions could help."
      ],
      "rule": {
        "href": "#method-evidence-state",
        "label": "When a check cannot answer the question"
      },
      "example": {
        "href": "/examples#example-case-recheck-input",
        "label": "Inspect the fictional recheck input"
      }
    }
  ]
} as const;
