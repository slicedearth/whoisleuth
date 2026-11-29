import { EVIDENCE_CASE_SCHEMA, EVIDENCE_CASE_VERSION, MAX_EVIDENCE_CASES, MAX_EVIDENCE_CASE_BYTES } from '../contracts/evidence-case.mts';
import { MAX_MESSAGE_INTAKE_BYTES, MAX_MESSAGE_PARTS, type MessageIntakeReport } from '../contracts/message-intake.mts';
import { array, digest, domain, enumeration, exact, integer, iso, text } from '../evidence/artifact-structure.mts';
import { readRetainedFileReference } from '../evidence/retained-file.mts';
import { isValidAsciiDomainName } from '../contracts/domain-name.mts';
import { MAX_SELECTED_FILE_TOTAL_BYTES } from '../contracts/selected-file-limits.mts';

const ROLES = ['from', 'reply_to', 'return_path', 'dkim', 'authentication_service', 'text', 'html_link', 'html_form', 'html_frame', 'calendar', 'embedded_parameter'] as const;
export const MAX_EVIDENCE_LEADS = 32;
export const MAX_EVIDENCE_MESSAGES = 12;
function readLead(raw: unknown) {
  const obj = exact(raw, ['hostname', 'role', 'part', 'partDigestSha256'], 'Selected email lead');
  domain(obj.hostname, 'Supplied hostname'); digest(obj.partDigestSha256, 'Message part digest');
  if (!isValidAsciiDomainName(obj.hostname, { requireLowercase: true })) throw new TypeError('A hostname lead must be a canonical DNS name.');
  return { hostname: obj.hostname as string, role: enumeration(obj.role, ROLES, 'Email evidence role'),
    part: integer(obj.part, 'Message part', 1, MAX_MESSAGE_PARTS), partDigestSha256: obj.partDigestSha256 as string };
}
export type EvidenceLead = ReturnType<typeof readLead>;
function readMessage(raw: unknown) {
  const obj = exact(raw, ['sourceDigestSha256', 'byteLength', 'reviewedAt', 'coverage', 'leads'], 'Email review');
  digest(obj.sourceDigestSha256, 'Selected email digest'); iso(obj.reviewedAt, 'Email review time');
  const leads = array(obj.leads, 'Selected email leads', MAX_EVIDENCE_LEADS).map(readLead);
  if (new Set(leads.map(item => JSON.stringify(item))).size !== leads.length) throw new TypeError('Duplicate selected email lead.');
  const parts = new Map<number, string>([[1, obj.sourceDigestSha256 as string]]);
  for (const lead of leads) {
    if (parts.has(lead.part) && parts.get(lead.part) !== lead.partDigestSha256) throw new TypeError('One message part has conflicting content identities.');
    parts.set(lead.part, lead.partDigestSha256);
  }
  return { sourceDigestSha256: obj.sourceDigestSha256 as string, byteLength: integer(obj.byteLength, 'Email bytes', 1, MAX_MESSAGE_INTAKE_BYTES),
    reviewedAt: obj.reviewedAt as string, coverage: enumeration(obj.coverage, ['reviewed', 'partial'] as const, 'Email review coverage'), leads };
}
export function readEvidenceCase(raw: unknown) {
  const obj = exact(raw, ['id', 'title', 'createdAt', 'screenshot', 'messages'], 'Evidence Case');
  const id = text(obj.id, 'Case ID', 36), title = text(obj.title, 'Case title', 100);
  if (!/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/u.test(id) || title !== title.trim() || /[\p{Cf}\p{Cc}]/u.test(title)) throw new TypeError('Invalid evidence Case ID or title.');
  iso(obj.createdAt, 'Case creation time');
  const messages = array(obj.messages, 'Selected emails', MAX_EVIDENCE_MESSAGES).map(readMessage);
  if (new Set(messages.map(item => item.sourceDigestSha256)).size !== messages.length) throw new TypeError('The same email was already retained in this Case.');
  return { id, title, createdAt: obj.createdAt as string, screenshot: readRetainedFileReference(obj.screenshot), messages };
}
export type EvidenceCase = ReturnType<typeof readEvidenceCase>;
export const evidenceCaseStore = (records: EvidenceCase[] = []) => ({ schema: EVIDENCE_CASE_SCHEMA, version: EVIDENCE_CASE_VERSION, records });
export function normalizeEvidenceCases(raw: unknown) {
  const obj = exact(raw, ['schema', 'version', 'records'], 'Evidence Case store');
  if (obj.schema !== EVIDENCE_CASE_SCHEMA || obj.version !== EVIDENCE_CASE_VERSION) throw new TypeError('Unsupported evidence Case format. No records were replaced.');
  const records = array(obj.records, 'Evidence Cases', MAX_EVIDENCE_CASES).map(readEvidenceCase);
  if (new Set(records.map(item => item.id)).size !== records.length) throw new TypeError('Duplicate evidence Case ID.');
  const sizes = new Map<string, number>();
  let originalBytes = 0;
  for (const { screenshot } of records) {
    const previous = sizes.get(screenshot.digestSha256);
    if (previous !== undefined && previous !== screenshot.byteLength) throw new TypeError('Screenshot digest has conflicting lengths.');
    if (previous !== undefined) continue;
    if (screenshot.byteLength > MAX_SELECTED_FILE_TOTAL_BYTES - originalBytes) throw new TypeError('Evidence Case screenshot references exceed the combined 64-MiB budget. Export or remove a Case first.');
    originalBytes += screenshot.byteLength; sizes.set(screenshot.digestSha256, screenshot.byteLength);
  }
  const store = evidenceCaseStore(records);
  if (new TextEncoder().encode(JSON.stringify(store)).length > MAX_EVIDENCE_CASE_BYTES) throw new TypeError('Evidence Case metadata exceeds its byte budget.');
  return store;
}
export const serializeEvidenceCases = (raw: unknown) => JSON.stringify(normalizeEvidenceCases(raw));

export function evidenceCaseSummary(raw: EvidenceCase): string {
  const record = readEvidenceCase(raw);
  return [
    'Evidence-first Case: ' + record.title, 'Case ID: ' + record.id, 'Created: ' + record.createdAt, '',
    'Analyst-supplied screenshot (reference only)', record.screenshot.digestSha256 + ' · ' + record.screenshot.byteLength + ' bytes',
    'The original is not included. Its capture time, scene and origin are not independently verified.', '',
    'Reviewed email references: ' + record.messages.length,
    ...record.messages.flatMap(item => [item.sourceDigestSha256 + ' · ' + item.byteLength + ' bytes · reviewed ' + item.reviewedAt + ' · extraction ' + item.coverage,
      'Selected hostname claims: ' + item.leads.length, ...item.leads.map(lead => lead.hostname + ' · ' + lead.role + ' · message part ' + lead.part + ' · ' + lead.partDigestSha256), '']),
    'No domain is assigned. Only deliberately selected claims are shown; no selected leads does not establish their absence.',
    'No hostname lookup, sender authentication or ownership determination was performed by this Case.', '',
  ].join('\n');
}

/** Project only independently located supplied claims; never retain complete URLs or addresses. */
export function projectEvidenceEmail(report: MessageIntakeReport) {
  if (report.source.kind !== 'email') throw new TypeError('Select an email for local Case review.');
  const parts = new Map<number, string | null>([[1, report.source.digestSha256]]);
  for (const part of report.messageParts) {
    const current = parts.get(part.part);
    parts.set(part.part, current === undefined || current === part.digestSha256 ? part.digestSha256 : null);
  }
  const leads: EvidenceLead[] = [], seen = new Set<string>();
  let omitted = false;
  const add = (observedHostname: string, role: string, part: number) => {
    const hostname = observedHostname.toLowerCase().replace(/\.$/u, '');
    const partDigestSha256 = parts.get(part);
    if (!partDigestSha256 || !isValidAsciiDomainName(hostname) || !ROLES.some(value => value === role)) { omitted = true; return; }
    const item = readLead({ hostname, role, part, partDigestSha256 }), key = JSON.stringify(item);
    if (seen.has(key)) return;
    if (leads.length === MAX_EVIDENCE_LEADS) { omitted = true; return; }
    seen.add(key); leads.push(item);
  };
  for (const header of report.identities) add(header.domain, header.role, header.part);
  for (const link of report.links) {
    const match = /^message-([1-9][0-9]{0,2})$/u.exec(link.location?.partId ?? '');
    if (match) add(link.hostname, link.source, Number(match[1])); else omitted = true;
  }
  return readMessage({ sourceDigestSha256: report.source.digestSha256, byteLength: report.source.byteLength, reviewedAt: report.reviewedAt,
    coverage: omitted ? 'partial' : report.coverage.state, leads });
}
