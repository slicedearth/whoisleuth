import { normalizeDomain } from '../evidence/domain-name.mts';
import type { CaseRecord } from './case-record-contracts.mts';
import type { CaseResponseObject } from './case-response-object.mts';
import { caseSnapshotObservedHost, currentCaseEvidence } from './case-evidence-model.mts';
import { observedDestinationHostname, registrationObjectScope } from '../evidence/registration-object-scope.mts';
import { resolvePlatformReportingRoutes } from './platform-reporting-routes.mts';

// "Am I asking for the right thing to be removed?" A read-only comparison of one
// action's explicit object scope with the objects the Case evidences. It names
// what the request addresses, what it leaves untouched and collateral concerns
// supported by retained evidence. It does not predict a provider's decision,
// infer that a service is in use, or change the action.

export type CaseResponseScopeConcern = Readonly<{
  /**
   * mail_observed / mail_unknown / mail_conflicting describe the requested host
   * itself; child_mail_observed names a child host under a domain-wide request.
   */
  id: 'mail_observed' | 'mail_unknown' | 'mail_conflicting' | 'child_mail_observed' | 'other_hostnames';
  hostname?: string;
  hostnames?: readonly string[];
  observedAt?: string | null;
}>;

export type CaseResponseScopeReview = Readonly<{
  actionId: string;
  objects: readonly CaseResponseObject[];
  /** Incident identity, observed destination and candidate route have independent provenance. */
  targetContext: readonly CaseResponseTargetContext[];
  /** Open incident links this action does not cover, with any other action that does. */
  unaddressed: readonly Readonly<{ incidentTargetId: string; url: string; otherActionIds: readonly string[] }>[];
  /** A domain or hostname request while the evidence identifies specific links. */
  broaderThanEvidence: boolean;
  concerns: readonly CaseResponseScopeConcern[];
}>;

type CaseResponseTargetContext = Readonly<{
  id: string;
  hostname: string;
  scope: ReturnType<typeof registrationObjectScope>;
  destination: { hostname: string; observedAt: string; source: string } | null;
  registrar: { name: string; observedAt: string; source: string } | null;
  covered: boolean;
  route: ReturnType<typeof resolvePlatformReportingRoutes>;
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
  if (object.incidentTargetId !== null) return object.incidentTargetId === target.id && object.identifier === target.url;
  const host = hostOf(target.url);
  if (!host) return false;
  if (object.kind === 'hostname') return host === object.identifier;
  if (object.kind === 'domain') return host === object.identifier || host.endsWith(`.${object.identifier}`);
  return false;
}

/** The Lookup handoff must match the current exact URL and never select a broader action implicitly. */
export function caseExactResponseHandoff(record: CaseRecord, exactUrl: string) {
  const targets = (record.workflowMetadata?.incidentTargets ?? []).filter(target => target.state === 'open' && target.url === exactUrl);
  const exactActions = record.actions.filter(action => action.responseObjects?.some(object => object.incidentTargetId !== null
    && targets.some(target => covers(object, target))));
  const host = hostOf(exactUrl);
  const broaderActions = record.actions.filter(action => !exactActions.includes(action) && action.responseObjects?.some(object =>
    object.incidentTargetId === null && covers(object, { id: '', url: exactUrl })));
  return { host, retained: targets.length > 0, exactActions: exactActions.length, broaderActions: broaderActions.length } as const;
}

export function caseResponseScopeReview(record: CaseRecord, actionId: string, now = new Date()): CaseResponseScopeReview | null {
  const action = record.actions.find((item) => item.id === actionId);
  if (!action) return null;
  const objects = action.responseObjects ?? [];
  const targets = (record.workflowMetadata?.incidentTargets ?? []).filter((target) => target.state === 'open');
  const observedHost = (snapshot: CaseRecord['evidenceHistory'][number]) => caseSnapshotObservedHost(record.domain, snapshot);
  const byHost = new Map<string, ReturnType<typeof currentCaseEvidence>>();
  function latestFor(host: string) {
    const retained = byHost.get(host);
    if (retained) return retained;
    const evidence = currentCaseEvidence({ evidenceHistory: record.evidenceHistory.filter(snapshot => observedHost(snapshot) === host) });
    byHost.set(host, evidence);
    return evidence;
  }
  const currentRegistration = currentCaseEvidence(record).snapshot;
  const targetContext = targets.map(target => {
    const hostname = hostOf(target.url);
    const scope = registrationObjectScope(record.domain, hostname);
    const snapshot = latestFor(hostname).snapshot;
    const destinationHost = snapshot && observedDestinationHostname(snapshot.httpFinalOrigin);
    return {
      id: target.id, hostname, scope: scope?.relation === 'unknown' ? null : scope,
      // A snapshot was scoped to the host, not necessarily the current incident URL.
      destination: snapshot && destinationHost ? { hostname: destinationHost, observedAt: snapshot.capturedAt, source: snapshot.source } : null,
      registrar: scope?.observedHostname && currentRegistration?.registrar
        ? { name: currentRegistration.registrar, observedAt: currentRegistration.capturedAt, source: currentRegistration.source } : null,
      covered: objects.some(object => covers(object, target)),
      route: resolvePlatformReportingRoutes(target.url, record.workflowMetadata?.types ?? [], now),
    };
  });
  const coveredIds = new Set(targetContext.filter(target => target.covered).map(target => target.id));
  const unaddressed = targets.filter(target => !coveredIds.has(target.id)).map((target) => Object.freeze({
    incidentTargetId: target.id,
    url: target.url,
    otherActionIds: Object.freeze(record.actions.filter((other) => other.id !== action.id
      && (other.responseObjects ?? []).some((object) => covers(object, target))).map((other) => other.id)),
  }));
  const wide = objects.filter((object) => object.kind === 'domain' || object.kind === 'hostname');
  const concerns: CaseResponseScopeConcern[] = [];
  if (wide.length) {
    // Each snapshot observed one host; a historical snapshot without one observed the apex.
    // Without a unique latest snapshot, the candidates that could be latest decide
    // only when they agree; a true/false split disagrees, anything else is unknown.
    const mailState = (host: string) => {
      const latest = latestFor(host);
      const values = new Set((latest.snapshot ? [latest.snapshot] : latest.candidates).map((snapshot) => snapshot.hasMx));
      const observedAt = latest.snapshot?.capturedAt ?? latest.capturedAt ?? null;
      if (values.size === 1 && values.has(true)) return { state: 'observed' as const, observedAt };
      if (values.size === 1 && values.has(false)) return { state: 'absent' as const, observedAt };
      if (values.has(true) && values.has(false)) return { state: 'conflicting' as const, observedAt };
      return { state: 'unknown' as const, observedAt: latest.snapshot?.capturedAt ?? null };
    };
    // Each host is described once, even when a domain and its apex hostname are both requested.
    const described = new Set<string>();
    for (const object of wide) {
      if (described.has(object.identifier)) continue;
      described.add(object.identifier);
      const own = mailState(object.identifier);
      if (own.state === 'observed') concerns.push(Object.freeze({ id: 'mail_observed', hostname: object.identifier, observedAt: own.observedAt }));
      else if (own.state === 'conflicting') concerns.push(Object.freeze({ id: 'mail_conflicting', hostname: object.identifier, observedAt: own.observedAt }));
      else if (own.state === 'unknown') concerns.push(Object.freeze({ id: 'mail_unknown', hostname: object.identifier, observedAt: own.observedAt }));
    }
    // A domain-wide request also reaches child hosts; name each one with recorded mail.
    const hosts = [...new Set(record.evidenceHistory.map(observedHost))].sort();
    for (const child of hosts) {
      if (described.has(child) || !wide.some((object) => object.kind === 'domain' && child.endsWith(`.${object.identifier}`))) continue;
      described.add(child);
      const latest = mailState(child);
      if (latest.state === 'observed') concerns.push(Object.freeze({ id: 'child_mail_observed', hostname: child, observedAt: latest.observedAt }));
    }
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
    targetContext: Object.freeze(targetContext),
    unaddressed: Object.freeze(unaddressed),
    broaderThanEvidence: targets.some((target) => specificPage(target.url) && wide.some((object) => covers(object, target))),
    concerns: Object.freeze(concerns),
  });
}
