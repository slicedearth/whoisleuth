import assert from 'node:assert/strict';
import { before, describe, test } from 'node:test';

import { buildFocusedVerificationExecution } from '../tools/focused-verification.mts';
import {
  findRawEvidenceReads, productionSourceFiles, RAW_EVIDENCE_RULES, reviewRawEvidenceReads, type RawEvidenceRead,
} from '../tools/raw-evidence-reads.mts';
import { buildVerificationOwnershipPlan } from '../tools/verification-ownership.mts';

const GUARD = 'test/raw-evidence-reads.test.mts';

/** A consumer that does not exist in the repository. `reads` lists what the guard has to find, by line. */
type Consumer = Readonly<{ about: string; file: string; source: string; reads: readonly string[] }>;

const BYPASSES: readonly Consumer[] = [
  {
    about: 'a direct read in a command',
    file: 'cli/new-check-report.mts',
    source: `import type { WatchlistComparableRecord } from '../packages/workspace/watchlist-history.mts';
export function newCheckReport(rows: readonly WatchlistComparableRecord[]) {
  return rows.map(row => \`\${row.domain} observed \${row.observedAt}\`);
}
`,
    reads: ['check-time observedAt newCheckReport:3'],
  },
  {
    about: 'an alias, a literal key and a destructured assignment',
    file: 'lib/new-supplier-summary.mts',
    source: `import type { BulkSessionResult as Row } from '../packages/workspace/bulk-session-model.mts';
export const newSupplierSummary = (result: Row) => {
  const saved = result;
  let registrationSource: Row['registrationSource'];
  ({ registrationSource } = saved);
  return [registrationSource, saved['registrationSource'], saved.registrationFieldSources?.registrarName];
};
`,
    reads: [
      'registration-source registrationFieldSources newSupplierSummary:6', 'registration-source registrationSource newSupplierSummary:5',
      'registration-source registrationSource newSupplierSummary:6',
    ],
  },
  {
    about: 'renamed and nested destructuring',
    file: 'packages/investigation/new-row-times.mts',
    source: `import type { BulkSessionResult } from '../workspace/bulk-session-model.mts';
export function newRowTimes(rows: readonly BulkSessionResult[], latest: { row: BulkSessionResult }) {
  const { row: { observedAt: seen, dns } } = latest;
  const { records } = dns!;
  return [seen, records.a.length === 0, ...rows.map(({ observedAt }) => observedAt)];
}
`,
    reads: ['check-time observedAt newRowTimes:3', 'check-time observedAt newRowTimes:5', 'saved-dns-records records newRowTimes:4'],
  },
  {
    about: 'an undeclared publication in a function',
    file: 'netlify/functions/new-contact.mts',
    source: `export function newContact(response: { rdap: Record<string, unknown>; whois: any }) {
  const { abuse } = response.rdap;
  return abuse ?? response.whois.abuseEmail;
}
`,
    reads: ['abuse-contact abuse newContact:2', 'abuse-contact abuseEmail newContact:3'],
  },
  {
    about: 'component state, a script function and markup',
    file: 'frontend/src/lib/components/NewCheckPanel.svelte',
    source: `<script lang="ts">
  import type { BulkSessionResult } from '../../../../packages/workspace/bulk-session-model.mts';
  let { results }: { results: BulkSessionResult[] } = $props();
  let chosen = $state<BulkSessionResult | null>(null);
  const seen = $derived(chosen?.observedAt);
  function supplier(row: BulkSessionResult) { return row.registrationSource; }
</script>

<h2>{seen}</h2>
{#each results as row (row.domain)}
  {#if row.dns}
    <button onclick={() => chosen = row} title={supplier(row)}>{row.dns.records.a.join(', ')}</button>
  {:else}
    {@const { observedAt } = row}
    <time>{observedAt}</time>
  {/if}
{/each}
`,
    reads: [
      'check-time observedAt markup:14', 'check-time observedAt seen:5', 'registration-source registrationSource supplier:6',
      'saved-dns-records records markup:12',
    ],
  },
];

const CONTROLS: readonly Consumer[] = [
  {
    about: 'the qualified readers, and the same names on unrelated types',
    file: 'cli/new-qualified-report.mts',
    source: `import { publishedContactRoutes } from '../lib/registry-insights.mts';
import { suppliedObservationTime } from '../packages/evidence/observation.mts';
import { registrationFieldSource } from '../packages/evidence/registration-nameservers.mts';
import { retainedBulkDnsSourceState, type BulkSessionResult } from '../packages/workspace/bulk-session-model.mts';
type Capture = { observedAt: string; records: string[] };
export function newQualifiedReport(row: BulkSessionResult, capture: Capture, rdap: unknown) {
  const contacts = publishedContactRoutes({ rdap }).routes;
  return [suppliedObservationTime(row), registrationFieldSource(row, 'registrarName'), retainedBulkDnsSourceState(row),
    contacts.map(route => route.contact), capture.observedAt, capture.records.length, row.sourceCoverage.map(({ observedAt }) => observedAt)];
}
export function withoutTime(row: BulkSessionResult) {
  row.observedAt = null;
  return { ...row };
}
`,
    reads: [],
  },
  {
    about: 'a component that shows a qualified time',
    file: 'frontend/src/lib/components/NewQualifiedPanel.svelte',
    source: `<script lang="ts">
  import { memberObservedAt, type WatchlistComparableRecord } from '../../../../packages/workspace/watchlist-history.mts';
  let { rows }: { rows: WatchlistComparableRecord[] } = $props();
  // A comment about row.observedAt is not a read.
</script>

{#each rows as row (row.domain)}<time>{memberObservedAt(row) ?? 'row.observedAt is not known'}</time>{/each}
`,
    reads: [],
  },
];

describe('raw evidence reads', () => {
  const invented = [...BYPASSES, ...CONTROLS];
  let reads: readonly RawEvidenceRead[] = [];
  before(() => {
    // One analysis covers the real source and the invented consumers, which exist only in memory.
    reads = findRawEvidenceReads(productionSourceFiles(), { additional: new Map(invented.map(item => [item.file, item.source])) });
  });
  const current = () => reads.filter(read => !invented.some(item => item.file === read.file));
  /** Only what these reads add, so that one unreviewed reader in the repository fails one test and not all of them. */
  const added = (changed: readonly RawEvidenceRead[]) => {
    const known = new Set(reviewRawEvidenceReads(current()));
    return reviewRawEvidenceReads(changed).filter(problem => !known.has(problem));
  };

  test('every direct reader in production source has been reviewed, and every review still applies', () => {
    assert.deepEqual(reviewRawEvidenceReads(current()), []);
  });

  for (const { about, file, source, reads: expected } of invented) {
    test(`${expected.length ? 'finds' : 'accepts'} ${about}`, () => {
      const found = reads.filter(read => read.file === file);
      assert.deepEqual(found.map(read => `${read.rule} ${read.field} ${read.scope}:${read.line}`).sort(), expected);
      const problems = added([...current(), ...found]);
      assert.equal(problems.length, expected.length, source);
      assert.ok(problems.every(problem => problem.startsWith(`${file}:`)));
    });
  }

  test('a review covers one function, and lapses when that function no longer reads the field', () => {
    for (const rule of RAW_EVIDENCE_RULES) {
      const readsOf = (entry: string) => current().filter(read => read.rule === rule.id && `${read.file}#${read.scope}` === entry);
      const entry = Object.keys(rule.reviewed).find(item => readsOf(item).length);
      assert.ok(entry && Object.values(rule.reviewed).every(reason => reason.trim()), rule.id);
      const own = readsOf(entry);
      const moved = current().map(read => own.includes(read) ? { ...read, scope: 'anotherFunction' } : read);
      const problems = added(moved);
      assert.equal(problems.filter(problem => problem.includes('in anotherFunction')).length, own.length, rule.id);
      assert.equal(problems.filter(problem => problem.startsWith(`${entry} no longer reads`)).length, 1, rule.id);
      assert.equal(problems.length, own.length + 1, rule.id);
    }
  });

  test('a new or changed consumer in any production area selects this check, also while iterating', () => {
    const selects = (file: string, iteration: boolean) => {
      const { commands } = buildFocusedVerificationExecution(buildVerificationOwnershipPlan([file]), iteration ? { iteration } : {});
      return commands.some(command => command.id === 'focused-unit' && command.args.includes(GUARD));
    };
    const areas = ['server.mts', 'bin/whoisleuth.mts', 'lib/server/new-route.mts', 'frontend/src/lib/analysis/new-summary.ts',
      'frontend/src/routes/(console)/lookup/+page.svelte', ...invented.map(item => item.file)];
    for (const iteration of [true, false]) {
      for (const file of areas) assert.equal(selects(file, iteration), true, file);
      for (const file of ['docs/cli.md', 'e2e/dashboard.spec.ts', 'test/abort.test.mts', 'frontend/src/app.css']) assert.equal(selects(file, iteration), false, file);
    }
  });
});
