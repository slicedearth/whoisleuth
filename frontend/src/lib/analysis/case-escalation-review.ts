import { registryCapabilityFor } from '../../../../lib/registry-capabilities.mts';
import { canonicalRegistrableDomain, isIcannTopLevelDomain } from '../../../../packages/analysis/registrable-domain.mts';
import { registrationObjectScope } from '../../../../packages/evidence/registration-object-scope.mts';
import type { CaseHandoffCopy } from '../../../../packages/cases/case-handoff-comparison.mts';
import type { CaseRecordedDelivery } from '../../../../packages/cases/case-delivery-comparison.mts';
import { deliveryReceiptForPacket } from '../../../../packages/cases/case-packet-correction.mts';
import { sameCaseResponseObject } from '../../../../packages/cases/case-response-object.mts';
import type { CaseResponsePacket } from '../../../../packages/cases/case-response-packet-types.mts';
import { responseActionContactKind } from '../../../../packages/cases/case-response-packet-vocabulary.mts';
import type { SelectedRegistryEdition } from '../../../../packages/investigation/registry-authority-edition.mts';

const registrationRoute = (value: string) => value === 'registrar' || value === 'registry';

export function hasEscalationRoute({ action, receipt }: CaseRecordedDelivery): boolean {
  return registrationRoute(receipt.profile) || registrationRoute(responseActionContactKind(action.type));
}

/** The caller supplies an admitted, integrity- and receipt-matched copy only. */
export function caseEscalationMaterial(domain: string, { action, event, receipt }: CaseRecordedDelivery, sent: CaseHandoffCopy | null) {
  const blocked = (reason: string) => ({ state: 'blocked' as const, reason });
  const scope = registrationObjectScope(domain, receipt.target);
  if (scope?.relation !== 'apex' || canonicalRegistrableDomain(domain) !== domain || !isIcannTopLevelDomain(scope.tld)) {
    return blocked('This delivery does not establish an exact recognised registration domain for review.');
  }
  if (registryCapabilityFor(scope.tld)?.registryClass === 'country-code') {
    return blocked('This is a country-code domain. The generic-domain escalation route does not apply.');
  }
  const route = responseActionContactKind(action.type);
  if ((route !== 'registrar' && route !== 'registry') || route !== receipt.profile || receipt.recipient === '[redacted]' || action.recipient !== receipt.recipient) {
    return blocked('The recorded recipient or its registrar or registry role does not match this action.');
  }
  const object = receipt.responseObjects[0];
  if (receipt.responseObjects.length !== 1 || object?.kind !== 'domain' || object.identifier !== scope.registrableDomain) {
    return blocked('This worksheet needs a delivery scoped to this one registration domain. It cannot widen or replace the recorded objects.');
  }
  if (!sent) return { state: 'needs_packet' as const, reason: 'Choose the matching sent packet above. Without that copy, the recorded delivery remains visible but its contents cannot be reviewed here.' };

  const packet = sent.record as unknown as CaseResponsePacket;
  try {
    const issued = deliveryReceiptForPacket(packet);
    const sentAction = packet.escalationHistory.find(item => item.actionId === issued.actionId);
    if (issued.caseId !== receipt.caseId || issued.target !== receipt.target || issued.actionId !== action.id
      || issued.recipient !== receipt.recipient || issued.profile !== receipt.profile || issued.packetDigestSha256 !== receipt.packetDigestSha256
      || issued.packetVersion !== receipt.packetVersion || issued.packetGeneratedAt !== receipt.packetGeneratedAt
      || issued.responseObjects.length !== 1 || !sameCaseResponseObject(issued.responseObjects[0], object)
      || packet.recipientRoute?.kind !== route || sentAction?.type !== action.type || sentAction.recipient !== receipt.recipient) {
      return blocked('The packet does not confirm the recorded action, recipient and exact domain scope together.');
    }
  } catch {
    return blocked('This packet does not preserve the authorised action and object scope needed for this worksheet.');
  }

  if (!packet.incident.category.trim() || !packet.incident.abusiveUrls.length
    || packet.incident.abusiveUrls.some(url => canonicalRegistrableDomain(url) !== scope.registrableDomain)) {
    return blocked('The packet does not record an abuse category and exact URLs confined to this registration domain.');
  }
  const pins = packet.selectedEvidence.filter(pin => pin.observedAt && pin.source && pin.completeness === 'complete'
    && (pin.responseObject ? sameCaseResponseObject(pin.responseObject, object) : pin.observationHostname === object.identifier));
  if (!pins.length) return blocked('The packet has no complete, dated evidence pin for this exact scope. Review the original evidence before considering escalation.');
  const later = action.history.filter(item => item.applied && item.sourceClass === 'provider'
    && Date.parse(item.occurredAt) > Date.parse(event.occurredAt));
  return { state: 'review' as const, tld: scope.tld, target: scope.registrableDomain, route, category: packet.incident.category, pins, later };
}

/** File identity and classifications are reported evidence, not live authority. */
export function selectedGenericScope(tld: string, selection: SelectedRegistryEdition | null) {
  const edition = selection?.edition;
  if (!edition || edition.kind !== 'root' || selection.tld !== tld || edition.state !== 'reported') return 'unknown';
  if (edition.tldType === 'country-code') return 'country_code';
  return (edition.tldType === 'generic' || edition.tldType === 'generic-restricted') && edition.tldStatus === 'active'
    && edition.removedOn === null ? 'reported_generic' : 'unknown';
}
