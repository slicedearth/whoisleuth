# Dependency maintenance and SBOM export

WHOISleuth keeps dependency updates reviewable and uses the repository
dependency graph as the default software-bill-of-materials source.

## Update automation

`.github/dependabot.yml` checks the root npm workspace and pinned workflow
actions monthly. It groups production and development packages separately,
groups workflow-action updates, limits the number of simultaneous pull
requests, and waits before proposing newly released versions.

Dependabot opens reviewable pull requests only. It has no auto-merge rule and
does not bypass branch protection, required checks, or human review. Security
updates are not delayed by the version-update cooldown.

Before accepting an update:

1. Review the release notes and licence or terms changes.
2. Confirm the package remains necessary and stays in the correct dependency
   class.
3. Run the complete verification sequence from
   [Getting started](getting-started.md#verification).
4. Check the production dependency notice and lockfile diffs.
5. Merge only after every required check completes without failed or flaky
   tests.

The existing pinned action references, lockfile, reviewed production audit,
CodeQL, architecture check, and generated production notices remain
independent controls. Dependabot does not amend or auto-merge them.

Local and hosted CI run `npm run dependencies:review` over all locked production,
development and optional dependencies. It blocks advisories of moderate severity
or higher, including existing advisories rather than only dependency changes.
This shared gate does not replace the complete locked install or the stricter
production dependency audit.

## Production audit policy

`npm run dependencies:audit` audits the exact production lockfile online with
`npm audit --package-lock-only --omit=dev --json --offline=false --prefer-online`.
It uses a five-minute outer deadline, bounds and validates the JSON report, then
prints a concise deterministic result. A missing, failed or timed-out advisory
response fails closed rather than being mistaken for a clean audit.

The all-dependency review runs in the shared quality group. The full online
production audit also runs on its weekly or manually dispatched workflow and
remains a release gate. Required local and hosted CI both install the exact lockfile with
install-time auditing disabled.
Scheduled maintenance workflows make the same choice. The CLI release workflow
runs the explicit production audit before its audited-disabled locked install,
so publication cannot rely on an implicit install summary.

It does not use `--audit-level` or a numeric vulnerability threshold. The
policy accepts exactly zero production vulnerabilities; any reported production
vulnerability blocks the command. Missing, malformed, unsupported or internally
inconsistent audit data fails closed. Policy mismatches exit 1 and audit
execution failures exit 2.

Published CLI releases have a separate exact-version check documented in the
[release guide](releasing.md). It verifies registry integrity and exact byte
identity against the explicitly selected reviewed candidate after publication.
Registry signature and provenance records are surfaced as metadata, not
reported as cryptographically verified by this check.

A fresh CLI installation can resolve a transitive range differently from the
repository lock. `npm run cli:package:check` therefore compares the fresh
validation install with the reviewed lock: every installed runtime package must
match a reviewed name, version and registry integrity, each direct dependency
must resolve to its reviewed identity from the CLI package, and every reviewed
runtime package reached without an optional dependency edge must be present.
Valid hoisting and absent packages reached only through optional edges, such as
OS-gated builds, are accepted. A mismatch fails the check; align the reviewed
lock deliberately rather than relaxing it. The comparison detects drift at
validation time only: the published package has no shrinkwrap, so it does not
freeze what a consumer's later installation resolves. CLI candidates retain `installed-dependencies.json` alongside
the archive: actual versions and registry integrities, checked installed
manifest hashes, and the candidate archive digest. Audit that recorded graph
separately before publication:

```bash
npm run dependencies:audit -- --installed-candidate /tmp/whoisleuth-cli-release/installed-dependencies.json
```

This command makes the same registry advisory request, without installation.
It does not claim that later installations will resolve identical transitive
versions. Optional companions instead retain their existing locked, byte-verified
bundled dependency policy.

## SPDX export

GitHub derives an SPDX 2.3 compatible SBOM from the repository dependency
graph. A user with repository read access can download it from the dependency
graph page or request it through the read-only REST endpoint:

```text
GET /repos/OWNER/REPOSITORY/dependency-graph/sbom
Accept: application/vnd.github+json
X-GitHub-Api-Version: 2026-03-10
```

With an authenticated GitHub CLI session, a reviewer can inspect the response
without adding a workflow, package, repository secret, or stored artefact:

```bash
gh api \
  -H "Accept: application/vnd.github+json" \
  -H "X-GitHub-Api-Version: 2026-03-10" \
  repos/OWNER/REPOSITORY/dependency-graph/sbom
```

The export reflects GitHub's current dependency graph, not a byte-for-byte
inventory of a deployed bundle. Retain the lockfile, production dependency
notice, build output checks, and deployment record when exact release evidence
is required.
