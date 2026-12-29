import '../tools/browser-server-egress-guard.mts';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { access } from 'node:fs/promises';
import { describe, test } from 'node:test';
import { TECHNOLOGY_REVIEWED_FIXTURES } from '../fixtures/technology-reviewed-fixtures.mts';

import { registryCompatibilityMatrix } from '../lib/registry-capabilities.mts';
import { sslblSnapshotHealth } from '../lib/sslbl-intelligence.mts';
import { platformReportingCatalogueHealth } from '../packages/cases/platform-reporting-routes.mts';
import { registrarReportingCatalogueHealth } from '../packages/investigation/registrar-reporting-routes.mts';
import { SOURCE_RELEASED_AT } from '../tools/cisa-kev-catalog.mts';
import { buildCatalogStatus } from '../tools/cisa-kev-catalog-status.mts';
import { commonInfrastructureHealth } from '../tools/common-infrastructure-snapshot.mts';
import { buildRegistryFixtureFreshnessReport } from '../tools/registry-fixture-freshness.mts';
import { browserCatalogueHealth } from '../tools/retire-browser-catalog.mts';
import { auditServiceDependencySignatures } from '../tools/service-dependency-signature-audit.mts';
import {
  buildSourceHealthReport,
  formatSourceHealthAnnotations,
  formatSourceHealthReport,
  main,
  SOURCE_HEALTH_SCHEMA,
  SOURCE_HEALTH_VERSION,
  type SourceHealthBuilders,
} from '../tools/source-health.mts';

const DAY_MS = 24 * 60 * 60 * 1_000;
const daysAfterKevRelease = (days: number) => new Date(Date.parse(SOURCE_RELEASED_AT) + (days * DAY_MS));

function writer() {
  let value = '';
  return {
    stream: { write(chunk: string) { value += chunk; } },
    read: () => value,
  };
}

describe('offline source-health composition', () => {
  test('catalogue diagnostics identify integrity, clock and upstream freshness independently', async () => {
    const baseline = await browserCatalogueHealth(daysAfterKevRelease(1));
    const expected = {
      malformed: /digest or pinned source identity does not match/u,
      unavailable: /date is invalid or later than the evaluation clock/u,
      limited: /digest and pinned source identity match.*newest upstream revision is not checked/u,
    };
    for (const state of ['malformed', 'unavailable', 'limited'] as const) {
      const report = await buildSourceHealthReport({ now: daysAfterKevRelease(1), builders: {
        browserCatalogue: async () => ({ ...baseline, state, ageDays: state === 'unavailable' ? null : 1, itemCount: 1 }),
      } });
      const entry = report.entries.find(item => item.id === 'browser_library_catalogue')!;
      assert.match(entry.detail, expected[state]);
      assert.ok(formatSourceHealthReport(report).includes(`Scope: ${entry.limitation}`));
      if (state !== 'malformed') assert.ok(formatSourceHealthAnnotations(report).includes(entry.detail));
      assert.equal(report.networkRequests, 0);
    }
  });
  test('mixed reporting-route windows name stale and current subsets honestly', async () => {
    const report = await buildSourceHealthReport({ now: new Date('2027-03-04T00:00:00.000Z') });
    const routes = report.entries.find(item => item.id === 'platform_reporting_routes');
    assert.equal(routes?.state, 'stale');
    assert.match(routes?.detail ?? '', /7 remain within their own review windows/u);
    const earlier = await buildSourceHealthReport({ now: new Date('2026-09-04T00:00:00.000Z') });
    assert.match(earlier.entries.find(item => item.id === 'platform_reporting_routes')?.detail ?? '', /7 have a review date later than this clock/u);
    assert.equal(report.networkRequests, 0);
  });
  test('composes retained datasets and reviewed evaluations without network work', async () => {
    const report = await buildSourceHealthReport({
      now: new Date('2026-09-03T12:00:00.000Z'),
    });

    assert.equal(report.schema, SOURCE_HEALTH_SCHEMA);
    assert.equal(report.version, SOURCE_HEALTH_VERSION);
    assert.equal(report.mode, 'offline_checked_in_assets');
    assert.equal(report.networkRequests, 0);
    assert.equal(report.summary.entries, 14);
    assert.ok(report.entries.some(item => item.id === 'browser_library_catalogue'));
    assert.ok(report.entries.some(item => item.id === 'common_infrastructure'));
    const platformRoutes = report.entries.find((item) => item.id === 'platform_reporting_routes');
    assert.equal(platformRoutes?.state, 'unavailable');
    assert.equal(platformRoutes?.ageDays, null);
    assert.match(platformRoutes?.detail ?? '', /review date is later than the evaluation clock/iu);
    for (const [state, count] of Object.entries(report.summary.states)) {
      assert.equal(count, report.entries.filter((entry) => entry.state === state).length);
    }
    assert.equal(report.summary.strictFailures, report.entries.filter((entry) =>
      ['stale', 'unavailable', 'malformed'].includes(entry.state)).length);
    assert.match(report.limitations.join(' '), /corpus coverage only; it does not establish general accuracy or recall/iu);
    const technology = report.entries.find((item) => item.id === 'accuracy_technology_detection');
    assert.equal(technology?.state, 'measured');
    assert.ok(TECHNOLOGY_REVIEWED_FIXTURES.length > 0);
    assert.equal(technology?.itemCount, TECHNOLOGY_REVIEWED_FIXTURES.length);
    assert.ok(report.entries
      .filter((item) => item.kind === 'evaluation' && item.id !== 'accuracy_technology_detection')
      .every((item) => item.state === 'unproven' && item.itemCount === 0));
  });

  test('a fresh file does not hide a profile with no usable fixture mapping', async () => {
    const now = daysAfterKevRelease(1), verifiedAt = SOURCE_RELEASED_AT.slice(0, 10);
    const bytes = Buffer.from('synthetic fixture'), sha256 = createHash('sha256').update(bytes).digest('hex');
    const profile = registryCompatibilityMatrix().find(item => item.coverageState === 'fixture_verified');
    assert.ok(profile);
    // These sources are refreshed on their own dates, which must not decide this exit code.
    const otherSources: Partial<SourceHealthBuilders> = {
      browserCatalogue: async () => ({ ...await browserCatalogueHealth(now), state: 'limited' }),
      infrastructure: () => ({ ...commonInfrastructureHealth(now), state: 'current' }),
      serviceDependencies: () => ({ ...auditServiceDependencySignatures({ now: () => now }), status: 'current' }),
      registrarStanding: () => ({ state: 'current', sourceObservedAt: verifiedAt, ageDays: 1, itemCount: 1,
        detail: '1 IANA registrar IDs and 0 2026 ICANN notices passed local digest and shape checks.' }),
      platformReporting: () => ({ ...platformReportingCatalogueHealth(now), state: 'current' }),
      registrarReporting: () => ({ ...registrarReportingCatalogueHealth(now), state: 'current' }),
    };
    const strictRun = async (verificationFiles: string[]) => {
      const fixtures = await buildRegistryFixtureFreshnessReport({
        now: () => now,
        provenance: [{
          path: 'fixtures/example.mts', sourceDate: verifiedAt, verifiedAt, sha256,
          sourceUrls: ['https://source.example/'], interpretation: 'Synthetic fixture.',
        }],
        capabilities: [{ ...profile, verificationFiles }],
        readFixture: async () => bytes,
      });
      assert.equal(fixtures.summary.fileStates.current, 1);
      const output = writer();
      const code = await main(['--strict', '--json'], {
        now, builders: { ...otherSources, registryFixtures: async () => fixtures }, stdout: output.stream,
      });
      const report: Awaited<ReturnType<typeof buildSourceHealthReport>> = JSON.parse(output.read());
      const entry = report.entries.find(item => item.id === 'registry_fixtures');
      assert.ok(entry);
      assert.deepEqual([entry.sourceObservedAt, entry.ageDays, entry.itemCount], [verifiedAt, 1, 1]);
      assert.ok(entry.detail.includes(`verified ${verifiedAt}; its recorded digest sha256:${sha256} matches the file`));
      return {
        code, entry, profiles: fixtures.summary.profileStates, strictFailures: report.summary.strictFailures,
        failing: report.entries.filter(item => ['stale', 'unavailable', 'malformed'].includes(item.state)).map(item => item.id),
        others: report.entries.filter(item => item !== entry),
      };
    };

    const mapped = await strictRun(['fixtures/example.mts']);
    assert.deepEqual(mapped.failing, []);
    assert.deepEqual([mapped.code, mapped.strictFailures, mapped.entry.state, mapped.profiles.current], [0, 0, 'current', 1]);
    assert.match(mapped.entry.detail, /Fixture files: 1 current.*Profiles: 1 current.*0 unavailable/u);

    for (const verificationFiles of [[], ['fixtures/not-mapped.mts']]) {
      const unusable = await strictRun(verificationFiles);
      assert.deepEqual(unusable.failing, ['registry_fixtures']);
      assert.deepEqual([unusable.code, unusable.strictFailures, unusable.entry.state, unusable.profiles.inconclusive], [1, 1, 'unavailable', 1]);
      assert.match(unusable.entry.detail, /Fixture files: 1 current.*Profiles: 0 current.*1 unavailable/u);
      assert.deepEqual(unusable.others, mapped.others);
    }
  });

  test('the registry fixture date, age and digest always describe the one file that limits the set', async () => {
    const now = new Date('2026-07-02T00:00:00.000Z');
    type Fixture = Readonly<{ name: string; verifiedAt: string; bytes?: 'changed' | 'missing' }>;
    const recorded = (name: string) => createHash('sha256').update(name).digest('hex');
    const reading = async (fixtures: readonly Fixture[]) => {
      const report = await buildSourceHealthReport({ now, builders: { registryFixtures: () => buildRegistryFixtureFreshnessReport({
        now: () => now, maxAgeDays: 180, capabilities: [],
        provenance: fixtures.map(({ name, verifiedAt }) => ({ path: `fixtures/${name}.mts`, sourceDate: verifiedAt, verifiedAt,
          sha256: recorded(name), sourceUrls: ['https://source.example/'], interpretation: 'Synthetic fixture.' })),
        readFixture: async file => {
          const fixture = fixtures.find(item => file.endsWith(`${item.name}.mts`))!;
          if (fixture.bytes === 'missing') throw new Error('unreadable');
          return Buffer.from(fixture.bytes === 'changed' ? 'other bytes' : fixture.name);
        },
      }) } });
      return report.entries.find(item => item.id === 'registry_fixtures')!;
    };
    const older: Fixture = { name: 'older', verifiedAt: '2026-06-01' }, newer: Fixture = { name: 'newer', verifiedAt: '2026-07-01' };
    const stale: Fixture = { name: 'stale', verifiedAt: '2025-12-01' }, future: Fixture = { name: 'future', verifiedAt: '2026-07-10' };
    const cases: readonly (readonly [fixtures: readonly Fixture[], limiting: string, state: string, date: string, age: number | null, digest: RegExp])[] = [
      [[older, newer], 'older', 'current', '2026-06-01', 31, /matches the file/u],
      [[newer, stale], 'stale', 'stale', '2025-12-01', 213, /matches the file/u],
      // The file with the problem limits the set even when another file was verified earlier.
      [[stale, { ...newer, bytes: 'changed' }], 'newer', 'malformed', '2026-07-01', 1, /does not match the file/u],
      [[stale, { ...newer, bytes: 'missing' }], 'newer', 'unavailable', '2026-07-01', 1, /could not be compared/u],
      [[{ ...older, bytes: 'missing' }, { ...newer, bytes: 'changed' }], 'newer', 'malformed', '2026-07-01', 1, /does not match the file/u],
      // Equal dates and states use the path, whatever order the files are listed in.
      [[{ name: 'b', verifiedAt: '2026-06-01' }, { name: 'a', verifiedAt: '2026-06-01' }], 'a', 'current', '2026-06-01', 31, /matches the file/u],
      // A date after the clock gives no age, and never hides a file that is really out of date.
      [[newer, future], 'future', 'stale', '2026-07-10', null, /later than this clock.*matches the file/u],
      [[future, stale], 'stale', 'stale', '2025-12-01', 213, /matches the file/u],
    ];
    for (const [fixtures, limiting, state, date, age, digest] of cases) {
      for (const order of [fixtures, [...fixtures].reverse()]) {
        const entry = await reading(order), label = order.map(item => item.name).join(', ');
        assert.deepEqual([entry.state, entry.sourceObservedAt, entry.ageDays, entry.itemCount], [state, date, age, order.length], label);
        assert.ok(entry.detail.includes(`fixtures/${limiting}.mts, verified ${date}`), label);
        assert.ok(entry.detail.includes(`sha256:${recorded(limiting)}`), label);
        assert.match(entry.detail, digest, label);
      }
    }
  });

  test('keeps stale, malformed and unavailable states distinct and never replaces unavailable counts with zero', async () => {
    const now = daysAfterKevRelease(32);
    const builders: Partial<SourceHealthBuilders> = {
      sslbl: () => sslblSnapshotHealth({ snapshot: {}, now }),
      kev: () => buildCatalogStatus(now, 30),
      registryFixtures: async () => { throw new Error('/private/fixture/path is unavailable'); },
    };
    const report = await buildSourceHealthReport({ now, builders });

    assert.equal(report.entries.find((item) => item.id === 'sslbl_certificate_snapshot')?.state, 'malformed');
    assert.equal(report.entries.find((item) => item.id === 'cisa_kev_catalogue')?.state, 'stale');
    const unavailable = report.entries.find((item) => item.id === 'registry_fixtures');
    assert.equal(unavailable?.state, 'unavailable');
    assert.equal(unavailable?.itemCount, null);
    assert.equal(unavailable?.ageDays, null);
    assert.doesNotMatch(unavailable?.detail ?? '', /private|fixture\/path/u);
    assert.ok(report.summary.strictFailures >= 3);

    const formatted = formatSourceHealthReport(report);
    assert.match(formatted, /UNAVAILABLE\s+Registry compatibility fixtures/u);
    assert.match(formatted, /Items: unavailable; age: unavailable/u);
    assert.match(formatted, /Strict drill-down: npm run registry:fixtures/u);
    assert.match(formatted, /network requests: 0/u);

    const annotations = formatSourceHealthAnnotations(report);
    assert.match(annotations, /::warning title=Retained source stale%3A CISA KEV catalogue projection::/u);
    assert.match(annotations, /::warning title=Retained source unavailable%3A Registry compatibility fixtures::/u);
    assert.doesNotMatch(annotations, /SSL certificate|evaluation|UNPROVEN|LIMITED/u);
  });

  test('a failed owner points to an offline check first and labels any check that makes requests', async () => {
    const failed = () => { throw new Error('/private/owner/path is unavailable'); };
    const report = await buildSourceHealthReport({ now: daysAfterKevRelease(1), builders: {
      browserCatalogue: failed, infrastructure: failed, registrarStanding: failed, registryFixtures: failed, kev: failed,
    } });
    assert.equal(report.networkRequests, 0);
    const formatted = formatSourceHealthReport(report), annotations = formatSourceHealthAnnotations(report);
    assert.doesNotMatch(formatted + annotations, /private|owner\/path/u);
    const block = (label: string) => {
      const lines = formatted.split('\n'), start = lines.findIndex(line => line.startsWith('UNAVAILABLE') && line.endsWith(label));
      assert.ok(start >= 0, label);
      const next = lines.findIndex((line, index) => index > start && !line.startsWith('  '));
      return lines.slice(start, next).join('\n');
    };
    const live = { browser_library_catalogue: /every pinned upstream source/u, common_infrastructure: /cloud and edge ranges/u,
      registrar_standing_catalogue: /IANA registrar list.*ICANN/u };
    for (const id of [...Object.keys(live), 'registry_fixtures', 'cisa_kev_catalogue']) {
      const item = report.entries.find(value => value.id === id)!;
      assert.equal(item.state, 'unavailable', id);
      const annotation = annotations.split('\n').find(line => line.includes(item.label))!;
      for (const text of [block(item.label), annotation, item.action]) {
        const command = text.indexOf(item.strictCommand), sources = live[id as keyof typeof live];
        assert.ok(command >= 0, id);
        if (!sources) { assert.doesNotMatch(text, /live/iu, id); continue; }
        const local = /node --test (test\/[a-z-]+\.test\.mts)/u.exec(text);
        assert.ok(local && local.index < command, `${id} names its offline check first`);
        await access(new URL(`../${local[1]}`, import.meta.url));
        assert.match(text, /live check/iu, id);
        assert.match(text, sources, id);
      }
    }
  });

  test('reports predictably aged optional sources by default and reserves failure for strict mode', async () => {
    const now = daysAfterKevRelease(32);
    const builders: Partial<SourceHealthBuilders> = {
      kev: () => buildCatalogStatus(now, 30),
    };
    const human = writer();
    const strict = writer();
    const json = writer();

    assert.equal(await main([], { now, builders, stdout: human.stream }), 0);
    assert.match(human.read(), /STALE\s+CISA KEV/u);
    assert.equal(await main(['--strict'], { now, builders, stdout: strict.stream }), 1);
    assert.equal(await main(['--json'], { now, builders, stdout: json.stream }), 0);
    assert.ok(JSON.parse(json.read()).summary.strictFailures >= 1);

    const annotations = writer();
    assert.equal(await main(['--github-annotations'], {
      now,
      builders,
      stdout: annotations.stream,
    }), 0);
    assert.match(annotations.read(), /::warning title=Retained source stale%3A CISA KEV catalogue projection::/u);
    assert.doesNotMatch(annotations.read(), /Lookalike analysis|Page similarity|Technology detection/u);

    const malformed = writer();
    assert.equal(await main([], {
      now,
      builders: { sslbl: () => sslblSnapshotHealth({ snapshot: {}, now }) },
      stdout: malformed.stream,
    }), 2);
    assert.match(malformed.read(), /MALFORMED\s+Historical SSL certificate archive/u);

    const errors = writer();
    assert.equal(await main(['--strict', '--strict'], { stderr: errors.stream }), 2);
    assert.match(errors.read(), /Usage:/u);
    assert.equal(await main(['--json', '--github-annotations'], { stderr: errors.stream }), 2);
  });

  test('emits no annotation when retained datasets are current and evaluations are limited or unproven', async () => {
    const report = await buildSourceHealthReport({ now: new Date('2026-09-03T12:00:00.000Z') });
    const current = {
      ...report,
      entries: report.entries.map((entry) => entry.kind === 'retained_dataset'
        ? { ...entry, state: 'current' as const }
        : entry),
    };
    assert.equal(formatSourceHealthAnnotations(current), '');
  });
});
