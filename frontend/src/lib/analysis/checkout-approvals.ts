import { array, exact, text, HEX_DIGEST_RE } from '../../../../packages/evidence/artifact-structure.mts';
import { normalizeExplicitIsoTimestamp as timestamp } from '../../../../packages/evidence/observation.mts';
import { pageObservationOrigin } from '../../../../packages/investigation/page-behaviour.mts';
import type { CaptureManifestContext } from '../../../../packages/interchange/web-capture-import.mts';

function label(value: unknown) {
  const tag = text(value, 'checkout state or release', 64);
  if (!/^[a-z0-9_.+-]+$/iu.test(tag)) throw new TypeError('Use short release and checkout aliases.');
  return tag;
}

function origin(value: unknown) {
  const supplied = text(value,'origin',300);
  if (pageObservationOrigin(supplied) !== supplied) throw new TypeError('Supply the exact origin only.');
  return supplied;
}

export function checkScriptApprovals(raw: unknown,
  capture: Pick<CaptureManifestContext,'observedAt'|'completeness'|'finalOrigin'|'pageBehaviour'>,
  selectedRelease:string, selectedState:string) {
  const file = exact(raw,['checkoutOrigin','approvals'],'script approvals');
  const release = label(selectedRelease), state = label(selectedState);
  const when = timestamp(capture.observedAt), page = capture.pageBehaviour;
  if (!when || !page || origin(file.checkoutOrigin) !== capture.finalOrigin) {
    throw new TypeError('Check the capture date, final origin and page observation coverage.');
  }
  const approvals = array(file.approvals,'script approvals',300,1).map(value => {
    const row = exact(value,['release','state','from','until','origin','sha256'],'script approval');
    const from = timestamp(row.from), until = timestamp(row.until);
    if (!from || !until || from >= until || typeof row.sha256 !== 'string' || !HEX_DIGEST_RE.test(row.sha256)) {
      throw new TypeError('Use an ordered approval window and a lowercase SHA-256 digest.');
    }
    return { release:label(row.release),state:label(row.state),digest:row.sha256, origin:row.origin === null ? null : origin(row.origin),
      from, until };
  });

  function assess(source:string | null, hash:string | null) {
    if (!hash) return 'No bytes recorded';
    const same = approvals.filter(item => item.origin === source);
    const exact = same.filter(item => item.digest === hash);
    const applicable = exact.filter(item => item.release === release && item.state === state);
    if (!same.length) return source ? 'Unlisted origin' : 'No inline approvals';
    if (!exact.length) return source ? 'Different bytes at listed origin' : 'Different inline bytes';
    if (!applicable.length) return 'Other release or checkout state';
    if (applicable.some(item => item.from <= when! && when! < item.until)) return 'Listed at capture';
    return applicable.every(item => item.until <= when!) ? 'Approval expired at capture' : 'Outside approval window';
  }
  const responses = page.requests.filter(row => row.kind === 'script');
  const rows = responses.map(item => ({
    label:'Response ' + item.position, origin:item.origin as string|null, digest:item.contentSha256,
    outcome:assess(item.origin,item.contentSha256),
  }));
  for (const element of page.elements.filter(row => row.kind === 'script')) {
    const count = responses.filter(row => row.origin === element.origin).length;
    rows.push({
      label:(element.inline ? 'Inline element ' : 'External element ') + element.position,
      origin:element.origin, digest:element.scriptSha256, outcome:element.inline ? assess(null,element.scriptSha256)
        : !count ? 'No response to pair' : count > 1 ? 'Several candidate responses' : 'Same origin only · pairing unconfirmed',
    });
  }
  return {rows, partial:capture.completeness !== 'complete' || page.state === 'partial',
    bytes:rows.filter(item => item.digest).length, matched:rows.filter(item => item.outcome === 'Listed at capture').length};
}
