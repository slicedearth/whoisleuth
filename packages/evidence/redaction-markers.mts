// Wording registries and registrars use in place of a withheld value. A match
// means the value was not published; it is never treated as the value itself.

const REDACTION_MARKERS: readonly RegExp[] = Object.freeze([
  /redacted/i,
  /data protected/i,
  /privacy protect/i,
  /not disclosed/i,
  /not published/i,
  /masked/i,
]);

export function isRedactionMarker(value: string): boolean {
  return REDACTION_MARKERS.some((pattern) => pattern.test(value));
}
