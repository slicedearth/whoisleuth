import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { buildLookupEvidence } from '../lib/evidence-export.mts';
import { buildCliLookupDocument, serializeCliLookupDocument } from '../cli/saved-lookup.mts';
import { sha256ArtifactBytes } from '../packages/evidence/artifact-integrity.mts';
import { buildDnsChangeRehearsal, buildDnsChangeRehearsalExport } from '../packages/interchange/dns-change-rehearsal.mts';
import { createCase } from '../packages/cases/case-record-operations.mts';
import { appendCaseEvidencePin } from '../packages/cases/case-response-model.mts';
import { addCaseAttachments, readCaseAttachment } from '../packages/cases/case-attachment-model.mts';
import { caseReviewDocument } from '../packages/cases/case-review-package.mts';
import { buildInvestigationPackage } from '../packages/investigation/investigation-package.mts';

import type { RunInstalledCli } from './installed-cli-check.mts';

const DOMAIN = 'example.test';
const PLAN_AT = '2026-08-20T00:00:00.000Z';
const RECHECK_AT = '2026-08-21T00:00:00.000Z';
const CASE_AT = '2026-08-22T00:00:00.000Z';
const OLD_NS = 'ns-before.example', NEW_NS = 'ns-intended.example';
const DS = { keyTag: 251, algorithm: 13, digestType: 2, digest: 'a'.repeat(64) };
const INTENDED_MX = '10 mx-intended.example\n20 mx-backup.example';
const OBSERVED_MX = [{ priority: 10, exchange: 'mx-intended.example' }, { priority: 20, exchange: 'mx-backup.example' }];
/** Evidence values the redacted claim report must never print. */
const PRIVATE_VALUES = /example\.test|mx-intended|mx-backup|mx-other|lookup-evidence\.json|Mail cutover/u;

/** One later Lookup whose resolver retained a complete delegation and MX answer for the exact hostname. */
function laterLookupResult(mx = OBSERVED_MX) {
  const dns = {
    source: 'dns', status: 'success', observedAt: RECHECK_AT, complete: true, truncated: false,
    diagnostics: { ns: { status: 'success', truncated: false, discarded: 0 }, mx: { status: 'success', detail: 'records', truncated: false, discarded: 0 } },
    records: { ns: [NEW_NS], mx }, hasMx: mx.length > 0, mxHosts: mx.map(item => item.exchange),
    delegation: { delegationHealthVersion: 1, domain: DOMAIN, source: 'dns_delegation', status: 'success', observedAt: RECHECK_AT, complete: true, truncated: false,
      parent: { state: 'success', nameservers: [OLD_NS] }, registry: { nameservers: [NEW_NS] },
      authorities: [{ nameserver: NEW_NS, state: 'success', nameservers: [NEW_NS], attempts: [{ state: 'success', nameservers: [NEW_NS] }] }] },
  };
  return {
    diagnostics: { rdap: { status: 'success', fetchedAt: RECHECK_AT }, whois: { status: 'skipped' } },
    rdap: { parsed: { domain: DOMAIN, nameservers: [NEW_NS], nameserversTruncated: false, delegationSigned: true, dsData: [DS], dsDataTruncated: false } },
    availability: { domain: DOMAIN, observationHostname: DOMAIN, dns, mxHosts: dns.mxHosts, applicable: true, state: 'registered', confidence: 'high' },
  };
}
/** The portable Lookup evidence export a Case original is checked against. */
function laterLookupEvidence(mx = OBSERVED_MX) {
  return buildLookupEvidence({ query: DOMAIN, type: 'domain', inputHostname: DOMAIN, registrableDomain: DOMAIN, ...laterLookupResult(mx) }, { generatedAt: RECHECK_AT });
}
/** The saved Deep Lookup, which keeps the direct nameserver samples a strict delegation review needs. */
function savedLaterLookup(mx = OBSERVED_MX) {
  return serializeCliLookupDocument(buildCliLookupDocument(DOMAIN, { type: 'domain', inputHostname: DOMAIN, registrableDomain: DOMAIN, isSubdomain: false, value: DOMAIN },
    laterLookupResult(mx), RECHECK_AT, 'deep'));
}

function rehearsal(proposedNameservers: string, proposedMx = INTENDED_MX) {
  return buildDnsChangeRehearsalExport(buildDnsChangeRehearsal({
    domain: DOMAIN, currentNameservers: [OLD_NS], registryNameservers: [OLD_NS], proposedNameservers, proposedGlue: '',
    proposedDs: `${DS.keyTag} ${DS.algorithm} ${DS.digestType} ${DS.digest}`, proposedMx,
    dnssecChange: 'rotate', registrarLockChange: 'unchanged', certificateKeyChange: 'unchanged', certificateReplacementReady: false,
    ttlLowered: true, zonePrepublished: true, currentEvidenceComplete: true,
  }), { domain: DOMAIN, generatedAt: PLAN_AT });
}

/** A review package carrying one Case with two retained MX pins and the Lookup evidence original it is checked against. */
async function claimPackage(pinValue: string) {
  const original = new TextEncoder().encode(JSON.stringify(laterLookupEvidence()));
  const base = createCase({ domain: DOMAIN, title: 'Mail cutover review' }, CASE_AT);
  const pinned = { ...base, evidencePins: appendCaseEvidencePin(base.evidencePins, {
    field: 'dns.mx', label: 'MX hosts', value: pinValue, source: 'Recursive resolver', observationHostname: DOMAIN,
    observedAt: RECHECK_AT, collectionDepth: 'fast', completeness: 'complete', truncated: false,
  }, CASE_AT) };
  const pinId = pinned.evidencePins.at(-1)!.id;
  pinned.evidencePins = appendCaseEvidencePin(pinned.evidencePins, {
    field: 'dns.mx', label: 'Second observation', value: 'different.example', source: 'Recursive resolver', observationHostname: DOMAIN,
    observedAt: RECHECK_AT, collectionDepth: 'fast', completeness: 'complete', truncated: false,
  }, CASE_AT);
  const attachment = readCaseAttachment({ id: '--original-lookup', fileName: 'lookup-evidence.json', mediaType: 'application/json', source: 'Saved Lookup evidence',
    observedAt: RECHECK_AT, retainedAt: CASE_AT, byteLength: original.byteLength, digestSha256: await sha256ArtifactBytes(original) })!;
  const record = addCaseAttachments(pinned, [attachment], CASE_AT);
  const built = await buildInvestigationPackage({ workflow: 'Case review', configurationDigestSha256: null, artifacts: [
    { content: caseReviewDocument(record, CASE_AT) }, { content: original, mediaType: 'application/octet-stream' },
  ] }, CASE_AT, '0.0.0');
  return { bytes: built.bytes, pinId, otherId: record.evidencePins.at(-1)!.id, attachmentId: attachment.id };
}

function json(output: string, label: string): Record<string, unknown> {
  try { return JSON.parse(output) as Record<string, unknown>; } catch { throw new TypeError(`Installed CLI ${label} did not return JSON.`); }
}

/** Check fail-closed offline decisions and the separate, redacted claim results. */
export async function checkInstalledDecisionChecks(temporaryRoot: string, run: RunInstalledCli): Promise<void> {
  const release = { version: 'current', sequence: 1, observedAt: CASE_AT, support: null, coverage: 'complete', dependencies: [] };
  for (const [policy, expected, exit] of [['all_releases', 'not_listed', 0], ['supported_releases', 'incomplete', 4]] as const) {
    const input = join(temporaryRoot, policy + '.json');
    await writeFile(input, JSON.stringify({ schema: 'whoisleuth.release-dependencies.input', version: 1,
      service: 'checkout', target: DOMAIN, policy, releases: [release], sightings: [] }), { flag: 'wx', mode: 0o600 });
    const result = json(await run(['review-evidence', input, '--strict-exit', '--json'], 'offline ' + policy, exit), policy);
    if (result.kind !== 'release_dependencies' || (result.result as { state?: string })?.state !== expected)
      throw new Error('Installed release review changed the scope of an undated inventory.');
  }
  const drill = join(temporaryRoot, 'drill.json');
  const declaration = { checked: CASE_AT, until: '2099-01-01T00:00:00Z', state: 'available' };
  await writeFile(drill, JSON.stringify({ schema: 'whoisleuth.recovery-drill.input', version: 1,
    target: 'control', lost: 'mail', accounts: [
      { ...declaration, id: 'control', kind: 'tenant', routes: [['mail']] },
      { ...declaration, id: 'mail', kind: 'mailbox', routes: [] },
    ] }), { flag: 'wx', mode: 0o600 });
  const simulated = json(await run(['review-evidence', drill, '--strict-exit', '--json'], 'offline recovery drill', 4), 'drill');
  if (simulated.kind !== 'recovery_drill' || (simulated.result as { outcome?: string })?.outcome !== 'blocked') {
    throw new Error('Installed recovery drill missed the loss of the only declared factor.');
  }
  const rollover = join(temporaryRoot, 'rollover.json');
  await writeFile(rollover, JSON.stringify({ schema: 'whoisleuth.dnssec-rollover.input', version: 1,
    owner: DOMAIN, record: 'A', at: CASE_AT, parentTtl: 300,
    parent: { schema: 'whoisleuth.dnssec-trust-anchor', version: 1, zone: DOMAIN, source: 'fixture', reviewedAt: CASE_AT, dsRecords: [DS] },
    providers: ['first', 'second'].map(id => ({ id, keys: null, answer: null })),
  }), { flag: 'wx', mode: 0o600 });
  const review = json(await run(['review-evidence', rollover, '--strict-exit', '--json'], 'offline missing key sets', 4), 'rollover');
  const pairs = (review.result as { pairs?: { state: string }[] })?.pairs;
  if (review.kind !== 'dnssec_rollover' || pairs?.length !== 4 || !pairs.every(pair => pair.state === 'untested'))
    throw new Error('Installed rollover review changed the meaning of missing key sets.');

  const later = join(temporaryRoot, 'decision-later-lookup.json');
  await writeFile(later, savedLaterLookup([{ priority: 10, exchange: 'mx-intended.example' }, { priority: 30, exchange: 'mx-before.example' }]), { flag: 'wx', mode: 0o600 });
  for (const [name, nameservers, exitCode, mxState] of [['passing', NEW_NS, 0, 'differs'], ['failing', 'ns-other.example', 4, 'differs']] as const) {
    const plan = join(temporaryRoot, `decision-${name}-rehearsal.json`);
    await writeFile(plan, JSON.stringify(rehearsal(nameservers)), { flag: 'wx', mode: 0o600 });
    const args = ['review-evidence', plan, '--against-lookup', later];
    const plain = json(await run([...args, '--json', '--strict-exit'], `offline ${name} rehearsal review`, exitCode), 'rehearsal review');
    const checked = json(await run([...args, '--check-intended', 'mx', '--json', '--strict-exit'], `offline ${name} intended MX review`, exitCode), 'intended MX review');
    const intended = checked.intendedChecks as Array<Record<string, unknown>> | undefined;
    if (Object.hasOwn(plain, 'intendedChecks') || JSON.stringify(checked.result) !== JSON.stringify(plain.result)
      || intended?.length !== 1 || intended[0]?.state !== mxState) {
      throw new TypeError(`Installed intended-MX review changed the ${name} default result or misreported the MX set.`);
    }
  }

  // An explicit MX requirement gates the exit status on its own, keeps the reported state, and combines with --strict-exit.
  const matching = join(temporaryRoot, 'decision-matching-lookup.json');
  await writeFile(matching, savedLaterLookup(), { flag: 'wx', mode: 0o600 });
  for (const [name, nameservers, proposedMx, lookup, extra, exitCode, mxState] of [
    ['mismatch', NEW_NS, INTENDED_MX, later, [], 4, 'differs'],
    ['unverified', NEW_NS, '', matching, [], 4, 'not_verified'],
    ['match', NEW_NS, INTENDED_MX, matching, [], 0, 'matches'],
    ['match with failing NS/DS', 'ns-other.example', INTENDED_MX, matching, ['--strict-exit'], 4, 'matches'],
  ] as const) {
    const plan = join(temporaryRoot, `decision-required-${name.replaceAll(/[^a-z]+/gu, '-')}-rehearsal.json`);
    await writeFile(plan, JSON.stringify(rehearsal(nameservers, proposedMx)), { flag: 'wx', mode: 0o600 });
    const checked = json(await run(['review-evidence', plan, '--against-lookup', lookup, '--check-intended', 'mx', '--require-intended', 'mx', '--json', ...extra],
      `offline required MX ${name}`, exitCode), 'required MX review');
    const intended = checked.intendedChecks as Array<Record<string, unknown>> | undefined;
    if (intended?.length !== 1 || intended[0]?.state !== mxState || intended[0]?.required !== true) {
      throw new TypeError(`Installed required-MX review changed the reported ${name} state or omitted the requirement.`);
    }
  }

  for (const [name, value, state, reason] of [
    ['matching', 'mx-backup.example · mx-intended.example', 'reproduced', 'values_match'],
    ['contradicted', 'mx-other.example', 'inconsistent', 'values_differ'],
  ] as const) {
    const fixture = await claimPackage(value);
    const archive = join(temporaryRoot, `decision-${name}-review.zip`);
    await writeFile(archive, fixture.bytes, { flag: 'wx', mode: 0o600 });
    const baselineOutput = await run(['verify-artifact', archive, '--package', '--json', '--strict-exit'], `offline ${name} package verification`);
    const output = await run(['verify-artifact', archive, '--package', '--claim-pin', fixture.pinId, `--claim-file=${fixture.attachmentId}`, '--json', '--strict-exit'],
      `offline ${name} claim check`);
    const baseline = json(baselineOutput, 'package verification'), checked = json(output, 'claim check');
    const claim = checked.claimReproduction as Record<string, unknown> | undefined;
    // The selectors are lookup inputs only; the redacted report repeats neither.
    if (checked.state !== baseline.state || Object.hasOwn(baseline, 'claimReproduction') || claim?.state !== state || claim.reason !== reason
      || Object.hasOwn(claim, 'pinId') || Object.hasOwn(claim, 'attachmentId') || output.includes(fixture.pinId) || output.includes(fixture.attachmentId)
      || PRIVATE_VALUES.test(output)) {
      throw new TypeError(`Installed claim check changed the ${name} package result or printed retained evidence values or selectors.`);
    }
    if (name === 'matching') {
      const groupOutput = await run(['verify-artifact', archive, '--package', '--claim-pin', fixture.otherId,
        '--claim-pin', fixture.pinId, `--claim-file=${fixture.attachmentId}`, '--json', '--strict-exit'], 'offline grouped claim check');
      const group = json(groupOutput, 'grouped claim check');
      const claims = group.claimReproductions;
      if (group.state !== baseline.state || !Array.isArray(claims) || claims.length !== 2 || claims[0]?.state !== 'inconsistent'
        || claims[1]?.state !== 'reproduced' || PRIVATE_VALUES.test(groupOutput) || groupOutput.includes('different.example')
        || [fixture.pinId, fixture.otherId, fixture.attachmentId].some(id => groupOutput.includes(id))) {
        throw new TypeError('Installed grouped claim check disclosed retained values or changed the ordered outcomes.');
      }
    }
  }
}
