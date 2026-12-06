import { buildWhoisChain, parseWhoisChain } from '../../lib/whois.mts';
import { prepareWhoisHttpOperation } from '../../lib/whois-http-operation.mts';
import { operationBudgetTargetFor } from '../../lib/operation-budget.mts';
import { guardNetlifyNetworkRequest, withNetlifyOperationBudget } from '../../lib/netlify-network-guard.mts';
import { json, withNetlifyApiErrorBoundary } from '../../lib/http.mts';
import type { NetlifyFunctionHandler } from '../../lib/netlify-function-types.mts';

type WhoisHandlerDependencies = Readonly<{
  buildWhoisChain: typeof buildWhoisChain;
  parseWhoisChain: typeof parseWhoisChain;
}>;

async function handleWhois(
  event: Parameters<NetlifyFunctionHandler>[0],
  dependencies: WhoisHandlerDependencies = { buildWhoisChain, parseWhoisChain },
): ReturnType<NetlifyFunctionHandler> {
  const guard = guardNetlifyNetworkRequest(event, 'whois', ['GET']);
  if (guard.response) return guard.response;

  const prepared = prepareWhoisHttpOperation(event.queryStringParameters?.q || '');
  if (!prepared.ok) return json(prepared.status, prepared.body);
  return withNetlifyOperationBudget(guard.sessionKey, operationBudgetTargetFor('whois'), async () => {
    const chain = await prepared.collect(dependencies.buildWhoisChain);
    return json(200, prepared.response(chain, dependencies.parseWhoisChain));
  });
}

function createWhoisHandler(
  dependencies: WhoisHandlerDependencies = { buildWhoisChain, parseWhoisChain },
): NetlifyFunctionHandler {
  return withNetlifyApiErrorBoundary(
    (request) => handleWhois(request, dependencies),
  );
}

const handler = createWhoisHandler();

export { createWhoisHandler, handler };
export type { WhoisHandlerDependencies };
