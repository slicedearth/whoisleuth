import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import { buildCliLookupDocument, serializeCliLookupDocument } from '../cli/saved-lookup.mts';
import { buildRecheckPlan, matchRecheckQuestion, originalIdentity, recheckLookupHref, recheckPlanCommand, recheckPlanOriginals } from '../frontend/src/lib/analysis/case-recheck-plan.ts';
import { recheckPlanQuestions } from '../frontend/src/lib/analysis/case-recheck-questions.ts';
import { readRetainedRecheckFacts, type RetainedRecheckRead } from '../frontend/src/lib/analysis/case-recheck-retained-evidence.ts';
import { caseRecheckQuestionHref, caseRecheckQuestionRequest, caseWorkspaceSection } from '../frontend/src/lib/analysis/case-response-stage.ts';
import { classifyQuery } from '../lib/classify.mts';
import type { CaseAttachment } from '../packages/cases/case-attachment-model.mts';
import { caseRecheckAnswerContext } from '../packages/cases/case-recheck-model.mts';
import { createCase, recordCaseRecheckOutcome, updateCase } from '../packages/cases/case-record-operations.mts';
import type { CaseEvidencePin } from '../packages/cases/case-response-records.mts';

const BASE = '2026-08-01T00:00:00.000Z', ANSWERED = '2026-08-05T00:00:00.000Z', DUE = '2026-08-12T00:00:00.000Z', NOW = '2026-08-20T00:00:00.000Z';
type Record = ReturnType<typeof createCase>;
const change = (record: Record, patch: Parameters<typeof updateCase>[2], at = BASE) => updateCase([record], record.id, patch, at).record;

const FIELD = {
  registrar: { category: 'registration', field: 'registration.registrar', label: 'Registrar', source: 'Registry RDAP' },
  whoisRegistrar: { category: 'registration', field: 'registration.registrar', label: 'Registrar', source: 'WHOIS' },
  expires: { category: 'registration', field: 'registration.expires', label: 'Expiry date', source: 'Registry RDAP' },
  mx: { category: 'dns', field: 'dns.mx', label: 'MX hosts', source: 'DNS' },
  tls: { category: 'tls', field: 'tls.issuer', label: 'TLS issuer', source: 'TLS certificate' },
  contact: { category: 'disclosure', field: 'disclosure.security_txt_contacts', label: 'security.txt contacts', source: 'security.txt' },
} as const;
const pin = (field: keyof typeof FIELD, hostname: string, patch: Partial<CaseEvidencePin> = {}) => ({ ...FIELD[field], value: 'Earlier value', observedAt: BASE, observationHostname: hostname,
  sourceState: 'complete', completeness: 'complete', ...patch });

/** Adds one question with its baseline, and optionally the answer that made it due again. */
function ask(record: Record, statement: string, hostname: string, baseline: ReturnType<typeof pin> | null, answered = false): Record {
  let next = baseline ? change(record, { evidencePin: baseline }) : record;
  next = change(next, { assertion: { kind: 'next_step', statement, recheck: { targetHostname: hostname, baselinePinId: baseline ? next.evidencePins.at(-1)!.id : null, conditions: 'Same source' } } });
  if (!answered) return next;
  const question = next.assertions.at(-1)!;
  return change(next, { observedEffectReview: { state: 'still_observed', observedAt: ANSWERED, sourceClass: 'analyst', source: 'Analyst review', completeness: 'complete', followUpAt: DUE,
    recheck: { ...question.recheck!, questionId: question.id, question: question.statement, conditionsMatch: 'comparable' } } }, ANSWERED);
}
const shop = () => createCase({ domain: 'shop.example', source: 'manual' }, BASE);

/** A saved Lookup whose sources answered at `at`, or whose registry failed. */
function file(at: string, { domain = 'shop.example', state = 'success', time = at }: { domain?: string; state?: string; time?: string | null } = {}) {
  const result = { type: 'domain', query: domain, inputHostname: domain, registrableDomain: domain,
    rdap: state === 'success' ? { ...(time ? { fetchedAt: time } : {}), parsed: { domain, registrar: { name: 'Example Registrar' }, nameservers: ['ns1.host.example'], events: [{ action: 'expiration', date: '2030-01-01T00:00:00Z' }] } } : { error: 'timeout' },
    whois: null, diagnostics: { rdap: { status: state, ...(time ? { observedAt: time, fetchedAt: time } : {}) }, whois: { status: 'skipped' } } };
  const bytes = new TextEncoder().encode(serializeCliLookupDocument(buildCliLookupDocument(domain, classifyQuery(domain), result, NOW, 'fast')));
  return { bytes, attachment: { id: `file-${at}-${domain}-${state}-${time}`, fileName: `lookup-${at.slice(0, 10)}.json`, mediaType: 'application/json', byteLength: bytes.byteLength,
    digestSha256: `sha256:${createHash('sha256').update(bytes).digest('hex')}`, retainedAt: NOW, source: 'Analyst', observedAt: null } as unknown as CaseAttachment };
}
async function plan(records: readonly Record[], files: readonly ReturnType<typeof file>[], recollect?: ReadonlySet<string>) {
  const questions = recheckPlanQuestions(records, NOW).map(question => ({ ...question, originals: files.map(item => item.attachment) }));
  const reads = new Map<string, RetainedRecheckRead>();
  for (const item of files) reads.set(originalIdentity(item.attachment), await readRetainedRecheckFacts(new Blob([item.bytes]), item.attachment));
  const results = new Map(questions.map(question => [question.key, matchRecheckQuestion(question, reads, NOW)]));
  return { questions, results, ...buildRecheckPlan(questions, results, recollect) };
}

test('one saved file covers two questions, and each keeps its own row', async () => {
  const record = ask(ask(shop(), 'Did the registrar change?', 'shop.example', pin('registrar', 'shop.example')), 'Was it renewed?', 'shop.example', pin('expires', 'shop.example'));
  const result = await plan([record], [file('2026-08-15T00:00:00.000Z')]);
  assert.deepEqual(result.held.map(row => [row.question.statement, row.matches.map(match => [match.label, match.source, match.observedAt])]), [
    ['Did the registrar change?', [['Registrar', 'Registry RDAP', '2026-08-15T00:00:00.000Z']]],
    ['Was it renewed?', [['Expiry date', 'Registry RDAP', '2026-08-15T00:00:00.000Z']]],
  ]);
  assert.deepEqual([result.actions, result.manual], [[], []]);
  assert.equal(recheckPlanOriginals([...result.questions, ...result.questions]).length, 1, 'the same bytes are read once');
});

test('a file without a source time, for another domain or from a failed source leaves the work in the plan and says why', async () => {
  const record = ask(shop(), 'Did the registrar change?', 'shop.example', pin('registrar', 'shop.example'));
  const files = [file('2026-08-15T00:00:00.000Z', { time: null }), file('2026-08-15T00:00:00.000Z', { domain: 'other.example' }), file('2026-08-15T00:00:00.000Z', { state: 'error' }), file('2026-07-01T00:00:00.000Z')];
  for (const item of files) {
    const result = await plan([record], [item]), [question] = result.questions;
    assert.equal(result.held.length, 0, item.attachment.id);
    assert.deepEqual(result.actions.map(action => [action.mode, action.target, action.needs.length]), [['fast', 'shop.example', 1]]);
    assert.equal(result.rejected.get(question!.key)!.length, 1);
    assert.ok(result.rejected.get(question!.key)![0]!.reasons[0], item.attachment.id);
  }
});

test('a check that is due again needs an observation after its last answer, and one before the due time is marked', async () => {
  const record = ask(shop(), 'Did the registrar change?', 'shop.example', pin('registrar', 'shop.example'), true);
  assert.deepEqual(recheckPlanQuestions([record], NOW).map(question => [question.state, question.dueAt, question.answeredAt]), [['due', DUE, ANSWERED]]);
  assert.equal(recheckPlanQuestions([record], '2026-08-06T00:00:00.000Z')[0]!.state, 'later');
  const used = await plan([record], [file(ANSWERED)]);
  assert.match(used.rejected.values().next().value![0]!.reasons[0]!, /no later than the last recorded answer/u);
  assert.equal(used.actions.length, 1);
  assert.deepEqual((await plan([record], [file('2026-08-10T00:00:00.000Z'), file('2026-08-15T00:00:00.000Z')])).held[0]!.matches.map(match => [match.observedAt, match.beforeDue]),
    [['2026-08-15T00:00:00.000Z', false], ['2026-08-10T00:00:00.000Z', true]]);
});

test('a later pin counts as saved evidence only from the same source, field and host with its own time', async () => {
  const base = ask(shop(), 'Did mail move?', 'www.shop.example', pin('mx', 'www.shop.example'));
  const later = { observedAt: '2026-08-15T00:00:00.000Z' };
  assert.equal((await plan([change(base, { evidencePin: pin('mx', 'www.shop.example', later) })], [])).held.length, 1);
  for (const other of [pin('mx', 'www.shop.example', { observedAt: null }), pin('mx', 'shop.example', later), pin('mx', 'www.shop.example', { ...later, completeness: 'partial' }), pin('mx', 'www.shop.example', { ...later, source: 'Resolver' })]) {
    const result = await plan([change(base, { evidencePin: other })], []);
    assert.deepEqual([result.held.length, result.actions.length, [...result.rejected.values()].flat().length], [0, 1, 1]);
  }
});

test('an answer to earlier wording does not hide an edited question or provide its comparison time', () => {
  const original = ask(shop(), 'Did mail move?', 'shop.example', pin('mx', 'shop.example'));
  const question = original.assertions[0]!;
  const answer = recordCaseRecheckOutcome([original], original.id, {
    state: 'unavailable', observedAt: ANSWERED, completeness: 'partial', comparisonSummary: 'Could not compare the two replies.',
    source: 'Analyst review', recheck: caseRecheckAnswerContext(question, 'unknown'), observationHostname: 'shop.example',
  }, ANSWERED).record;
  const edited = change(answer, { assertionUpdate: { id: question.id, statement: 'Did the mail host change again?' } }, NOW);
  const progress = (item: Record) => recheckPlanQuestions([item], NOW).map(q => [q.state, q.answeredAt]);
  assert.deepEqual(progress(answer), [['answered', ANSWERED]]);
  assert.deepEqual(progress(edited), [['unanswered', null]]);
});

test('an incomplete baseline cannot be rescued by a later complete pin', async () => {
  for (const patch of [{ truncated: true }, { sourceState: 'timeout' }, { completeness: 'partial' }] as const) {
    const record = ask(shop(), 'Did mail move?', 'shop.example', pin('mx', 'shop.example', patch));
    const result = await plan([change(record, { evidencePin: pin('mx', 'shop.example', { observedAt: DUE }) }, DUE)], []);
    assert.deepEqual([result.held.length, result.actions.length, result.manual.length], [0, 0, 1]);
    assert.match(result.manual[0]!.reason, /complete source observation/u);
  }
});

test('one Lookup per host covers every question it could inform, across Cases, and nothing else', async () => {
  let first = ask(shop(), 'Did mail move?', 'www.shop.example', pin('mx', 'www.shop.example'));
  first = ask(first, 'Did the registrar change?', 'shop.example', pin('registrar', 'shop.example'));
  first = ask(first, 'Is a contact published?', 'www.shop.example', pin('contact', 'www.shop.example'));
  const second = ask(createCase({ domain: 'www.shop.example', source: 'manual' }, BASE), 'Was the certificate replaced?', 'www.shop.example', pin('tls', 'www.shop.example'));
  const other = ask(createCase({ domain: 'other.example', source: 'manual' }, BASE), 'Did its registrar change?', 'other.example', pin('registrar', 'other.example'));
  const whois = ask(createCase({ domain: 'third.example', source: 'manual' }, BASE), 'What does WHOIS say?', 'third.example', pin('whoisRegistrar', 'third.example'));
  const { actions } = await plan([first, second, other, whois], []);
  assert.deepEqual(actions.map(action => [action.mode, action.target, action.securityTxt, action.needs.map(need => `${need.sourceId}@${need.hostname}`)]), [
    ['deep', 'www.shop.example', true, ['dns_intelligence@www.shop.example', 'rdap@shop.example', 'security_txt@www.shop.example', 'tls_intelligence@www.shop.example']],
    ['fast', 'other.example', false, ['rdap@other.example']],
    ['deep', 'third.example', false, ['whois@third.example']],
  ]);
  assert.match(actions[2]!.needs[0]!.notes.join(' '), /Registry RDAP first/u);
  assert.equal(recheckLookupHref(actions[0]!), '/lookup?q=www.shop.example&depth=deep#query', 'two Cases, so none is chosen for the analyst');
  assert.equal(recheckLookupHref(actions[1]!), `/lookup?q=other.example&depth=fast&case=${other.id}#query`);
  assert.equal(recheckPlanCommand(actions[0]!), 'whoisleuth lookup www.shop.example --deep --plan');
});

test('questions that a Lookup cannot answer stay with the analyst, and saved evidence can be set aside', async () => {
  let record = ask(shop(), 'Is the notice still up?', 'shop.example', null);
  record = ask(record, 'Did this undated value change?', 'shop.example', pin('registrar', 'shop.example', { observedAt: null }));
  const manual = await plan([record], []);
  assert.deepEqual([manual.actions.length, manual.manual.map(row => row.reason)], [0,
    ['It has no baseline evidence, so no source can be matched to it.', 'Its baseline has no measured observation time, so a later observation cannot be shown.']]);
  const covered = ask(shop(), 'Did the registrar change?', 'shop.example', pin('registrar', 'shop.example')), saved = file('2026-08-15T00:00:00.000Z');
  const { questions } = await plan([covered], [saved]), again = await plan([covered], [saved], new Set([questions[0]!.key]));
  assert.deepEqual([again.held.length, again.actions.length], [0, 1]);
});

test('a link to a question opens Response for that Case only and carries a bounded identifier', () => {
  const url = new URL(caseRecheckQuestionHref('case-1', 'question_1'), 'https://whoisleuth.example');
  assert.equal(caseWorkspaceSection(url), 'response');
  assert.equal(caseRecheckQuestionRequest(url.hash, 'case-1'), 'question_1');
  assert.equal(caseRecheckQuestionRequest(url.hash, 'case-2'), null);
  for (const hash of ['#case-response-outcome-case-1', '#case-response-outcome-case-1:', '#case-response-outcome-case-1:<b>', `#case-response-outcome-case-1:${'a'.repeat(65)}`]) assert.equal(caseRecheckQuestionRequest(hash, 'case-1'), null, hash);
});
