import { array, enumeration, exact, text } from '../evidence/artifact-structure.mts';
import { normalizeExplicitIsoTimestamp } from '../evidence/observation.mts';
import { RECOVERY_INPUT_SCHEMA } from '../contracts/release-dependencies.mts';

const KINDS = ['tenant', 'identity', 'registrar', 'mailbox', 'alternative'] as const;
type Outcome = 'available' | 'unknown' | 'blocked';

function alias(value: unknown) {
  const id = text(value, 'account alias', 48);
  if (!/^[a-z][a-z0-9_-]*$/iu.test(id)) throw new TypeError('Use aliases starting with a letter, never addresses or account secrets.');
  return id;
}

function readNodes(raw: unknown, now: string) {
  const nodes = new Map<string, {
    kind: typeof KINDS[number]; state: Outcome; routes: string[][]; stale: boolean;
    checked: string; until: string;
  }>();
  for (const entry of array(raw, 'recovery nodes', 40, 2)) {
    const item = exact(entry, ['id', 'kind', 'checked', 'until', 'state', 'routes'], 'recovery account');
    const id = alias(item.id);
    if (nodes.has(id)) throw new TypeError('Each account must have a distinct alias.');
    const checked = normalizeExplicitIsoTimestamp(item.checked);
    const until = normalizeExplicitIsoTimestamp(item.until);
    if (!checked || !until || checked > now || checked >= until) throw new TypeError('Check the dates on each recovery declaration.');
    const routes = array(item.routes, 'recovery alternatives', 6).map(route => {
      const factors = array(route, 'required factors', 6, 1).map(alias);
      if (new Set(factors).size !== factors.length) throw new TypeError('A route cannot repeat the same factor.');
      return factors;
    });
    const state = enumeration(item.state, ['available', 'unknown', 'blocked'] as const, 'declared account state');
    nodes.set(id, { kind: enumeration(item.kind, KINDS, 'account role'), state, routes, checked, until, stale: until <= now });
  }
  for (const node of nodes.values()) {
    if (node.routes.some(route => route.some(id => !nodes.has(id)))) throw new TypeError('Add each referenced alias, including unknown alternatives.');
  }
  return nodes;
}

export function recoveryDrill(raw: unknown, reviewedAt: string) {
  const doc = exact(raw, ['schema', 'version', 'target', 'lost', 'accounts'], 'recovery drill');
  if (doc.schema !== RECOVERY_INPUT_SCHEMA || doc.version !== 1) throw new TypeError('Unsupported recovery drill.');
  const now = normalizeExplicitIsoTimestamp(reviewedAt);
  if (!now) throw new TypeError('A review date is required.');
  const nodes = readNodes(doc.accounts, now);
  const target = alias(doc.target), lost = alias(doc.lost);
  if (!nodes.has(target) || !nodes.has(lost) || target === lost) throw new TypeError('Choose separate target and lost aliases from this inventory.');

  // Start with no usable paths. A cycle cannot bootstrap itself. A factor
  // with expired evidence can only contribute an unknown, never an exit.
  const states = new Map<string, Outcome>();
  const witness = new Map<string, string[]>();
  for (const [id, item] of nodes) {
    const outcome = id === lost ? 'blocked' : item.stale ? 'unknown' : item.state;
    states.set(id, !item.routes.length || outcome === 'blocked' ? outcome : 'blocked');
    if (states.get(id) === 'available') witness.set(id, [id]);
  }
  const routeState = (route: string[]): Outcome =>
    route.some(id => states.get(id) === 'blocked') ? 'blocked'
      : route.every(id => states.get(id) === 'available') ? 'available' : 'unknown';
  for (let round = 0; round < nodes.size; round++) {
    let changed = false;
    for (const [id, item] of nodes) {
      if (!item.routes.length || id === lost || (!item.stale && item.state === 'blocked')) continue;
      for (const route of item.routes) {
        const state = routeState(route);
        if (state === 'blocked') continue;
        if (item.stale || item.state === 'unknown' || state === 'unknown') {
          if (states.get(id) === 'blocked') { states.set(id, 'unknown'); changed = true; }
          continue;
        }
        const path = new Set(route.flatMap(key => witness.get(key)!));
        if (path.has(id) || path.size + 1 >= (witness.get(id)?.length ?? Infinity)) continue;
        witness.set(id, [id, ...path]);
        states.set(id, 'available');
        changed = true;
      }
    }
    if (!changed) break;
  }

  function reaches(start: string) {
    const reached = new Set(nodes.get(start)!.routes.flat());
    for (const id of reached) {
      for (const next of nodes.get(id)!.routes.flat()) reached.add(next);
    }
    return reached;
  }
  const dependencies = reaches(target);
  const rows = [target, ...[...dependencies].filter(id => id !== target)].map(id => {
    const { kind, checked, until, stale, state, routes } = nodes.get(id)!;
    return {
      id, kind, checked, until, stale, declared: state, outcome: states.get(id)!, loop: reaches(id).has(id),
      routes: routes.map(route => ({ factors: route.map(key => ({ id: key, outcome: states.get(key)! })), outcome: routeState(route) })),
    };
  });
  return { target, lost, reviewedAt: now, dependsOnLost: dependencies.has(lost), outcome: states.get(target)!,
    gate: { pass: dependencies.has(lost) && states.get(target) === 'available' },
    path: witness.get(target) ?? [], rows };
}

export function formatRecoveryDrill(review: ReturnType<typeof recoveryDrill>) {
  return [
    `Can ${review.target} recover without ${review.lost}? · ${review.outcome}`,
    review.dependsOnLost ? 'Simulated loss along a declared route.' : 'Lost alias outside the declared routes. Select a relevant dependency.',
    ...review.rows.flatMap(item => [
      `  ${item.id} · ${item.outcome} · ${item.id === review.lost ? 'simulated loss' : item.stale ? 'outdated' : 'declared ' + item.declared} · ${item.checked} to ${item.until}`,
      ...item.routes.map((route, i) => `    Route ${i + 1} · ${route.outcome}: ${route.factors.map(f => f.id + ' (' + f.outcome + ')').join(' and ')}`),
    ]),
    review.path.length ? 'Confirm the documented route with the owner: ' + review.path.join(', ')
      : 'Check missing factors and document a fallback. No recovery was attempted.',
    '',
  ].join('\n');
}
