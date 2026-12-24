// The canonical outer URL may have grown during intake. Compare the decoded
// parameter values as strings, without round-tripping either through URL.href.
function components(value: string) {
  if (value.length > 8192 || /[\s\\#\p{Cc}\p{Cf}\uFFFD]|%(?![\da-f]{2})/iu.test(value)) return;
  const match = /^(https:\/\/[^/?@]+)(\/[^?]*)?(\?.*)?$/iu.exec(value);
  if (!match || !URL.canParse(value)) return;
  return { origin: new URL(value).origin, parts: [match[1], match[2], match[3]] };
}

export function checkReturnUri(reference: string, link: {
  exactUrl: string; redirectOrigin: string | null; duplicateParameters: readonly string[]; ambiguousSignInFields: readonly string[];
}) {
  if (!reference) return null;
  const expected = components(reference);
  if (!expected) throw new TypeError('Use an exact HTTPS return URI without credentials, spaces or fragments.');
  const parameters = new URL(link.exactUrl).searchParams.getAll('redirect_uri');
  if (!link.redirectOrigin || parameters.length !== 1 || link.duplicateParameters.includes('redirect_uri')
    || link.ambiguousSignInFields.includes('redirect_uri')) return 'Not comparable · a single readable return URI is required.';
  const actual = components(parameters[0]!);
  if (!actual || actual.origin !== link.redirectOrigin) return 'Not comparable · the declared URI could not be checked.';
  const differences = ['scheme or authority', 'path', 'query'].filter((_, i) => expected.parts[i] !== actual.parts[i]);
  return differences.length ? 'Different: ' + differences.join(', ') : 'Exact match';
}
