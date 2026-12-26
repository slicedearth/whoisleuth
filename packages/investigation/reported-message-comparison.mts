// The addresses in several selected reports, side by side. Each one keeps the file and the part or page it came from, and
// what it was there: a name shown to the reader, extracted text, a link, a destination inside a link, or a QR code.
// No address is opened, and none is described as visited.

import type { IntakeLink, MessageIntakeKind, MessageIntakeReport } from '../contracts/message-intake.mts';

export const REPORTED_MESSAGE_KINDS = ['email', 'text', 'calendar', 'qr', 'pdf', 'docx'] as const satisfies readonly MessageIntakeKind[];
export const MIN_REPORTED_FILES = 2;
export const MAX_REPORTED_HOSTS = 200;
export const MAX_REPORTED_PLACES = 24;

export const REPORTED_ROLES = ['displayed', 'text', 'link', 'embedded', 'qr'] as const;
export type ReportedRole = typeof REPORTED_ROLES[number];
const ROLE_OF: Readonly<Record<IntakeLink['source'], ReportedRole | null>> = {
  text: 'text', document_text: 'text', calendar: 'text', html_link: 'link', html_form: 'link', html_frame: 'link', document_link: 'link',
  embedded_parameter: 'embedded', qr: 'qr', document_qr: 'qr', har_request: null,
};

export interface ReportedPlace {
  /** The place of the file in the selection, from 0. */
  file: number;
  /** The part or page inside it. */
  where: string;
  /** For a displayed name, the host that its link leads to. For an embedded destination, the host of the link around it. */
  other: string | null;
}
export interface ReportedHost {
  hostname: string;
  places: Readonly<Record<ReportedRole, readonly ReportedPlace[]>>;
  omittedPlaces: number;
  /** Every selected file that holds this name. */
  files: readonly number[];
  /** How many of them remain when identical files and identical attached parts are counted once. */
  distinctReports: number;
  /** A link that shows this name leads elsewhere, or a link to this host shows another name. */
  mismatch: boolean;
}
export interface ReportedFile {
  name: string;
  kind: MessageIntakeKind;
  state: 'reviewed' | 'partial' | 'unavailable';
  /** An earlier selected file with exactly the same bytes. */
  sameAs: number | null;
  unreviewedAttachments: number;
  notes: readonly string[];
}
export interface ReportedMessageComparison { files: readonly ReportedFile[]; hosts: readonly ReportedHost[]; omittedHosts: number }
export type ReportedInput = Readonly<{ name: string; kind: MessageIntakeKind; report: MessageIntakeReport | null }>;

function placeOf(report: MessageIntakeReport, link: IntakeLink): { where: string; unit: string } {
  const whole = report.source.digestSha256, { location } = link;
  const document = location && report.documentReview?.parts.find(part => part.id === location.partId);
  if (document) {
    const label = document.kind === 'image' ? 'image' : document.kind === 'links' ? 'link' : 'text';
    // Bytes that were read from the file identify a copied part. Extracted text only identifies the file it came from.
    return { where: document.page === null ? `Document ${label}` : `Page ${document.page}, ${label}`, unit: document.identity === 'original_part_bytes' ? document.digestSha256 : whole };
  }
  const number = /^message-(\d+)$/u.exec(location?.partId ?? '')?.[1], part = number && report.messageParts.find(item => item.part === Number(number));
  if (part) return { where: part.parentPart === null ? 'Message' : `Attached part ${part.part}`, unit: part.digestSha256 };
  return { where: report.source.kind === 'qr' ? 'Image' : 'Whole file', unit: whole };
}

/** Files that hold the same copied part are one report. */
function distinctReports(units: ReadonlyMap<number, ReadonlySet<string>>): number {
  const groups: Set<string>[] = [];
  for (const own of units.values()) {
    const joined = new Set(own);
    for (let index = groups.length - 1; index >= 0; index--) if ([...groups[index]!].some(unit => joined.has(unit))) for (const unit of groups.splice(index, 1)[0]!) joined.add(unit);
    groups.push(joined);
  }
  return groups.length;
}

type HostPlaces = { places: Record<ReportedRole, ReportedPlace[]>; units: Map<number, Set<string>>; seen: Set<string>; omitted: number; mismatch: boolean };

export function compareReportedMessages(inputs: readonly ReportedInput[]): ReportedMessageComparison {
  const digests = new Map<string, number>(), hosts = new Map<string, HostPlaces>();
  const add = (hostname: string, role: ReportedRole, place: ReportedPlace, unit: string, mismatch = false) => {
    const host: HostPlaces = hosts.get(hostname) ?? { places: { displayed: [], text: [], link: [], embedded: [], qr: [] }, units: new Map(), seen: new Set(), omitted: 0, mismatch: false };
    hosts.set(hostname, host);
    host.mismatch ||= mismatch;
    host.units.set(place.file, (host.units.get(place.file) ?? new Set()).add(unit));
    const key = JSON.stringify([role, place]);
    if (host.seen.has(key)) return;
    if (host.places[role].length >= MAX_REPORTED_PLACES) { host.omitted++; return; }
    host.seen.add(key);
    host.places[role].push(place);
  };
  const files = inputs.map(({ name, kind, report }, file): ReportedFile => {
    if (!report) return { name, kind, state: 'unavailable', sameAs: null, unreviewedAttachments: 0, notes: [] };
    const sameAs = digests.get(report.source.digestSha256) ?? null;
    if (sameAs === null) digests.set(report.source.digestSha256, file);
    const byId = new Map(report.links.map(link => [link.id, link]));
    for (const link of report.links) {
      const role = ROLE_OF[link.source];
      if (!role) continue;
      const { where, unit } = placeOf(report, link), mismatch = link.displayedDestination === 'different_host';
      add(link.hostname, role, { file, where, other: role === 'embedded' ? byId.get(link.parentId ?? '')?.hostname ?? null : mismatch ? link.displayedHostname : null }, unit, mismatch);
      if (link.displayedHostname) add(link.displayedHostname, 'displayed', { file, where, other: link.hostname }, unit, mismatch);
    }
    return { name, kind, state: report.coverage.state, sameAs, unreviewedAttachments: report.coverage.unreviewedAttachments,
      notes: [...report.coverage.boundsReached, ...report.documentReview?.notes ?? []] };
  });
  const rows = [...hosts].map(([hostname, host]): ReportedHost => ({ hostname, places: host.places, omittedPlaces: host.omitted, files: [...host.units.keys()], distinctReports: distinctReports(host.units), mismatch: host.mismatch }))
    .sort((left, right) => right.distinctReports - left.distinctReports || right.files.length - left.files.length || Number(right.mismatch) - Number(left.mismatch) || left.hostname.localeCompare(right.hostname));
  return { files, hosts: rows.slice(0, MAX_REPORTED_HOSTS), omittedHosts: Math.max(0, rows.length - MAX_REPORTED_HOSTS) };
}
