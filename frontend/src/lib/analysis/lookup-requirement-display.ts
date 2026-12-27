import type { LookupClaimRequirement } from './lookup-claim-readiness.ts';

// Plain labels for an outstanding requirement. The ledger's skipped state also
// covers disabled and not-applicable sources, so it reads "Not collected" and
// keeps the source's own reason; it stays distinct from a collection that did
// not complete and from a source with no recorded state.
export function requirementStateLabel(requirement: LookupClaimRequirement, fast = false): string {
  if (fast && requirement.mode === 'network_collection'
    && ['#evidence-dns','#evidence-tls','#evidence-http','#evidence-page'].includes(requirement.href)
    && ['unknown','skipped','not_recorded'].includes(requirement.state)) return 'Not requested in Fast';
  if (requirement.mode === 'local_review') {
    return requirement.state === 'unavailable' ? 'Source unavailable' : 'Not yet reviewed';
  }
  switch (requirement.state) {
    case 'skipped': return 'Not collected';
    case 'unavailable': return 'Did not complete';
    case 'partial': return 'Only partly completed';
    case 'unsupported': return 'Not supported for this target';
    case 'not_found': return 'No record found';
    case 'complete': return 'Complete';
    default: return 'Not recorded';
  }
}
