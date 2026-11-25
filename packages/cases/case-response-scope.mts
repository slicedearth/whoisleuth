import { normalizeDomain } from '../evidence/domain-name.mts';
import type { CaseRecord } from './case-record-contracts.mts';
import type { CaseResponseObject } from './case-response-object.mts';

// "Am I asking for the right thing to be removed?" A read-only comparison of one
// action's explicit object scope with the objects the Case evidences. It names
// what the request addresses, what it leaves untouched and collateral concerns
// supported by retained evidence. It does not predict a provider's decision,
// infer that a service is in use, or change the action.

export type CaseResponseScopeConcern = Readonly<{
  id: 'mail_observed' | 'mail_unknown' | 'other_hostnames';
  hostnames?: readonly string[];
  observedAt?: string | null;
}>;

export type CaseResponseScopeReview = Readonly<{
  actionId: string;
  objects: readonly CaseResponseObject[];
  /** Open incident links this action does not cover, with any other action that does. */
  unaddressed: readonly Readonly<{ incidentTargetId: string; url: string; otherActionIds: readonly string[] }>[];
  /** A domain or hostname request while the evidence identifies specific links. */
  broaderThanEvidence: boolean;
  concerns: readonly CaseResponseScopeConcern[];
}>;

function hostOf(value: string): string {
  return normalizeDomain(value);
}

/** A link to a particular page rather than a site root. */
function specificPage(value: string): boolean {
  try { const url = new URL(value); return url.pathname !== '/' || url.search !== ''; } catch { return false; }
}

/** Whether an explicit object covers one incident link. */
function covers(object: CaseResponseObject, target: { id: string; url: string }): boolean {
  if (object.incidentTargetId === target.id) return true;
  const host = hostOf(target.url);
  if (!host) return false;
  if (object.kind === 'hostname') return host === object.identifier;
  if (object.kind === 'domain') return host === object.identifier || host.endsWith(`.${object.identifier}`);
  return false;
}

export function caseResponseScopeReview(record: CaseRecord, actionId: string): CaseResponseScopeReview | null {
  const action = record.actions.find((item) => item.id === actionId);
  if (!action) return null;
  const objects = action.responseObjects ?? [];
  const targets = (record.workflowMetadata?.incidentTargets ?? []).filter((target) => target.state === 'open');
  const unaddressed = targets.filter((target) => !objects.some((object) => covers(object, target))).map((target) => Object.freeze({
    incidentTargetId: target.id,
    url: target.url,
    otherActionIds: Object.freeze(record.actions.filter((other) => other.id !== action.id
      && (other.responseObjects ?? []).some((object) => covers(object, target))).map((other) => other.id)),
  }));
  const wide = objects.filter((object) => object.kind === 'domain' || object.kind === 'hostname');
  const concerns: CaseResponseScopeConcern[] = [];
  if (wide.length) {
    // Mail is a concern only where a retained observation recorded it; otherwise it is unknown.
    const latest = [...record.evidenceHistory].sort((left, right) => Date.parse(right.capturedAt) - Date.parse(left.capturedAt))[0];
    if (latest?.hasMx === true) concerns.push(Object.freeze({ id: 'mail_observed', observedAt: latest.capturedAt }));
    else if (latest?.hasMx !== false) concerns.push(Object.freeze({ id: 'mail_unknown', observedAt: latest?.capturedAt ?? null }));
    const scoped = new Set(targets.map((target) => hostOf(target.url)).filter(Boolean));
    const retained = new Set([
      ...record.evidencePins.map((pin) => pin.observationHostname),
      ...record.evidenceHistory.flatMap((snapshot) => [snapshot.inputHostname, snapshot.observationHostname]),
    ].map((value) => typeof value === 'string' ? hostOf(value) : '').filter(Boolean));
    const others = [...retained].filter((host) => !scoped.has(host) && !objects.some((object) => object.identifier === host)
      && wide.some((object) => object.kind === 'domain' && host.endsWith(`.${object.identifier}`))).sort();
    if (others.length) concerns.push(Object.freeze({ id: 'other_hostnames', hostnames: Object.freeze(others.slice(0, 20)) }));
  }
  return Object.freeze({
    actionId: action.id,
    objects,
    unaddressed: Object.freeze(unaddressed),
    broaderThanEvidence: targets.some((target) => specificPage(target.url) && wide.some((object) => covers(object, target))),
    concerns: Object.freeze(concerns),
  });
}
