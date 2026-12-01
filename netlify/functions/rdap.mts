import { fetchRdapRecord } from '../../lib/rdap.mts';
import { prepareRdapHttpOperation } from '../../lib/rdap-http-operation.mts';
import { operationBudgetTargetFor } from '../../lib/operation-budget.mts';
import { guardNetlifyNetworkRequest, withNetlifyOperationBudget } from '../../lib/netlify-network-guard.mts';
import { json, withNetlifyApiErrorBoundary } from '../../lib/http.mts';
import type { NetlifyFunctionHandler } from '../../lib/netlify-function-types.mts';

type RdapHandlerDependencies = Readonly<{
  fetchRdapRecord: typeof fetchRdapRecord;
}>;

async function handleRdap(
  event: Parameters<NetlifyFunctionHandler>[0],
  dependencies: RdapHandlerDependencies = { fetchRdapRecord },
): ReturnType<NetlifyFunctionHandler> {
  const guard = guardNetlifyNetworkRequest(event, 'rdap', ['GET']);
  if (guard.response) return guard.response;

  const prepared = prepareRdapHttpOperation(event.queryStringParameters?.q || '');
  if (!prepared.ok) return json(prepared.status, prepared.body);
  return withNetlifyOperationBudget(guard.sessionKey, operationBudgetTargetFor('rdap'), async () => {
    const reply = prepared.response(await prepared.collect(dependencies.fetchRdapRecord));
    return json(reply.status, reply.body);
  });
}

function createRdapHandler(
  dependencies: RdapHandlerDependencies = { fetchRdapRecord },
): NetlifyFunctionHandler {
  return withNetlifyApiErrorBoundary(
    (request) => handleRdap(request, dependencies),
  );
}

const handler = createRdapHandler();

export { createRdapHandler, handler };
export type { RdapHandlerDependencies };
