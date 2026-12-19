const plan = { hostname: 'pay.example', sni: 'pay.example', port: 443, service: 'https', cohort: 'east' };
const previous = 'ab'.repeat(32), intended = 'ce'.repeat(32);
export const exampleRollout = {
  plan, deployedAt: '2026-05-16T12:00:00Z', previous, intended,
  destinations: ['east-1','east-2','east-3'],
};

// Separate fictional observations, never admitted from a plan document.
export const exampleSamples = [previous, intended].map((fingerprint, i) => ({
  destination: 'east-' + (i + 1), hostname: plan.hostname, sni: plan.sni, port: 443,
  fingerprint, observedAt: '2026-05-16T12:15:00.000Z', fileDigest: 'example-' + (i + 1),
}));
