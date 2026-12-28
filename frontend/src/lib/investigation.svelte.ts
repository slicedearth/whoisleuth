import {
  captureConsoleReferenceScope,
  type LookupWorkflowState,
} from './console-workflow-state.ts';

export type Observation = {
  subject: string;
  field: string;
  value: string;
  source: string;
  time: string | null;
  note: string;
  tool: 'Lookup' | 'Bulk' | 'Discover' | 'Monitor' | 'Case';
  target?: string;
};
export type Place = { section: string; label: string; href: string; y: number };

export type DeskPage =
  | 'Work'
  | 'Collected'
  | 'Compare'
  | 'Find'
  | 'Notes'
  | 'Trail'
  | 'Brief'
  | 'Inspect'
  | 'Exceptions'
  | 'Selection';
export type Reading = Observation & { id: string; state: string; limited: boolean; href: string };
export type Report = {
  subject: string;
  id: string;
  depth: string;
  facts: Reading[];
  issues?: Reading[];
  coverage: Record<string, string>;
  time: string | null;
};
export type PinnedLookup = Report & { state: LookupWorkflowState };
export type Reader = {
  report: Report;
  capture: () => LookupWorkflowState;
  selection: () => Reading[];
  remove: (id: string) => void;
  jump: (id: string, href: string) => void;
};
export const desk = $state({
  open: false,
  page: 'Work' as DeskPage,
  compareOrigin: null as HTMLElement | null,
  revision: 0,
  width: 374,
  shortcut: '/',
  work: [] as PinnedLookup[],
  bulk: [] as Report[],
  selected: [] as string[],
  trail: [] as { label: string; href: string; when: string; id?: string }[],
  notes: [] as Observation[],
  draft: '',
  draftSubject: '',
  kind: 'Note',
  current: null as Reader | null,
  inspect: null as Reading | null,
  resume: null as ((entry: PinnedLookup) => Promise<void>) | null,
  noteTransfer: null as { caseId: string; item: Observation } | null,
  highlight: null as { caseId: string; pinId: string; value: string } | null,
  brief: [] as Observation[],
  lookupId: '',
});
export function panel(page: DeskPage, focus = true, compareOrigin: HTMLElement | null = null) {
  if (!syncStudy()) return;
  desk.compareOrigin = compareOrigin;
  desk.page = page;
  desk.open = true;
  if (focus) desk.revision++;
}
export function trace(label: string, href: string, id?: string) {
  if (!syncStudy() || !href.startsWith('/') || href.startsWith('//')) return;
  const last = desk.trail.at(-1);
  if (last?.label === label && last.href === href && last.id === id) return;
  desk.trail = [
    ...desk.trail.slice(-39),
    { label: label.slice(0, 360), href, when: new Date().toISOString(), ...(id ? { id } : {}) },
  ];
}
export function pinCurrent(reader: Reader) {
  if (!syncStudy()) return;
  const entry = desk.work.find((r) => r.id === reader.report.id);
  if (entry) {
    entry.state = reader.capture();
    return entry;
  }
  if (desk.work.length >= 6) {
    notify('Working set full. Remove a result first.');
    return;
  }
  const state = reader.capture();
  if (
    !state.result ||
    state.completedIncidentUrl ||
    /[?#]/.test(state.query) ||
    state.query.length > 512
  ) {
    notify('Only completed host, IP and ASN results can be kept here.');
    return;
  }
  const kept = { ...reader.report, state };
  desk.work.push(kept);
  if (desk.selected.length < 4 && !desk.selected.includes(kept.id)) desk.selected.push(kept.id);
  trace('Kept ' + kept.subject, '/lookup', kept.id);
  return kept;
}
export function rememberReading(reader: Reader) {
  const existing = desk.work.find((r) => r.id === reader.report.id);
  if (!existing || !syncStudy()) return;
  const reading = reader.capture().reading;
  if (reading) existing.state = { ...existing.state, reading };
}
export function addBrief(o: Observation) {
  if (!syncStudy()) return;
  if (desk.brief.some((r) => sameValue(o, r))) return notify('Already in brief');
  if (desk.brief.length >= 24) return notify('Remove an entry before adding another.');
  desk.brief.push({ ...o });
  notify('Added to brief');
}
const identities = new WeakMap<object, string>();
let serial = 0;
export function lookupIdentity(value: object) {
  let id = identities.get(value);
  if (!id) identities.set(value, (id = 'L' + ++serial));
  return id;
}
export function inspect(item: Reading) {
  desk.inspect = item;
  panel('Inspect');
}
export function observationText(item: Observation) {
  return [
    item.subject + ' · ' + item.field,
    item.value,
    item.source + ' · ' + (item.time || 'Time unknown'),
    item.note,
  ]
    .filter(Boolean)
    .join('\n');
}
export function relativeDate(iso: string | null | undefined, now = Date.now()) {
  if (!iso || !iso.includes('T')) return '';
  const d = (Date.parse(iso) - now) / 86400000;
  if (!Number.isFinite(d)) return '';
  if (Math.abs(d) < 1) return d > 0 ? 'in <1 day' : '<1 day ago';
  return new Intl.RelativeTimeFormat('en-AU').format(Math.trunc(d), 'day');
}
export const trayLimit = 24;
export const study = $state({
  tray: [] as Observation[],
  places: [] as Place[],
  wrap: false,
  favourite: '',
  notice: '',
});
let scope: ReturnType<typeof captureConsoleReferenceScope> | undefined;
let timer: ReturnType<typeof setTimeout> | undefined;

export function resetStudy() {
  clearTimeout(timer);
  Object.assign(desk, {
    open: false,
    compareOrigin: null,
    work: [],
    bulk: [],
    selected: [],
    trail: [],
    notes: [],
    draft: '',
    draftSubject: '',
    current: null,
    inspect: null,
    noteTransfer: null,
    highlight: null,
    brief: [],
    lookupId: '',
  });
  study.places = [];
  study.tray = [];
  study.notice = '';
  study.favourite = '';
  scope = undefined;
}
export function syncStudy() {
  const next = captureConsoleReferenceScope();
  if (scope && (scope.workspaceId !== next.workspaceId || scope.generation !== next.generation))
    resetStudy();
  scope = next;
  return !!scope.workspaceId;
}
export function rememberPlace(place: Place) {
  if (!syncStudy()) return;
  study.places = [place, ...study.places.filter((p) => p.href !== place.href)].slice(0, 4);
}
export function notify(message: string, duration = 3200) {
  study.notice = message;
  clearTimeout(timer);
  timer = setTimeout(() => (study.notice = ''), duration);
}
export function sameValue(a: Observation, b: Observation) {
  return (
    a.tool === b.tool &&
    a.subject === b.subject &&
    a.field === b.field &&
    a.value === b.value &&
    a.source === b.source &&
    a.time === b.time &&
    a.note === b.note
  );
}
export function collect(item: Observation) {
  if (!syncStudy()) return notify('Select a workspace first.');
  if (study.tray.some((other) => sameValue(item, other))) return notify('Already in this tray');
  if (study.tray.length >= trayLimit) return notify('Tray full. Remove a value first.');
  if ([item.value, item.subject, item.source, item.note].some((s) => s.length > 4096))
    return notify('Not added. The tray limit is 4,096 characters per field. Use Copy value to keep the full text.', 6500);
  study.tray.push({ ...item });
  trace('Collected ' + item.field + ' · ' + item.subject, location.pathname);
  notify('Added to investigation tray');
}

export async function copyValue(text: string) {
  try {
    await navigator.clipboard.writeText(text);
    return 'Value copied';
  } catch {
    return 'Copy unavailable. Select the value to copy it manually.';
  }
}

// Re-apply the reading position while deferred sections settle, never after
// the analyst has started to interact with the page.
export function restorePosition(y: number, container: HTMLElement | null) {
  if (!container) return;
  const events = ['pointerdown', 'wheel', 'touchstart', 'keydown', 'popstate'];
  const observer = new ResizeObserver(position);
  function position() {
    if (container?.isConnected) window.scrollTo({ top: y, behavior: 'instant' });
    else stop();
  }
  const frame = requestAnimationFrame(position);
  const timeout = setTimeout(stop, 900);
  function stop() {
    cancelAnimationFrame(frame);
    clearTimeout(timeout);
    observer.disconnect();
    for (const event of events) window.removeEventListener(event, stop);
  }
  observer.observe(container);
  for (const event of events) window.addEventListener(event, stop, { passive: true });
  return stop;
}
