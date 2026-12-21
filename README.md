<h1 align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="frontend/static/logo.svg" />
    <img src="frontend/static/logo-light.svg" width="320" alt="WHOISleuth" />
  </picture>
</h1>

<p align="center">
  <img src="https://img.shields.io/badge/licence-AGPL--3.0--only-blue.svg" alt="Licence: AGPL-3.0-only" />
  <img src="https://img.shields.io/badge/node-%3E%3D24-brightgreen" alt="Node >= 24" />
  <img src="https://img.shields.io/badge/frontend-SvelteKit%20%2B%20Vite-ff3e00" alt="SvelteKit and Vite" />
  <a href="https://www.npmjs.com/package/@slicedearth/whoisleuth-cli"><img src="https://img.shields.io/npm/v/@slicedearth/whoisleuth-cli?label=cli&logo=npm" alt="Published CLI version" /></a>
  <a href="https://github.com/slicedearth/whoisleuth/actions/workflows/ci.yml"><img src="https://github.com/slicedearth/whoisleuth/actions/workflows/ci.yml/badge.svg" alt="CI status" /></a>
  <a href="https://app.netlify.com/projects/whoisleuth/deploys"><img src="https://api.netlify.com/api/v1/badges/600adb21-cece-4a13-8df8-d177ace3d945/deploy-status" alt="Netlify status" /></a>
</p>

WHOISleuth is a local-first domain investigation and brand protection tool. It
keeps registration, DNS, certificate, website, network and analyst evidence
separately attributed, including unavailable and partial sources.

Use it to investigate a domain, IP address or ASN; discover possible brand
lookalikes; compare domain sets; retain reviewed cases; prepare response
material; and compare later observations. Scores are explainable prioritisation
aids rather than automated verdicts.

<p align="center">
  <a href="https://www.whoisleuth.com"><strong>View WHOISleuth</strong></a>
  &nbsp;·&nbsp;
  <a href="https://www.whoisleuth.com/demo"><strong>Explore the demo</strong></a>
  &nbsp;·&nbsp;
  <a href="https://www.whoisleuth.com/resources"><strong>Browse investigation resources</strong></a>
  &nbsp;·&nbsp;
  <a href="docs/cli.md"><strong>CLI guide</strong></a>
</p>

<p align="center">
  <a href="https://www.whoisleuth.com"><img src="docs/assets/whoisleuth-homepage.jpg" width="960" alt="WHOISleuth homepage with a fictional domain investigation preview" /></a>
</p>

The demo uses fixed fictional evidence on reserved domains. It makes no live
investigation request, requires no sign-in and writes no console workspace data.

## Quick start

[Check a fictional Case step by step](docs/illustrated-walkthrough.md).
Use the same example file in the console or the terminal to see whether the
original evidence supports a saved claim.

Try the CLI without setting up a server. With Node.js 24 or later and npm:

```sh
npm install --global --ignore-scripts @slicedearth/whoisleuth-cli
whoisleuth doctor
whoisleuth lookup example.test --plan
```

Installation downloads the package. The next two commands run offline:
`doctor` checks the local runtime and the plan lists the sources a Lookup
would contact. No domain is queried. Prefer not to install globally?

```bash
npm exec --yes --ignore-scripts --package=@slicedearth/whoisleuth-cli -- whoisleuth --help
npm exec --yes --ignore-scripts --package=@slicedearth/whoisleuth-cli -- whoisleuth example.test --plan --json
```

`--plan` describes a Lookup without collecting. Use
[Development setup](docs/getting-started.md) for local development and browser
tests, or the [CLI guide](docs/cli.md) for installed commands. Add
`--recover-output` to a Lookup with `--output` to retry a failed save or
choose a new file in the terminal without repeating collection.

Saved Lookups and portable evidence exports can be browsed in the terminal,
read and compared offline. A private Deep Lookup can be rechecked
against a selected SSLBL edition without repeating collection. The CLI also offers
target-free source-health summaries from saved Lookup and Bulk records,
selected-file assistant access with a local scope summary and exact response
preview, reconnaissance imports, certificate and logo checks, and deliberate resolver or
network-directory reviews; see [first commands](docs/cli.md#first-commands).
Optional public source editions can be refreshed separately, through
the hosted worker or the CLI, without sending Lookup targets to publishers.

## How work is organised

Start or resume work from **Dashboard**, then choose an analyst job:

| Job | Tools and purpose |
| --- | --- |
| **Investigate** | Lookup, Discover and Bulk: inspect targets, review supplied material, find candidates and compare domain sets. |
| **Respond** | Review inbox and Cases: retain evidence, record decisions, prepare reviewed handoffs and follow up. |
| **Assure** | Monitoring and Brands: review later observations, watchlists, official scope and owned-domain controls. |

The [Resources hub](https://www.whoisleuth.com/resources) offers worked guides;
the [application guide](docs/application-guide.md) covers tools and saved work.
Collection and sharing are deliberate actions. WHOISleuth prepares response
material; it does not submit reports. A response packet can be shared with
selected originals in one local evidence package and read after verification
without importing a Case. Keep that package to compare the recorded delivery
with a later response packet without extracting a separate file.

In a browser workspace, open **Cases → Evidence-first Cases** to start with a supplied PNG and a title even
if no domain is known. Review an EML offline and choose which attributed
hostname claims to retain. The separate Case metadata report works with zero
leads and excludes original files. Keep the PNG separately for recovery.

Monitoring plans show the workload a watchlist would create. The CLI can run an
approved local monitoring cycle with per-domain purposes and cadences, bounded
requests and resumable private state; see the [CLI guide](docs/cli.md).

The separate [local application](packages/local-application/README.md) can be
assembled locally as an installable archive; it is not a published npm package.
It runs the console on loopback, keeping records, drafts and original files in
a selected plaintext folder instead of IndexedDB. Encrypted portable backups
remain separate.

## Privacy and safety

Ordinary retained work stays in IndexedDB in the current browser profile.
Explicit network operations send only their declared bounded target or evidence
classes to the relevant hosted boundary, public source or selected provider.
Optional hosted monitoring is separately configured and stores only its compact
application-encrypted projection. Local exports and CLI files remain under the
operator's control.

The generated [privacy/data-flow catalogue](docs/privacy-data-flow-catalogue.md)
and [JSON](docs/privacy-data-flow-catalogue.json) list exact capability data
flows. See the [privacy notice](PRIVACY.md) for retention, export and deletion.

## Run the website from source

Requirements: Node.js 24 or later and npm. Repository verification uses the
exact runtime in `.nvmrc`; packaged CLI smoke checks also run on Node.js 26.

```bash
npm ci --include=optional --ignore-scripts --audit=false
npm run dev
```

`npm run dev` starts the **frontend only**: public pages and the fictional demo
work without an API server. For sign-in and collection, follow the
[full-stack Console setup](docs/getting-started.md#authenticated-console),
which runs the API and frontend in separate terminals.

For a production-style local host, create the ignored `.env.local` described in
that guide, then build and start Express:

```bash
npm run build
node --env-file=.env.local server.mts
```

Keep credentials out of Git. Deployed hosts can use `npm start` with injected
`SITE_PASSWORD` and `SESSION_SECRET`; it does not load `.env.local`.

For changes to the project, see [Contributing](CONTRIBUTING.md) and the
[Code of Conduct](CODE_OF_CONDUCT.md).

## Architecture

The application is a TypeScript modular monolith with shared domain rules,
browser-local storage and separate browser, CLI and deployment adapters. The
backend has no general investigation database. See [architecture](docs/architecture.md),
[current product boundaries](docs/product-boundary.md) and the
[threat model](docs/threat-model.md).

Supported public formats and current case and workspace writers are listed
in the generated [case portability reference](docs/case-contracts.md). Other
current writers and direct migrations are described in the
[portable compatibility reference](docs/portable-domain-contracts.md).

## Documentation

| Document | Use it for |
| --- | --- |
| [Application guide](docs/application-guide.md) | Browser tools, evidence states, saved work and exports. |
| [Illustrated walkthrough](docs/illustrated-walkthrough.md) | Check a saved observation against its original file and write up the result. |
| [Development setup](docs/getting-started.md) | Local setup, development and verification. |
| [CLI guide](docs/cli.md) and [reference](docs/cli-reference.md) | Installed commands, output and safety. |
| [Candidate review](docs/brand-candidate-review.md) | Brand candidates, selected feeds and watchlist priorities. |
| [Offline intake](docs/offline-intake-context.md) | Selected text, messages, files and source-linked findings. |
| [Infrastructure inventory](docs/infrastructure-observations.md) | Retained hostnames, topology and historical comparison. |
| [Operations](docs/operations.md) | Authentication, limits, optional providers, monitoring and deployment. |
| [Architecture](docs/architecture.md) | Components, request pipeline, persistence and verification. |
| [Browser-local data](docs/browser-local-data.md) | IndexedDB, migration, backup, encryption and deletion. |
| [Registry data](docs/registry-data-contract.md) and [compatibility](docs/registry-compatibility.md) | Normalised registration contracts and fixture-backed support. |
| [Generated capability contract](docs/capability-manifest.md) | Exhaustive execution, disclosure, budget and failure metadata. |
| [Privacy notice](PRIVACY.md) | Processing, recipients, storage, retention, exports and rights. |
| [Release discipline](docs/releasing.md) | Versioning, candidate verification, delivery and rollback. |

## Verification

Start with the checks relevant to your change:

```bash
npm run verification:focused -- --list
npm run verification:focused
```

The complete gate matrix, including browser, architecture, privacy,
compatibility, package and security checks, is in
[Development setup](docs/getting-started.md#verification).

## Licence and responsible use

WHOISleuth is licensed under the [GNU Affero General Public License version 3
only](LICENSE) (`AGPL-3.0-only`). Third-party packages, services and data retain
their own terms. The [trademark policy](TRADEMARKS.md), [notices](NOTICE),
[dual-use disclosure](DISCLOSURE) and [security policy](SECURITY.md) apply
separately.

The software is provided as is, without warranty. Registration and technical
data can be redacted, stale, partial or wrong. Use collection, contact data and
response material only with an appropriate purpose, authorisation and review of
applicable law and provider terms.
