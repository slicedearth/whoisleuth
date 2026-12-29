export const CRITICAL_MUTATION_MANIFEST_VERSION = 1;
export const MAX_CRITICAL_MUTATION_TEXT_BYTES = 2_048;
export const MAX_CRITICAL_MUTATION_TIMEOUT_MS = 30_000;
export const MAX_CRITICAL_MUTATION_OUTPUT_BYTES = 64 * 1024;

export type CriticalMutant = Readonly<{
  id: string;
  area:
    | 'authority_availability'
    | 'schema_refusal'
    | 'privacy_projection'
    | 'missing_evidence_scoring'
    | 'unreviewed_evidence_scoring'
    | 'public_address_enforcement'
    | 'artifact_structure_integrity'
    | 'local_mutation_outcome'
    | 'case_durable_round_trip'
    | 'evidence_completeness'
    | 'protocol_null_mx'
    | 'observation_time_order'
    | 'comparison_source_qualification'
    | 'private_import_fields'
    | 'replay_source_qualification'
    | 'client_deadline_bound'
    | 'retained_fixture_freshness'
    | 'retired_contract_refusal'
    | 'verification_inventory_identity'
    | 'verification_run_integrity'
    | 'monitor_publisher_comparison'
    | 'monitor_answer_completeness'
    | 'monitor_receipt_time'
    | 'monitor_member_order'
    | 'monitor_history_continuity'
    | 'monitor_score_model'
    | 'monitor_unanswered_field'
    | 'case_contact_first_answer'
    | 'case_decision_order'
    | 'publication_time_bound'
    | 'contact_role'
    | 'dns_absence_contradiction';
  search: string;
  replacement: string;
  focusedTests: readonly string[];
  timeoutMs: number;
}>;

export function assertUniqueCriticalMutationPattern(source: string, search: string, label = 'Critical mutation'): void {
  const offset = search ? source.indexOf(search) : -1;
  if (offset < 0 || source.indexOf(search, offset + 1) !== -1) {
    throw new TypeError(`${label} must match one unique source pattern.`);
  }
}

/** Follow the statement through production-module extraction, not a stored file
 * location. The loader still requires exactly one application in the test run. */
export function isCriticalMutationSource(relativePath: string): boolean {
  return /^(?:lib|packages|cli|tools|frontend\/src)\/(?:[A-Za-z0-9_-][A-Za-z0-9._-]*\/)*[A-Za-z0-9_-][A-Za-z0-9._-]*\.(?:mts|ts)$/u.test(relativePath)
    && !/\.(?:test|spec)\.(?:mts|ts)$/u.test(relativePath);
}

export const CRITICAL_MUTATION_MANIFEST: readonly CriticalMutant[] = Object.freeze([
  Object.freeze({
    id: 'lookup-import-rejects-private-fields', area: 'private_import_fields',
    search: "const source = record(value, 'Lookup evidence RDAP source');",
    replacement: "const source = record(value, 'Lookup evidence RDAP source'); delete source.raw;",
    focusedTests: Object.freeze(['test/lookup-evidence-replay.test.mts']), timeoutMs: 20_000,
  }),
  Object.freeze({
    id: 'replay-requires-admitted-source-state', area: 'replay_source_qualification',
    search: 'if (!COMPLETE_STATES.has(state)) {',
    replacement: 'if (false) {',
    focusedTests: Object.freeze(['test/evidence-eligibility-matrix.test.mts', 'test/lookup-evidence-replay-diff.test.mts']), timeoutMs: 20_000,
  }),
  Object.freeze({
    id: 'injected-client-deadline-remains-bounded', area: 'client_deadline_bound',
    search: 'Math.min(LOOKUP_CLIENT_TIMEOUT_MS, Math.max(1, Math.round(Number(options.timeoutMs))))',
    replacement: 'Math.max(1, Math.round(Number(options.timeoutMs)))',
    focusedTests: Object.freeze(['test/lookup-request.test.mts']), timeoutMs: 20_000,
  }),
  Object.freeze({
    id: 'retained-fixture-age-affects-health', area: 'retained_fixture_freshness',
    search: 'ageDays < 0 || ageDays > maxAgeDays', replacement: 'false',
    focusedTests: Object.freeze(['test/registry-fixture-tooling.test.mts']), timeoutMs: 20_000,
  }),
  Object.freeze({
    id: 'retired-contract-cannot-be-read-or-written', area: 'retired_contract_refusal',
    search: '|| contract.readable\n        || contract.emitted\n        || !contract.exactKeys', replacement: '|| !contract.exactKeys',
    focusedTests: Object.freeze(['test/schema-lifecycle-variants.test.mts']), timeoutMs: 20_000,
  }),
  Object.freeze({
    id: 'timing-profile-rejects-unknown-tests', area: 'verification_inventory_identity',
    search: 'if (missing.length || unknown.length)', replacement: 'if (missing.length)',
    focusedTests: Object.freeze(['test/verification-timing-profile.test.mts']), timeoutMs: 20_000,
  }),
  Object.freeze({
    id: 'browser-run-requires-no-setup-errors', area: 'verification_run_integrity',
    search: '    && !summary.truncated && !summary.runErrors.length;', replacement: '    && !summary.truncated;',
    focusedTests: Object.freeze(['test/playwright-results-summary.test.mts']), timeoutMs: 20_000,
  }),
  Object.freeze({
    id: 'authority-dns-delegation-required',
    area: 'authority_availability',
    search: 'if (!rdapFound && !hasWhoisRegistrationData && !dnsDelegated) {',
    replacement: 'if (!rdapFound && !hasWhoisRegistrationData) {',
    focusedTests: Object.freeze(['test/availability-dns.test.mts']),
    timeoutMs: 20_000,
  }),
  Object.freeze({
    id: 'schema-future-version-descriptor-refusal',
    area: 'schema_refusal',
    search: '          : contract.futureVersionBehaviour !== descriptor.futureVersionBehavior)\n',
    replacement: '          : false)\n',
    focusedTests: Object.freeze(['test/schema-lifecycle-variants.test.mts']),
    timeoutMs: 20_000,
  }),
  Object.freeze({
    id: 'privacy-notes-require-opt-in',
    area: 'privacy_projection',
    search: '  const includeNotes = options.includeNotes === true;',
    replacement: '  const includeNotes = true;',
    focusedTests: Object.freeze(['test/case-report.test.mts']),
    timeoutMs: 20_000,
  }),
  Object.freeze({
    id: 'scoring-missing-coverage-stays-unknown',
    area: 'missing_evidence_scoring',
    search: "  if (!coverage.length || depth === 'unknown') state = 'unknown';",
    replacement: "  if (depth === 'unknown') state = 'unknown';",
    focusedTests: Object.freeze(['test/scoring.test.mts']),
    timeoutMs: 20_000,
  }),
  Object.freeze({
    id: 'scoring-unreviewed-page-match-remains-neutral',
    area: 'unreviewed_evidence_scoring',
    search: '  includePageBaselineMatch: false,',
    replacement: '  includePageBaselineMatch: true,',
    focusedTests: Object.freeze(['test/scoring.test.mts']),
    timeoutMs: 20_000,
  }),
  Object.freeze({
    id: 'ssrf-unrecognised-literal-fails-closed',
    area: 'public_address_enforcement',
    search: '  return true; // not a recognizable IP literal - fail closed',
    replacement: '  return false; // mutant must be killed by fail-closed regression coverage',
    focusedTests: Object.freeze(['test/safe-fetch.test.mts']),
    timeoutMs: 20_000,
  }),
  Object.freeze({
    id: 'artifact-projection-count-matches-items',
    area: 'artifact_structure_integrity',
    search: '  if (displayed > total || omitted !== total - displayed || items.length !== displayed) fail(label);',
    replacement: '  if (displayed > total || omitted !== total - displayed) fail(label);',
    focusedTests: Object.freeze(['test/artifact-verify.test.mts']),
    timeoutMs: 20_000,
  }),
  Object.freeze({
    id: 'local-mutation-draft-requires-commit',
    area: 'local_mutation_outcome',
    search: "  return outcome === 'committed';",
    replacement: '  return true;',
    focusedTests: Object.freeze(['test/local-mutation-outcome.test.mts']),
    timeoutMs: 20_000,
  }),
  Object.freeze({
    id: 'case-durable-store-keeps-notes',
    area: 'case_durable_round_trip',
    search: "cases: cases.map(record => projectCase(record, 'durable'))",
    replacement: "cases: cases.map(record => projectCase({ ...record, notes: [] }, 'durable'))",
    focusedTests: Object.freeze(['test/model-contract-properties.test.mts']),
    timeoutMs: 20_000,
  }),
  Object.freeze({
    id: 'domain-change-requires-complete-evidence',
    area: 'evidence_completeness',
    search: "    if (beforeEvidence.state !== 'complete' || afterEvidence.state !== 'complete') {",
    replacement: "    if (beforeEvidence.state !== 'complete' && afterEvidence.state !== 'complete') {",
    focusedTests: Object.freeze(['test/domain-change-packet.test.mts']),
    timeoutMs: 20_000,
  }),
  Object.freeze({
    id: 'null-mx-requires-zero-preference',
    area: 'protocol_null_mx',
    search: "    if (exchangeToken === '.' && preference !== 0) throw new TypeError('A Null MX exchange must use preference 0.');",
    replacement: "    if (false) throw new TypeError('A Null MX exchange must use preference 0.');",
    focusedTests: Object.freeze(['test/zone-intent-review.test.mts']),
    timeoutMs: 20_000,
  }),
  Object.freeze({
    id: 'observation-cannot-follow-review',
    area: 'observation_time_order',
    search: '  if (Date.parse(observedAt) > Date.parse(reviewedAt)) {',
    replacement: '  if (false) {',
    focusedTests: Object.freeze(['test/technology-fixture-review.test.mts']),
    timeoutMs: 20_000,
  }),
  Object.freeze({
    id: 'comparison-requires-complete-sources',
    area: 'comparison_source_qualification',
    search: '  if (!completeBulkSourceState(earlierState) || !completeBulkSourceState(laterState)) {',
    replacement: '  if (false) {',
    focusedTests: Object.freeze(['test/comparison-ledger.test.mts']),
    timeoutMs: 20_000,
  }),
  Object.freeze({
    id: 'monitor-registrar-compares-one-publisher',
    area: 'monitor_publisher_comparison',
    search: '  if (registrationFieldSource(recorded, field) === source) return recorded;',
    replacement: '  if (registrationFieldSource(recorded, field)) return recorded;',
    focusedTests: Object.freeze(['test/monitor-check-sequences.test.mts']),
    timeoutMs: 20_000,
  }),
  Object.freeze({
    id: 'monitor-partial-answer-stays-unknown',
    area: 'monitor_answer_completeness',
    search: "    if (value === null || coverage && !checked && compactRegistrationState(coverage, supplier) !== 'complete') return null;",
    replacement: '    if (value === null) return null;',
    focusedTests: Object.freeze(['test/monitor-check-sequences.test.mts']),
    timeoutMs: 20_000,
  }),
  Object.freeze({
    id: 'monitor-receipt-time-is-not-an-observation',
    area: 'monitor_receipt_time',
    search: '  row ? suppliedObservationTime(row) : null;',
    replacement: '  row ? retainedCheckTime(row).observedAt : null;',
    focusedTests: Object.freeze(['test/monitor-check-sequences.test.mts']),
    timeoutMs: 20_000,
  }),
  Object.freeze({
    id: 'monitor-older-member-check-is-not-newer',
    area: 'monitor_member_order',
    search: "  if (stored !== null && supplied !== null && supplied < stored) return 'older';",
    replacement: '',
    focusedTests: Object.freeze(['test/monitor-check-sequences.test.mts']),
    timeoutMs: 20_000,
  }),
  Object.freeze({
    id: 'monitor-keeps-the-other-publisher-value',
    area: 'monitor_history_continuity',
    search: '      if (alternate && alternate.source !== primary) {',
    replacement: '      if (alternate && alternate.source === primary) {',
    focusedTests: Object.freeze(['test/monitor-check-sequences.test.mts']),
    timeoutMs: 20_000,
  }),
  Object.freeze({
    id: 'monitor-score-requires-the-same-model',
    area: 'monitor_score_model',
    search: '(riskModelVersion === undefined || previous.riskModelVersion !== riskModelVersion)',
    replacement: '(riskModelVersion === undefined)',
    focusedTests: Object.freeze(['test/monitor-check-sequences.test.mts']),
    timeoutMs: 20_000,
  }),
  Object.freeze({
    id: 'monitor-unanswered-field-confirms-nothing',
    area: 'monitor_unanswered_field',
    search: '  return row && isComparable(field, row[field], row) ? row[field] : undefined;',
    replacement: '  return row ? row[field] : undefined;',
    focusedTests: Object.freeze(['test/monitor-check-sequences.test.mts']),
    timeoutMs: 20_000,
  }),
  Object.freeze({
    id: 'case-contact-keeps-its-first-answer',
    area: 'case_contact_first_answer',
    search: '    if (alreadyRecorded) {',
    replacement: '    if (false) {',
    focusedTests: Object.freeze(['test/case-contact-sequences.test.mts']),
    timeoutMs: 20_000,
  }),
  Object.freeze({
    id: 'case-decision-follows-the-recorded-one',
    area: 'case_decision_order',
    search: '  if (Date.parse(occurredAt) < Date.parse(previous)) {',
    replacement: '  if (false) {',
    focusedTests: Object.freeze(['test/case-contact-sequences.test.mts']),
    timeoutMs: 20_000,
  }),
  Object.freeze({
    id: 'publication-cannot-follow-its-lookup',
    area: 'publication_time_bound',
    search: '  const time = registrationTime(value, boundary ?? value).observedAt;',
    replacement: '  const time = registrationTime(value, value).observedAt;',
    focusedTests: Object.freeze(['test/case-contact-sequences.test.mts']),
    timeoutMs: 20_000,
  }),
  Object.freeze({
    id: 'contact-role-follows-its-holder',
    area: 'contact_role',
    search: "contact.abuseContactOf === 'publisher' ? publisher : contact.abuseContactOf === 'registrar' ? registrar : null",
    replacement: "contact.abuseContactOf === 'publisher' ? registrar : contact.abuseContactOf === 'registrar' ? publisher : null",
    focusedTests: Object.freeze(['test/browser-case-workflows.test.mts']),
    timeoutMs: 20_000,
  }),
  Object.freeze({
    id: 'dns-records-contradict-an-absence',
    area: 'dns_absence_contradiction',
    search: "present && state === 'not_found' || !present && readDnsQueryOutcome(value) === 'records'",
    replacement: "!present && readDnsQueryOutcome(value) === 'records'",
    focusedTests: Object.freeze(['test/dns-query-outcome.test.mts']),
    timeoutMs: 20_000,
  }),
]);
