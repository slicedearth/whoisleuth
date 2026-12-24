import { rdapUnavailableResponse, type fetchRdapRecord } from './rdap.mts';
import { prepareRegistrationHttpQuery } from './registration-http-query.mts';

/** The host admits the request, holds the budget and suppresses late responses. */
export function prepareRdapHttpOperation(input: string) {
  const prepared = prepareRegistrationHttpQuery(input);
  if (!prepared.ok) return prepared;
  const { classified: { type, value }, identity } = prepared;
  return {
    ok: true as const,
    collect(fetchRecord: typeof fetchRdapRecord, signal?: AbortSignal) {
      return signal ? fetchRecord(type, value, { signal }) : fetchRecord(type, value);
    },
    response(record: Awaited<ReturnType<typeof fetchRdapRecord>>) {
      return record
        ? { status: 200, body: { ...identity, ...record, generatedAt: new Date().toISOString() } }
        : { status: 404, body: rdapUnavailableResponse(type, value) };
    },
  };
}
