// Generated from canonical runtime-neutral metadata. Do not edit by hand.
export const PUBLIC_EXAMPLE = {
  "id": "saved-lookup-later",
  "direction": "input",
  "title": "Saved Lookup · later observation",
  "format": "JSON",
  "command": "whoisleuth diff synthetic-lookup-earlier.json synthetic-lookup-later.json --json",
  "summary": "A later observation of the same example domain with a changed IPv4 address.",
  "synthetic": true,
  "notice": "Synthetic reserved-domain example. It is not a live finding and no request was made.",
  "large": false,
  "content": "{\n  \"rdap\": {\n    \"parsed\": {\n      \"domain\": \"example.test\",\n      \"registrar\": {\n        \"name\": \"Example Registrar\"\n      },\n      \"nameservers\": [\n        \"ns1.example.test\"\n      ],\n      \"statuses\": [\n        \"active\"\n      ]\n    }\n  },\n  \"availability\": {\n    \"domain\": \"example.test\",\n    \"observationHostname\": \"example.test\",\n    \"state\": \"registered\",\n    \"confidence\": \"high\",\n    \"dns\": {\n      \"status\": \"success\",\n      \"complete\": true,\n      \"observedAt\": \"2026-08-23T00:00:00.000Z\",\n      \"diagnostics\": {\n        \"a\": {\n          \"status\": \"success\",\n          \"detail\": \"records\"\n        },\n        \"aaaa\": {\n          \"status\": \"success\",\n          \"detail\": \"records\"\n        }\n      },\n      \"records\": {\n        \"a\": [\n          \"192.0.2.22\"\n        ],\n        \"aaaa\": [\n          \"2001:db8::10\"\n        ],\n        \"mx\": [\n          {\n            \"priority\": 10,\n            \"exchange\": \"mail.example.test\"\n          }\n        ]\n      }\n    }\n  },\n  \"diagnostics\": {\n    \"rdap\": {\n      \"status\": \"success\",\n      \"complete\": true\n    },\n    \"whois\": {\n      \"status\": \"skipped\"\n    }\n  },\n  \"schema\": \"whoisleuth\u002ecli.lookup\",\n  \"version\": 3,\n  \"generatedAt\": \"2026-08-23T00:00:00.000Z\",\n  \"mode\": \"deep\",\n  \"query\": \"example.test\",\n  \"type\": \"domain\",\n  \"inputHostname\": \"example.test\",\n  \"registrableDomain\": \"example.test\",\n  \"isSubdomain\": false\n}\n",
  "downloadName": "synthetic-lookup-later.json",
  "mediaType": "application/json"
} as const;
