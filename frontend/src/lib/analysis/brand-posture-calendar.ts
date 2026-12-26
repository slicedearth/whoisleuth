// Read-only renewal and posture calendar for one Brand Profile. It projects
// only dates and observations the profile already retains: analyst-planned
// renewal reviews, approved change windows, account-control attestation
// expiry, and each official domain's latest retained settings observation.
// It makes no request and never infers registry expiry, which the settings
// review does not collect.

import {
  currentDesiredPostureObservation,
  type BrandProfile,
  type DesiredPostureObservation,
} from './brand-profile-model.ts';

export const BRAND_POSTURE_CALENDAR_WINDOW_DAYS = 90;
const MAX_CALENDAR_EVENTS = 200;
const DAY_MS = 86_400_000;

export type BrandCalendarEventKind = 'renewal_review' | 'change_window' | 'attestation_expiry';
export type BrandCalendarEvent = Readonly<{
  id: string;
  kind: BrandCalendarEventKind;
  domain: string | null;
  at: string;
  endsAt: string | null;
  label: string;
  state: 'overdue' | 'active' | 'upcoming';
}>;

export type BrandPostureControlState = 'pass' | 'review' | 'action' | 'unavailable' | 'not_observed';
export type BrandDomainPostureRow = Readonly<{
  domain: string;
  observedAt: string | null;
  observation: 'current' | 'ambiguous' | 'none';
  controls: Readonly<Record<'registration_lock' | 'dnssec' | 'caa', BrandPostureControlState>>;
}>;

export type BrandPostureCalendar = Readonly<{
  events: readonly BrandCalendarEvent[];
  eventsTruncated: boolean;
  domains: readonly BrandDomainPostureRow[];
  windowDays: number;
}>;

const CONTROL_IDS = ['registration_lock', 'dnssec', 'caa'] as const;

function controlState(observation: DesiredPostureObservation | null, id: typeof CONTROL_IDS[number]): BrandPostureControlState {
  const check = observation?.checks.find((item) => item.id === id);
  if (!observation || !check) return 'not_observed';
  return check.status === 'pass' ? 'pass' : check.status === 'danger' ? 'action' : check.status === 'warning' ? 'review' : 'unavailable';
}

function dated(value: string | null | undefined): number | null {
  if (!value) return null;
  const time = Date.parse(value);
  return Number.isFinite(time) ? time : null;
}

export type BrandChangeWindow = Readonly<{
  key: string;
  domain: string;
  window: Readonly<{ id: string; startsAt: string; endsAt: string; summary: string }>;
  state: 'active' | 'ended' | 'upcoming';
}>;

/** Every approved change window, with those in progress first and then the most recently ended. */
export function brandChangeWindows(profile: Pick<BrandProfile, 'desiredPostureBaselines'>, now: string): readonly BrandChangeWindow[] {
  const clock = Date.parse(now), order = ['active', 'ended', 'upcoming'];
  return profile.desiredPostureBaselines.flatMap(baseline => baseline.approvedChangeWindows.flatMap((window): BrandChangeWindow[] => {
    const start = dated(window.startsAt), end = dated(window.endsAt);
    if (start === null || end === null || end < start) return [];
    return [{ key: `${baseline.domain}:${window.id}`, domain: baseline.domain, window: { id: window.id, startsAt: new Date(start).toISOString(), endsAt: new Date(end).toISOString(), summary: window.summary },
      state: end < clock ? 'ended' : start <= clock ? 'active' : 'upcoming' }];
  })).sort((left, right) => order.indexOf(left.state) - order.indexOf(right.state)
    || (left.state === 'upcoming' ? left.window.startsAt.localeCompare(right.window.startsAt) : right.window.endsAt.localeCompare(left.window.endsAt)) || left.key.localeCompare(right.key));
}

/** The tool that puts one change window beside the changes in the saved lists. */
export const brandChangeWindowHref = (key: string): string => `/brands?${new URLSearchParams({ workbench: 'planned', 'change-window': key })}`;

export function buildBrandPostureCalendar(profile: Pick<BrandProfile, 'desiredPostureBaselines' | 'protectionAttestations'> & Partial<Pick<BrandProfile, 'officialDomains'>>, now: string): BrandPostureCalendar {
  const nowMs = Date.parse(now);
  if (!Number.isFinite(nowMs)) throw new TypeError('A valid calendar clock is required.');
  const horizon = nowMs + BRAND_POSTURE_CALENDAR_WINDOW_DAYS * DAY_MS;
  const events: BrandCalendarEvent[] = [];
  const add = (event: Omit<BrandCalendarEvent, 'state'>, startMs: number, endMs: number | null) => {
    if (startMs > horizon) return;
    const state = endMs !== null
      ? (endMs < nowMs ? null : startMs <= nowMs ? 'active' : 'upcoming')
      : (startMs <= nowMs ? 'overdue' : 'upcoming');
    if (state) events.push({ ...event, state });
  };
  for (const baseline of profile.desiredPostureBaselines) {
    const review = dated(baseline.renewalReviewAt);
    if (review !== null) add({ id: `renewal_review:${baseline.domain}`, kind: 'renewal_review', domain: baseline.domain, at: new Date(review).toISOString(), endsAt: null, label: 'Planned renewal review' }, review, null);
    for (const window of baseline.approvedChangeWindows) {
      const start = dated(window.startsAt), end = dated(window.endsAt);
      if (start !== null && end !== null && end >= start) add({ id: `change_window:${baseline.domain}:${window.id}`, kind: 'change_window', domain: baseline.domain, at: new Date(start).toISOString(), endsAt: new Date(end).toISOString(), label: window.summary || 'Approved change window' }, start, end);
    }
  }
  for (const attestation of profile.protectionAttestations) {
    const expires = dated(attestation.expiresAt);
    if (expires !== null) add({ id: `attestation_expiry:${attestation.control}`, kind: 'attestation_expiry', domain: null, at: new Date(expires).toISOString(), endsAt: null, label: `Account control attestation: ${attestation.control.replaceAll('_', ' ')}` }, expires, null);
  }
  events.sort((left, right) => left.at.localeCompare(right.at) || String(left.domain).localeCompare(String(right.domain)) || left.id.localeCompare(right.id));
  // Every official domain gets a row; settings observations are retained on its expected-settings baseline.
  const baselines = new Map(profile.desiredPostureBaselines.map((baseline) => [baseline.domain, baseline]));
  const domainNames = [...new Set([...(profile.officialDomains ?? []), ...baselines.keys()])];
  const domains = domainNames.map((domain): BrandDomainPostureRow => {
    const baseline = baselines.get(domain);
    const { observation, candidates } = baseline ? currentDesiredPostureObservation(baseline) : { observation: null, candidates: [] };
    return {
      domain,
      observedAt: observation?.observedAt ?? null,
      observation: observation ? 'current' : candidates.length ? 'ambiguous' : 'none',
      controls: Object.fromEntries(CONTROL_IDS.map((id) => [id, controlState(observation, id)])) as BrandDomainPostureRow['controls'],
    };
  }).sort((left, right) => left.domain.localeCompare(right.domain));
  return Object.freeze({
    events: events.slice(0, MAX_CALENDAR_EVENTS),
    eventsTruncated: events.length > MAX_CALENDAR_EVENTS,
    domains,
    windowDays: BRAND_POSTURE_CALENDAR_WINDOW_DAYS,
  });
}
