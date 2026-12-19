import { RELEASE_INPUT_SCHEMA, RECOVERY_INPUT_SCHEMA } from '../../../../packages/contracts/release-dependencies.mts';

const start = '2026-01-01T00:00:00Z', end = '2026-12-31T00:00:00Z';
const target = 'login.example.test';
export const releaseExample = {
  schema: RELEASE_INPUT_SCHEMA, version: 1, service: 'orders', target, policy: 'supported_releases',
  releases: [1, 2, 3].map(sequence => ({
    sequence, version: 'v' + sequence, observedAt: `2026-0${sequence}-01T00:00:00Z`,
    support: { from: start, until: end }, coverage: 'complete',
    dependencies: sequence === 2 ? [] : [{ host: target, role: 'sign-in' }],
  })),
  sightings: [{ host: target, source: 'dns', observedAt: '2026-05-06T11:15:00Z' }],
};

export const recoveryExample = {
  schema: RECOVERY_INPUT_SCHEMA, version: 1, target: 'registration', lost: 'usual-device',
  accounts: [
    { id: 'registration', kind: 'registrar', routes: [['usual-device'], ['recovery-mail']] },
    { id: 'usual-device', kind: 'alternative', routes: [] },
    { id: 'recovery-mail', kind: 'mailbox', routes: [['sign-in']] },
    { id: 'sign-in', kind: 'identity', routes: [['registration'], ['spare-device']] },
    { id: 'spare-device', kind: 'alternative', routes: [] },
  ].map(node => ({ ...node, state: 'available', checked: start, until: end })),
};
