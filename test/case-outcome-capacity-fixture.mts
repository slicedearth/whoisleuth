import { createCase, updateCase } from '../packages/cases/case-model.mts';

const time = (minute: number) => new Date(Date.UTC(2026, 7, 1, 0, minute)).toISOString();

export function responseCase(actions: number, branches: number, start: number) {
  let record = createCase({ domain: 'capacity.example' }, time(0));
  for (let i = 0; i < actions; i++) {
    record = updateCase([record], record.id, {
      action: { type: 'registrar', recipient: `Desk ${start + i}` },
    }, time(start + i)).record;
  }
  for (let i = 0; i < branches; i++) {
    record = updateCase([record], record.id, {
      branch: { name: `Review ${start + i}`, actionIds: [record.actions[i]!.id] },
    }, time(start + actions + i)).record;
  }
  return record;
}
