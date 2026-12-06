import { checkDomainPosture } from '../../lib/domain-posture.mts';
import { prepareDomainPostureHttpOperation } from '../../lib/domain-posture-http-operation.mts';
import { operationBudgetTargetFor } from '../../lib/operation-budget.mts';
import { guardNetlifyNetworkRequest, withNetlifyOperationBudget } from '../../lib/netlify-network-guard.mts';
import { json, withNetlifyApiErrorBoundary } from '../../lib/http.mts';
import type { NetlifyFunctionHandler } from '../../lib/netlify-function-types.mts';

type DomainPostureHandlerDependencies = Readonly<{
  checkDomainPosture: typeof checkDomainPosture;
}>;

async function handleDomainPosture(
  event: Parameters<NetlifyFunctionHandler>[0],
  dependencies: DomainPostureHandlerDependencies = { checkDomainPosture },
): ReturnType<NetlifyFunctionHandler> {
  const guard = guardNetlifyNetworkRequest(event, 'domain_posture', ['GET']);
  if (guard.response) return guard.response;

  const prepared = prepareDomainPostureHttpOperation(event.queryStringParameters || {});
  if (!prepared.ok) return json(prepared.status, prepared.body);
  return withNetlifyOperationBudget(guard.sessionKey, operationBudgetTargetFor('domain_posture'), async () => (
    json(200, await prepared.run(dependencies.checkDomainPosture))
  ));
}

function createDomainPostureHandler(
  dependencies: DomainPostureHandlerDependencies = { checkDomainPosture },
): NetlifyFunctionHandler {
  return withNetlifyApiErrorBoundary(
    (request) => handleDomainPosture(request, dependencies),
  );
}

const handler = createDomainPostureHandler();

export { createDomainPostureHandler, handler };
export type { DomainPostureHandlerDependencies };
