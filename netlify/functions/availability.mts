import { checkDomainAvailability } from '../../lib/domain-availability.mts';
import { prepareAvailabilityHttpOperation } from '../../lib/availability-http-operation.mts';
import { operationBudgetTargetFor } from '../../lib/operation-budget.mts';
import { guardNetlifyNetworkRequest, withNetlifyOperationBudget } from '../../lib/netlify-network-guard.mts';
import { json, withNetlifyApiErrorBoundary } from '../../lib/http.mts';
import type { NetlifyFunctionHandler } from '../../lib/netlify-function-types.mts';

type AvailabilityHandlerDependencies = Readonly<{
  checkDomainAvailability: typeof checkDomainAvailability;
}>;

async function handleAvailability(
  event: Parameters<NetlifyFunctionHandler>[0],
  dependencies: AvailabilityHandlerDependencies = { checkDomainAvailability },
): ReturnType<NetlifyFunctionHandler> {
  const guard = guardNetlifyNetworkRequest(event, 'availability', ['GET']);
  if (guard.response) return guard.response;

  const queryAt = event.rawUrl?.indexOf('?') ?? -1;
  const prepared = prepareAvailabilityHttpOperation(event.queryStringParameters || {},
    event.rawQuery ?? (queryAt < 0 ? undefined : event.rawUrl?.slice(queryAt + 1)), event.multiValueQueryStringParameters);
  if (!prepared.collect) return json(prepared.status, prepared.body);
  return withNetlifyOperationBudget(guard.sessionKey, operationBudgetTargetFor('availability', { fast: prepared.fast }), async () => (
    json(200, await prepared.run(dependencies.checkDomainAvailability, { featurePolicy: guard.featurePolicy }))
  ));
}

function createAvailabilityHandler(
  dependencies: AvailabilityHandlerDependencies = { checkDomainAvailability },
): NetlifyFunctionHandler {
  return withNetlifyApiErrorBoundary(
    (request) => handleAvailability(request, dependencies),
  );
}

const handler = createAvailabilityHandler();

export { createAvailabilityHandler, handler };
export type { AvailabilityHandlerDependencies };
