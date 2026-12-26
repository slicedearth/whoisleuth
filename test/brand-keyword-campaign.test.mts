import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { BrowserLocalDataProvider, localDataUpdateResult, type BrowserLocalDataUpdater, type LocalDataCollectionDefinition } from '../frontend/src/lib/browser-local-data.ts';
import { saveBrandKeywordCampaign } from '../frontend/src/lib/brand-profiles.ts';
import { LocalRecordConflictError } from '../frontend/src/lib/local-mutation-outcome.ts';
import {
  attributeKeywordCampaignCandidate,
  brandKeywordCampaignState,
  keywordCampaignDefaultPriority,
  keywordCampaignFeedSelection,
  keywordCampaignMatchContext,
  keywordCampaignCorpusRevision,
  matchBrandKeywordTerms,
  mergeBrandKeywordCampaigns,
  normalizeBrandKeywordCampaigns,
  normalizeBrandKeywordTerms,
  reviseBrandKeywordCampaign,
  type BrandKeywordCampaignInput,
} from '../packages/workspace/brand-keyword-campaign.mts';
import {
  BRAND_PROFILE_SCHEMA_VERSION,
  buildBrandProfileExport,
  mergeBrandProfiles,
  normalizeBrandProfile,
  normalizeBrandProfileStore,
  serializeBrandProfileStore,
} from '../packages/workspace/brand-profile-model.mts';
import { mergeCandidateObservations, reviseCandidateException, candidateMaterialFingerprint, MAX_CANDIDATE_OBSERVATIONS } from '../packages/workspace/brand-candidate-workflow.mts';
import {
  applyCandidateWatchHandoff,
  planCandidateWatchHandoff,
} from '../packages/workspace/candidate-watch-handoff.mts';
import {
  normalizeDomainFeedSelection,
  scanDomainFeed,
} from '../packages/monitoring/domain-feed.mts';
import {
  keywordCampaignDraft,
  previewKeywordCampaignDraft,
  previewKeywordCampaignHosts,
  explainKeywordCampaignMatch,
  compareKeywordCampaignCorpus,
} from '../frontend/src/lib/controllers/brand-keyword-campaign.ts';

const NOW = '2000-01-03T00:00:00.000Z',
  LATER = '2000-01-04T00:00:00.000Z',
  END = '2000-02-01T00:00:00.000Z';
const input: BrandKeywordCampaignInput = {
  id: 'launch-review',
  name: 'Example launch review',
  positiveTerms: ['launch'],
  negativeTerms: ['excluded'],
  startsAt: NOW,
  endsAt: END,
  paused: false,
  defaultPriority: 'p2',
};
const campaign = reviseBrandKeywordCampaign(null, input, null, NOW);
const profile = normalizeBrandProfile(
  {
    id: 'example-brand',
    name: 'Example Brand',
    createdAt: NOW,
    updatedAt: NOW,
    keywordCampaigns: [campaign],
  },
  { nowIso: NOW },
)!;
async function nominations(value = campaign, raw = 'launch.example\nexcluded-launch.example\n') {
  const result = await scanDomainFeed(
    (async function* () {
      yield new TextEncoder().encode(raw);
    })(),
    {
      feedId: 'nrd7',
      selection: normalizeDomainFeedSelection(
        keywordCampaignFeedSelection(value, profile.id, LATER),
      ),
      importedAt: LATER,
    },
  );
  return {
    result,
    candidate: attributeKeywordCampaignCandidate(
      result.matches[0]!.candidate,
      value,
      profile.id,
      LATER,
    ),
  };
}

test('campaign literals are bounded, normalised and literal rather than regex, token, typo or IDN expansion', () => {
  assert.deepEqual(normalizeBrandKeywordTerms(['Launch', 'launch', '.*x']), ['launch', '.*x']);
  for (const value of [
    null,
    ['ab'],
    [' term'],
    ['term\n'],
    ['a'.repeat(81)],
    Array(21).fill('launch'),
  ])
    assert.throws(() => normalizeBrandKeywordTerms(value));
  assert.equal(matchBrandKeywordTerms('prelaunch.example', ['launch']).matched, true);
  assert.equal(matchBrandKeywordTerms('launc-h.example', ['launch']).matched, false);
  assert.equal(matchBrandKeywordTerms('launch.example', ['.*x']).matched, false);
  assert.equal(matchBrandKeywordTerms('xn--r8jz45g.example', ['例え.']).matched, false);
  assert.equal(matchBrandKeywordTerms('xn--r8jz45g.example', ['r8j']).matched, true);
  assert.deepEqual(matchBrandKeywordTerms('excluded-launch.example', ['launch'], ['excluded']), {
    terms: ['launch'],
    excludedTerms: ['excluded'],
    matched: false,
  });
  assert.throws(
    () => reviseBrandKeywordCampaign(null, { ...input, positiveTerms: [] }, null, NOW),
    /positive/u,
  );
  assert.throws(
    () => reviseBrandKeywordCampaign(null, { ...input, negativeTerms: ['LAUNCH'] }, null, NOW),
    /both positive and negative/u,
  );
});

test('campaign windows use explicit clocks, include the start, exclude the end, and cannot authorise requests', () => {
  const scheduled = reviseBrandKeywordCampaign(null, { ...input, startsAt: LATER }, null, NOW);
  assert.equal(brandKeywordCampaignState(scheduled, NOW), 'scheduled');
  assert.equal(brandKeywordCampaignState(scheduled, LATER), 'active');
  assert.equal(brandKeywordCampaignState(scheduled, END), 'expired');
  assert.equal(brandKeywordCampaignState(scheduled, '1999-01-01T00:00:00Z'), 'clock_unavailable');
  assert.equal(brandKeywordCampaignState(scheduled, 'bad'), 'clock_unavailable');
  const paused = reviseBrandKeywordCampaign(scheduled, { ...scheduled, paused: true }, 1, LATER);
  assert.equal(brandKeywordCampaignState(paused, LATER), 'paused');
  for (const [value, now] of [
    [scheduled, NOW],
    [scheduled, END],
    [paused, LATER],
  ] as const)
    assert.throws(() => keywordCampaignFeedSelection(value, profile.id, now), /active campaign/u);
  assert.deepEqual(keywordCampaignFeedSelection(campaign, profile.id, NOW), {
    hosts: [],
    terms: ['launch'],
    negativeTerms: ['excluded'],
    brandProfileId: profile.id,
  });
  for (const patch of [
    { startsAt: '2000-01-01' },
    { endsAt: NOW },
    { defaultPriority: 'critical' },
  ])
    assert.throws(() =>
      reviseBrandKeywordCampaign(
        null,
        { ...input, ...patch } as BrandKeywordCampaignInput,
        null,
        NOW,
      ),
    );
});

test('edits retain immutable bounded history, reject stale editors and rollbacks, and disclose omissions', () => {
  let current = campaign;
  for (let index = 2; index <= 11; index++)
    current = reviseBrandKeywordCampaign(
      current,
      { ...current, name: `Review ${index}`, paused: index % 2 === 0 },
      current.revision,
      LATER,
    );
  assert.equal(current.revision, 11);
  assert.equal(current.history.length, 8);
  assert.equal(current.historyOmitted, 2);
  assert.deepEqual(
    current.history.map((value) => value.revision),
    [10, 9, 8, 7, 6, 5, 4, 3],
  );
  assert.equal(campaign.revision, 1);
  assert.deepEqual(campaign.history, []);
  assert.throws(() => reviseBrandKeywordCampaign(current, input, 1, LATER), /changed/u);
  assert.throws(() => reviseBrandKeywordCampaign(current, input, 11, NOW), /clock/u);
  assert.throws(
    () => reviseBrandKeywordCampaign(current, { ...input, id: 'different' }, 11, LATER),
    /changed/u,
  );
  assert.throws(
    () => normalizeBrandKeywordCampaigns([{ ...current, historyOmitted: 0 }]),
    /omissions/u,
  );
  assert.throws(
    () =>
      normalizeBrandKeywordCampaigns([{ ...current, history: Array(9).fill(current.history[0]) }]),
    /eight/u,
  );
});

test('campaign merges check conflicting equal revisions even behind newer intent and preserve older copies', () => {
  const second = reviseBrandKeywordCampaign(
    campaign,
    { ...input, defaultPriority: 'p3' },
    1,
    LATER,
  );
  assert.deepEqual(mergeBrandKeywordCampaigns([second], [campaign]), [second]);
  assert.deepEqual(mergeBrandKeywordCampaigns([campaign], [second]), [second]);
  const conflict = { ...campaign, defaultPriority: 'p1' };
  for (const entries of [
    [second, conflict],
    [conflict, second],
  ])
    assert.throws(() => normalizeBrandKeywordCampaigns(entries), /conflicting intent/u);
  assert.throws(
    () =>
      mergeBrandKeywordCampaigns([campaign], [{ ...campaign, createdAt: '2000-01-02T00:00:00Z' }]),
    /creation identity/u,
  );
  assert.throws(
    () =>
      normalizeBrandKeywordCampaigns(
        Array.from({ length: 21 }, (_, i) => ({ ...campaign, id: `campaign-${i}` })),
      ),
    /20/u,
  );
  assert.throws(
    () =>
      mergeBrandKeywordCampaigns(
        Array.from({ length: 20 }, (_, i) => ({ ...campaign, id: `campaign-${i}` })),
        [campaign],
      ),
    /no campaign was discarded/u,
  );
});

test('Brand profile round trips preserve campaigns and reject them in envelopes older than schema 11', () => {
  assert.deepEqual(JSON.parse(serializeBrandProfileStore([profile])).profiles[0].keywordCampaigns, [
    campaign,
  ]);
  assert.equal(buildBrandProfileExport([profile], NOW).version, BRAND_PROFILE_SCHEMA_VERSION);
  for (const version of [6, 7, 8, 9, 10]) {
    const legacy = {
      version,
      profiles: [{ id: profile.id, name: profile.name, createdAt: NOW, updatedAt: NOW }],
    };
    assert.deepEqual(normalizeBrandProfileStore(legacy).profiles[0]!.keywordCampaigns, []);
    assert.throws(
      () =>
        normalizeBrandProfileStore({
          ...legacy,
          profiles: [{ ...legacy.profiles[0], keywordCampaigns: [] }],
        }),
      /schema 11/u,
    );
    assert.throws(
      () =>
        mergeBrandProfiles([], {
          ...legacy,
          schema: 'whoisleuth.brand-profiles',
          profiles: [{ ...legacy.profiles[0], keywordCampaigns: [campaign] }],
        }),
      /schema 11/u,
    );
  }
  assert.throws(
    () => normalizeBrandProfileStore({ version: BRAND_PROFILE_SCHEMA_VERSION + 1, profiles: [profile] }),
    /unsupported/u,
  );
  for (const name of ['browser-brand-v10', 'portable-brand-v10']) {
    const historical = JSON.parse(
      readFileSync(new URL(`./fixtures/workspace-lifecycle/${name}.json`, import.meta.url), 'utf8'),
    );
    assert.equal(historical.version, 10);
    assert.deepEqual(normalizeBrandProfileStore(historical).profiles, []);
  }
});

test('Brand import combines exact campaign revisions independent of profile timestamps without reassigning Brand identity', () => {
  const second = reviseBrandKeywordCampaign(campaign, { ...input, paused: true }, 1, LATER);
  const incoming = { ...profile, keywordCampaigns: [second] };
  const merged = mergeBrandProfiles([profile], buildBrandProfileExport([incoming], LATER));
  assert.deepEqual(merged.profiles[0]!.keywordCampaigns, [second]);
  assert.equal(merged.updated, 1);
  assert.deepEqual(
    mergeBrandProfiles([incoming], buildBrandProfileExport([profile], LATER)).profiles[0]!
      .keywordCampaigns,
    [second],
  );
  assert.deepEqual(normalizeBrandProfileStore([incoming, profile]).profiles[0]!.keywordCampaigns, [
    second,
  ]);
  assert.deepEqual(
    normalizeBrandProfile({ ...profile, keywordCampaigns: [] }, { existing: incoming })!
      .keywordCampaigns,
    [second],
  );
  const conflicting = {
    ...profile,
    keywordCampaigns: [{ ...campaign, name: 'Conflicting intent' }],
  };
  assert.throws(
    () => mergeBrandProfiles([incoming], buildBrandProfileExport([conflicting], LATER)),
    /conflicting intent/u,
  );
  assert.throws(() => normalizeBrandProfileStore([incoming, conflicting]), /conflicting intent/u);
  assert.throws(
    () => normalizeBrandProfile(conflicting, { existing: incoming }),
    /conflicting intent/u,
  );
  assert.throws(
    () =>
      mergeBrandProfiles(
        [profile],
        buildBrandProfileExport([{ ...incoming, id: 'different-brand' }], LATER),
      ),
    /another Brand identifier/u,
  );
  assert.deepEqual(profile.keywordCampaigns, [campaign]);
});

test('local campaign attribution retains exact source edition and old default priority without rewriting nominations', async () => {
  const { result, candidate } = await nominations();
  assert.equal(result.matches.length, 1);
  assert.deepEqual(candidate.sources, result.matches[0]!.candidate.sources);
  assert.equal(candidate.sources[0]!.sourceFirstObservedAt, null);
  assert.match(candidate.matches[0]!.ruleKey, /^keyword:launch-review:1:[a-f0-9]{24}$/u);
  assert.equal(
    keywordCampaignMatchContext(candidate.matches[0]!.ruleKey, [campaign])!.revision.revision,
    1,
  );
  const second = reviseBrandKeywordCampaign(
    campaign,
    { ...input, positiveTerms: ['different'], defaultPriority: 'p4' },
    1,
    LATER,
  );
  assert.equal(keywordCampaignDefaultPriority([candidate], profile.id, [second]), 'p2');
  assert.equal(
    keywordCampaignDefaultPriority([result.matches[0]!.candidate], profile.id, [second]),
    null,
  );
  assert.equal(keywordCampaignDefaultPriority([candidate], profile.id, []), null);
  assert.equal(
    keywordCampaignMatchContext('keyword:launch-review:1:000000000000000000000000', [campaign]),
    null,
  );
  assert.throws(
    () => attributeKeywordCampaignCandidate(candidate, campaign, profile.id, END),
    /active/u,
  );
  assert.throws(
    () => attributeKeywordCampaignCandidate(candidate, second, profile.id, LATER),
    /does not qualify/u,
  );
  assert.throws(
    () =>
      attributeKeywordCampaignCandidate(
        { ...candidate, domain: 'excluded-launch.example' },
        campaign,
        profile.id,
        LATER,
      ),
    /does not qualify/u,
  );
});

test('campaign watch defaults stay drafts, preserve manual context and never create evidence or collection', async () => {
  const { candidate } = await nominations();
  const proposed = {
    name: 'Example review',
    candidates: [candidate],
    brandProfileId: profile.id,
    priority: keywordCampaignDefaultPriority([candidate], profile.id, [campaign])!,
    reason: 'Review supplied exact nomination.',
  };
  const plan = planCandidateWatchHandoff({}, proposed);
  assert.equal(plan.additionalRequests, 0);
  assert.equal(plan.collectionAuthorised, false);
  const first = applyCandidateWatchHandoff({}, { ...proposed, priority: 'p1' }, NOW);
  const next = applyCandidateWatchHandoff(first.watchlists, proposed, LATER);
  const entry = next.watchlists['Example review']!;
  assert.equal(entry.domainMetadata[0]!.contexts[0]!.priority, 'p1');
  assert.deepEqual(entry.results, []);
  assert.deepEqual(entry.baseline, []);
  assert.deepEqual(entry.history, []);
  assert.deepEqual(entry.domainMetadata[0]!.candidate!.sources, candidate.sources);
});

test('campaign source and match provenance capacity rejects rather than silently dropping attribution', async () => {
  const { candidate } = await nominations();
  const full = {
    ...candidate,
    sources: Array.from({ length: 12 }, (_, i) => ({
      ...candidate.sources[0]!,
      revision: `edition-${i}`,
    })),
  };
  assert.throws(() => mergeCandidateObservations(full, candidate), /capacity|provenance|sources/u);
  const previous = {
    ...candidate,
    matches: Array.from({ length: 20 }, (_, i) => ({
      ...candidate.matches[0]!,
      ruleKey: `earlier:${i}`,
    })),
  };
  assert.throws(
    () => mergeCandidateObservations(previous, candidate),
    /capacity|provenance|matches/u,
  );
});

test('campaign form preview is detached, uses existing exact Brand preview semantics and exposes literal limits', () => {
  const draft = keywordCampaignDraft(campaign, campaign.id, NOW);
  const reviewed = previewKeywordCampaignDraft(draft, campaign, LATER);
  draft.positive = 'different';
  assert.deepEqual(reviewed.input.positiveTerms, ['launch']);
  const rows = previewKeywordCampaignHosts(
    'launch.example\nprelaunch.example\nlaunc-h.example\nexcluded-launch.example\n例え.example',
    reviewed.campaign,
    { ...profile, officialDomains: ['launch.example'] },
    LATER,
  );
  assert.deepEqual(
    rows.map((row) => row.matched),
    [true, true, false, false, false],
  );
  assert.equal(rows[0]!.declaration?.kind, 'official');
  assert.equal(rows.at(-1)!.domain, 'xn--r8jz45g.example');
  assert.equal(rows[3]!.excludedTerms[0], 'excluded');
  assert.equal(
    previewKeywordCampaignHosts('launch.example', reviewed.campaign, profile, END)[0]!.active,
    false,
  );
  assert.throws(
    () =>
      previewKeywordCampaignHosts('https://launch.example/path', reviewed.campaign, profile, LATER),
    /valid domain/u,
  );
  assert.throws(
    () =>
      previewKeywordCampaignHosts(
        Array.from({ length: 21 }, (_, i) => `launch-${i}.example`).join('\n'),
        reviewed.campaign,
        profile,
        LATER,
      ),
    /20 example/u,
  );
  assert.throws(
    () => previewKeywordCampaignDraft({ ...draft, positive: 'x'.repeat(1621) }, campaign, LATER),
    /bounded/u,
  );
});

test('retained literal quality cases agree between campaign preview and streaming feed selection', async () => {
  const cases = JSON.parse(
    readFileSync(
      new URL('./fixtures/brand-candidate-workflow/keyword-literal-cases.json', import.meta.url),
      'utf8',
    ),
  ) as Array<{
    case: string;
    positive: string[];
    negative: string[];
    hostname: string;
    expected: boolean;
  }>;
  assert.equal(cases.length, 10);
  for (const value of cases) {
    const campaign = reviseBrandKeywordCampaign(
      null,
      { ...input, positiveTerms: value.positive, negativeTerms: value.negative },
      null,
      NOW,
    );
    const preview = previewKeywordCampaignHosts(value.hostname, campaign, profile, LATER);
    const review = await scanDomainFeed(
      (async function* () {
        yield new TextEncoder().encode(value.hostname);
      })(),
      {
        feedId: 'tif-mini',
        selection: normalizeDomainFeedSelection(
          keywordCampaignFeedSelection(campaign, profile.id, LATER),
        ),
        importedAt: LATER,
      },
    );
    assert.equal(preview[0]!.matched, value.expected, value.case);
    assert.equal(review.matches.length === 1, value.expected, value.case);
  }
});

test('non-match explanations separate missing literals, negative vetoes and the campaign window', () => {
  const intent = { ...campaign, positiveTerms: ['launch', 'release'], paused: true };
  assert.deepEqual(explainKeywordCampaignMatch('prelaunch.example', intent, LATER), {
    terms: ['launch'], excludedTerms: [], matched: true, outcome: 'matched',
    missingTerms: ['release'], state: 'paused',
  });
  assert.deepEqual(explainKeywordCampaignMatch('excluded-launch.example', intent, LATER), {
    terms: ['launch'], excludedTerms: ['excluded'], matched: false, outcome: 'vetoed',
    missingTerms: ['release'], state: 'paused',
  });
  for (const hostname of ['launc-h.example', 'xn--r8jz45g.example']) {
    const result = explainKeywordCampaignMatch(hostname, campaign, LATER);
    assert.equal(result.outcome, 'missing_positive');
    assert.deepEqual(result.missingTerms, ['launch']);
  }
  const next = reviseBrandKeywordCampaign(campaign, { ...input, positiveTerms: ['release'] }, 1, LATER);
  assert.equal(explainKeywordCampaignMatch('launch.example', next, LATER).matched, false);
  assert.equal(explainKeywordCampaignMatch('launch.example', next.history[0]!, LATER).matched, true);
});

test('campaign corpus comparison accounts for every retained candidate without rewriting nominations or reviews', async () => {
  const { candidate } = await nominations();
  const domains = ['launch.example', 'release.example', 'launch-release.example', 'unrelated.example'];
  const corpus = { ...profile, candidateObservations: domains.map(domain => ({ ...candidate, domain })),
    officialDomains: ['release.example'] };
  const original = structuredClone(corpus);
  const proposed = reviseBrandKeywordCampaign(campaign, { ...input, positiveTerms: ['release'] }, 1, LATER);
  const result = compareKeywordCampaignCorpus(corpus, campaign, proposed, LATER);
  assert.equal(result.profileId, profile.id);
  assert.equal(result.profileUpdatedAt, NOW);
  assert.equal(result.maximum, MAX_CANDIDATE_OBSERVATIONS);
  assert.equal(result.beforeRevision, 1);
  assert.equal(result.afterRevision, 2);
  assert.equal(result.beforeHistoryOmitted, 0);
  assert.equal(result.beforeMatches, 2);
  assert.equal(result.afterMatches, 2);
  assert.deepEqual(result.counts, { added: 1, removed: 1, unchanged_match: 1, unchanged_nonmatch: 1, no_baseline: 0 });
  assert.deepEqual(result.rows.map(row => [row.domain, row.change]), [
    ['launch.example', 'removed'], ['release.example', 'added'],
    ['launch-release.example', 'unchanged_match'], ['unrelated.example', 'unchanged_nonmatch'],
  ]);
  assert.equal(result.rows[1]!.declaration?.kind, 'official');
  assert.deepEqual(result.rows[0]!.sources, candidate.sources);
  result.rows[0]!.sources[0]!.gap = 'Changed only in the detached preview';
  assert.deepEqual(corpus, original);
  assert.deepEqual(corpus.candidateObservations[0]!.matches, candidate.matches);
});

test('no saved baseline remains unknown and an empty corpus is not evidence of a non-match', () => {
  const result = compareKeywordCampaignCorpus(profile, null, campaign, LATER);
  assert.equal(result.beforeRevision, null);
  assert.equal(result.beforeMatches, null);
  assert.equal(result.beforeHistoryOmitted, null);
  assert.deepEqual(result.rows, []);
  assert.deepEqual(result.counts, { added: 0, removed: 0, unchanged_match: 0, unchanged_nonmatch: 0, no_baseline: 0 });
  assert.throws(() => compareKeywordCampaignCorpus(profile, { ...campaign, id: 'another-campaign' }, campaign, LATER), /same keyword campaign/u);
  assert.throws(() => keywordCampaignCorpusRevision({ ...profile,
    candidateObservations: Array(MAX_CANDIDATE_OBSERVATIONS + 1).fill(null),
  }), /no partial comparison/u);
});

test('the complete retained corpus is compared without a hidden preview subset', async () => {
  const { candidate } = await nominations();
  const corpus = { ...profile, candidateObservations: Array.from({ length: MAX_CANDIDATE_OBSERVATIONS },
    (_, index) => ({ ...candidate, domain: `launch-${index}.example` })) };
  const result = compareKeywordCampaignCorpus(corpus, null, campaign, LATER);
  assert.equal(result.rows.length, MAX_CANDIDATE_OBSERVATIONS);
  assert.equal(result.afterMatches, MAX_CANDIDATE_OBSERVATIONS);
  assert.equal(result.counts.no_baseline, MAX_CANDIDATE_OBSERVATIONS);
  assert.equal(result.beforeMatches, null);
  assert.equal(result.rows.at(-1)!.domain, `launch-${MAX_CANDIDATE_OBSERVATIONS - 1}.example`);
});

test('earlier candidate reviews keep their exact rule, source revision, clock and purpose', async () => {
  const { candidate } = await nominations();
  const review = reviseCandidateException(null, {
    id: 'example-review', domain: candidate.domain, ruleKey: candidate.matches[0]!.ruleKey,
    purpose: 'irrelevant_match', reason: 'Unrelated use reviewed for this exact retained nomination.',
    expiresAt: END, enabled: true, reviewedAt: LATER,
    reviewedFingerprint: candidateMaterialFingerprint(candidate, profile.id, candidate.matches[0]!.ruleKey),
  }, null);
  const corpus = { ...profile, candidateObservations: [candidate], candidateExceptions: [review] };
  const next = reviseBrandKeywordCampaign(campaign, { ...input, positiveTerms: ['release'] }, 1, LATER);
  const result = compareKeywordCampaignCorpus(corpus, campaign, next, LATER);
  assert.equal(result.rows[0]!.change, 'removed');
  assert.deepEqual(result.rows[0]!.reviews, [{
    purpose: 'irrelevant_match', ruleKey: candidate.matches[0]!.ruleKey, reason: review.reason,
    revision: 1, reviewedAt: LATER, expiresAt: END, state: 'active', previousRevisions: 0, omittedRevisions: 0,
  }]);
  assert.equal(compareKeywordCampaignCorpus(corpus, campaign, next, END).rows[0]!.reviews[0]!.state, 'expired');
  const changed = { ...corpus, candidateObservations: [{ ...candidate,
    sources: [{ ...candidate.sources[0]!, revision: 'different-source-edition' }],
  }] };
  assert.equal(compareKeywordCampaignCorpus(changed, campaign, next, LATER).rows[0]!.reviews[0]!.state, 'changed');
  assert.deepEqual(corpus.candidateExceptions, [review]);
});

test('corpus identity includes retained provenance and declarations even when the profile clock is unchanged', async () => {
  const { candidate } = await nominations();
  const corpus = { ...profile, candidateObservations: [candidate] };
  const identity = keywordCampaignCorpusRevision(corpus);
  assert.equal(keywordCampaignCorpusRevision(structuredClone(corpus)), identity);
  for (const update of [
    { id: 'another-brand' }, { updatedAt: LATER }, { officialDomains: ['launch.example'] },
    { approvedPartnerDomains: ['launch.example'] }, { allowlistedDomains: ['launch.example'] },
    { candidateObservations: [{ ...candidate, sources: [{ ...candidate.sources[0]!, observedHostname: 'login.launch.example' }] }] },
  ]) assert.notEqual(keywordCampaignCorpusRevision({ ...corpus, ...update }), identity);
});

test('campaign writes check the reviewed corpus on every persistence attempt while ordinary edits preserve current context', async t => {
  for (const [name, value] of Object.entries({
    indexedDB: { open: () => assert.fail('The unit persistence boundary must not open a database.') },
    localStorage: { getItem: () => null },
  })) {
    const previous = Object.getOwnPropertyDescriptor(globalThis, name);
    Object.defineProperty(globalThis, name, { configurable: true, value });
    t.after(() => { if (previous) Object.defineProperty(globalThis, name, previous); else Reflect.deleteProperty(globalThis, name); });
  }
  let records = [structuredClone(profile)], retry: typeof records | null = null, attempts = 0, writes = 0;
  t.mock.method(BrowserLocalDataProvider.prototype, 'initialize', async () => ({ state: 'ready', migratedCollections: [] }));
  // Execute the production mutation callback against fresh snapshots, as the provider does after a conflict.
  t.mock.method(BrowserLocalDataProvider.prototype, 'update', async <T, R>(definition: LocalDataCollectionDefinition<T>, updater: BrowserLocalDataUpdater<T, R>) => {
    assert.equal(definition.id, 'brand_profiles');
    attempts++;
    let result = await updater(structuredClone(records) as T);
    if (retry) {
      records = retry; retry = null; attempts++;
      result = await updater(structuredClone(records) as T);
    }
    records = result.document as typeof records; writes++;
    return localDataUpdateResult(result, result.document);
  });
  const expected = keywordCampaignCorpusRevision(profile);
  const peer = { ...structuredClone(profile), allowlistedDomains: ['peer.example'] };
  records = [peer];
  await assert.rejects(saveBrandKeywordCampaign(profile.id, input, 1, LATER, expected), LocalRecordConflictError);
  assert.equal(writes, 0); assert.deepEqual(records, [peer]);
  records = [structuredClone(profile)]; retry = [peer]; attempts = 0;
  await assert.rejects(saveBrandKeywordCampaign(profile.id, input, 1, LATER, expected), LocalRecordConflictError);
  assert.equal(attempts, 2); assert.equal(writes, 0); assert.deepEqual(records, [peer]);
  const saved = await saveBrandKeywordCampaign(profile.id, input, 1, LATER, keywordCampaignCorpusRevision(peer));
  assert.equal(saved.revision, 2); assert.equal(writes, 1);
  assert.deepEqual(records[0]!.allowlistedDomains, peer.allowlistedDomains);
  records = [peer];
  assert.equal((await saveBrandKeywordCampaign(profile.id, input, 1, LATER)).revision, 2);
  assert.deepEqual(records[0]!.allowlistedDomains, peer.allowlistedDomains);
  await assert.rejects(saveBrandKeywordCampaign(profile.id, input, 1, LATER), /revision/u);
  assert.equal(writes, 2);
});

test('untrusted campaign arrays reject accessors, custom prototypes and lowercasing expansion before using their contents', () => {
  let invoked = false;
  const literals: string[] = [];
  Object.defineProperty(literals, '0', {
    configurable: true,
    enumerable: true,
    get() {
      invoked = true;
      return 'launch';
    },
  });
  assert.throws(() => normalizeBrandKeywordTerms(literals), /accessor/u);
  assert.equal(invoked, false);
  const malicious = Object.assign([campaign], {
    map() {
      invoked = true;
      return [];
    },
  });
  assert.throws(() => normalizeBrandKeywordCampaigns(malicious), /custom array/u);
  assert.equal(invoked, false);
  assert.throws(() => normalizeBrandKeywordTerms(['İ'.repeat(80)]), /Lowercased/u);
});
