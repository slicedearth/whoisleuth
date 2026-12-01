import { classifyQuery } from './classify.mts';

function invalid(error: string) {
  return { ok: false as const, status: 400, body: { error } };
}

/** Registration queries share normalisation, not authority or transport. */
export function prepareRegistrationHttpQuery(input: string) {
  const query = input.trim();
  if (!query) return invalid('Missing query parameter "q"');
  let classified;
  try { classified = classifyQuery(query); }
  catch { return invalid('Invalid query'); }
  return {
    ok: true as const,
    classified,
    identity: {
      query, type: classified.type, inputHostname: classified.inputHostname, registrableDomain: classified.registrableDomain,
    },
  };
}
