import type { RetainedDeployment } from '../lookup-evidence-replay-worker-model.ts';
import { LOOKUP_TLS_PORT } from '../../../../packages/analysis/lookup-network-evidence-bounds.mts';
import { array, domain, exact, text } from '../../../../packages/evidence/artifact-structure.mts';
import { canonicalLeafCertificateSha256 } from '../../../../packages/evidence/tls-leaf-observation.mts';
import { normalizeExplicitIsoTimestamp as timestamp } from '../../../../packages/evidence/observation.mts';

function scope(raw: unknown) {
  const fields = exact(raw, ['hostname','sni','port','service','cohort'], 'deployment scope');
  const { hostname, sni, port, service, cohort } = fields;
  for (const value of [hostname, sni]) domain(value, 'exact observed name');
  if (!Number.isInteger(port) || Number(port) < 1 || Number(port) > 65535) throw new TypeError('State the observed port.');
  return { hostname: String(hostname), sni: String(sni), port, service: name(service), cohort: name(cohort) };
}
function name(raw: unknown) {
  const value = text(raw, 'service, cohort or destination alias', 96);
  if (!/^[a-z0-9_.:-]+$/iu.test(value)) throw new TypeError('Use short aliases for destinations.');
  return value;
}
export type AssignedSample = RetainedDeployment & { destination: string };

export function certificateRollout(raw: unknown, at: string, inputs: readonly AssignedSample[] = []) {
  const input = exact(raw, ['plan','deployedAt','intended','previous','destinations'], 'rollout plan');
  const plan = scope(input.plan);
  if (plan.service !== 'https' || plan.port !== LOOKUP_TLS_PORT || plan.sni !== plan.hostname) {
    throw new TypeError('Use the Lookup HTTPS service on port 443 with the observed hostname as SNI.');
  }
  const after = timestamp(input.deployedAt), now = timestamp(at);
  const intended = canonicalLeafCertificateSha256(input.intended), previous = canonicalLeafCertificateSha256(input.previous);
  if (!after || !now || after >= now || !intended || previous === intended || (input.previous !== null && !previous)) {
    throw new TypeError('Supply a past deployment time and distinct leaf certificate SHA-256 values.');
  }
  const destinations = array(input.destinations, 'destinations', 80, 1).map(name);
  if (new Set(destinations).size !== destinations.length) throw new TypeError('Use each destination alias once.');
  if (inputs.length > 80) throw new TypeError('Use up to 80 Lookup files per review.');
  const used = new Set<string>();
  const grouped = new Map<string, { time: string; digest: string | null; source: string }[]>();
  for (const sample of inputs) {
    if (!destinations.includes(sample.destination) || sample.hostname !== plan.hostname ||
        sample.sni && sample.sni !== plan.sni || sample.port !== null && sample.port !== plan.port) {
      throw new TypeError('The saved host, SNI or port is outside this deployment.');
    }
    if (!sample.observedAt || sample.observedAt <= after || sample.observedAt > now) {
      throw new TypeError('Choose a dated TLS observation after the deployment and no later than the review.');
    }
    if (used.has(sample.fileDigest)) throw new TypeError('This Lookup is already assigned. Remove it before assigning it again.');
    used.add(sample.fileDigest);
    const list = grouped.get(sample.destination) ?? [];
    const digest = sample.sni === plan.sni && sample.port === plan.port ? sample.fingerprint : null;
    list.push({ time: sample.observedAt, digest, source: sample.fileDigest });
    grouped.set(sample.destination, list);
  }
  const rows = destinations.map(destination => {
    const samples = grouped.get(destination) ?? [];
    const time = samples.map(row => row.time).sort().at(-1) ?? null;
    const leaves = new Set(samples.filter(row => row.time === time).map(row => row.digest));
    const digest = leaves.size === 1 ? [...leaves][0] : null;
    const result = !time ? 'Not sampled' : leaves.size > 1 ? 'Conflicting samples' : !digest ? 'Incomplete'
      : digest === intended ? 'New leaf seen' : digest === previous ? 'Previous leaf still served' : 'Different leaf';
    return {destination, time, result, digest, samples};
  });
  const tested = rows.filter(row => row.digest).length;
  const seen = rows.filter(row => row.digest === intended).length;
  const summary = seen && seen < tested ? 'Mixed rollout' : seen === rows.length ? 'New leaf seen at every listed destination'
    : tested === 0 ? 'No comparable samples' : seen ? 'New leaf seen · incomplete coverage' : 'New leaf not seen in comparable samples';
  return { plan, after, intended, summary, seen, tested, rows };
}
