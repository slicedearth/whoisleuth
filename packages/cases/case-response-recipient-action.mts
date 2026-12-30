// The rule that ties a response packet to the recipient of its Case action.

import { responseActionContactKind } from './case-response-packet-vocabulary.mts';
import type { CaseActionType } from './case-response-records.mts';
import { readCaseRouteGuidance, sameCaseRouteGuidance } from './case-route-guidance.mts';

/** Compare already shape-validated route and action records without rebuilding
 * or normalising the retained evidence. Older formats omit the review deadline. */
export function assertCaseResponseRecipientAction(
  route: Readonly<Record<string, unknown>> | null,
  actions: readonly Readonly<Record<string, unknown>>[],
  hasReviewAfter: boolean,
): void {
  if (!route) return;
  const action = actions.find(candidate => candidate.actionId === route.actionId);
  if (!action
    || route.kind !== responseActionContactKind(action.type as CaseActionType)
    || route.contact !== action.recipient
    || route.source !== (action.contactSource || 'analyst supplied')
    || route.observedAt !== action.routeObservedAt
    || (hasReviewAfter && route.reviewAfter !== action.routeReviewAfter)
    || !sameCaseRouteGuidance(readCaseRouteGuidance(route.routeGuidance), readCaseRouteGuidance(action.routeGuidance))) {
    throw new TypeError('Case-response recipient route must match its selected action.');
  }
}
