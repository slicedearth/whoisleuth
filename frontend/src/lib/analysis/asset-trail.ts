import { array, domain, enumeration, exact, integer, text } from '../../../../packages/evidence/artifact-structure.mts';
import { normalizeExplicitIsoTimestamp as timestamp } from '../../../../packages/evidence/observation.mts';
import { pageObservationOrigin } from '../../../../packages/investigation/page-behaviour.mts';

const roles = ['logo','font','stylesheet','icon','illustration','script'] as const;
function origin(value:unknown) {
  const raw = text(value,'referring origin',300);
  if (pageObservationOrigin(raw) !== raw) throw new TypeError('Use only HTTP(S) origins without paths or queries.');
  domain(new URL(raw).hostname, 'referring host');
  if (/^[0-9.]+$/u.test(new URL(raw).hostname)) throw new TypeError('Remove IP addresses from the aggregate.');
  return raw;
}
function hour(value: unknown) {
  const at = timestamp(value);
  if (!at?.endsWith(':00:00.000Z')) throw new TypeError('Use complete UTC hour boundaries.');
  return at;
}
type Group = { origin:string; host:string; first:string; roles:Set<string>; count:number; hours:Set<string> };

export function assetTrail(value:unknown, at:string) {
  const doc = exact(value,['hosts','partners','from','until','coverage','firstReport','bins'],'asset summary');
  const from = hour(doc.from), until = hour(doc.until), now = timestamp(at);
  const firstReport = timestamp(doc.firstReport);
  if (!now || until > now || from >= until || (doc.firstReport !== null && (!firstReport || firstReport > now))) {
    throw new TypeError('Choose an ordered reporting interval and a past customer report time or null.');
  }
  const coverage = enumeration(doc.coverage,['partial','complete','unknown'] as const,'collection coverage');
  const hosts = array(doc.hosts,'official asset hosts',24,1).map(item => {
    domain(item,'official host');
    if (/^[0-9.]+$/u.test(String(item))) throw new TypeError('Remove IP addresses.');
    return String(item);
  });
  const partners = new Set(array(doc.partners,'approved origins',100).map(origin));
  const bySource = new Map<string,Group>(), seen = new Set<string>();
  let missing = 0, known = 0;
  for (const bin of array(doc.bins,'hourly aggregates',2000)) {
    const item = exact(bin,['hour','host','role','referrer','requests'],'hourly summary');
    const time = hour(item.hour), host = text(item.host,'asset host',253);
    if (time < from || time >= until || !hosts.includes(host)) throw new TypeError('Check the asset host and hour in each bin.');
    const role = enumeration(item.role,roles,'asset role'), count = integer(item.requests,'requests',1,1000000000);
    const source = item.referrer === null ? null : origin(item.referrer);
    const key = JSON.stringify([host,source,time,role]);
    if (seen.has(key)) throw new TypeError('Combine identical hourly groups before review.');
    seen.add(key);
    if (!source) { missing += count; continue; }
    if (partners.has(source)) { known += count; continue; }
    const id = host + ' ' + source;
    const group = bySource.get(id) ?? {origin:source, host, first:time, roles:new Set<string>(), count:0, hours:new Set<string>()};
    group.count += count;
    group.hours.add(time);
    group.roles.add(role);
    if (time < group.first) group.first = time;
    bySource.set(id,group);
  }

  const leads = [...bySource.values()].sort((a,b) => b.roles.size-a.roles.size || b.hours.size-a.hours.size ||
    a.first.localeCompare(b.first) || a.origin.localeCompare(b.origin) || a.host.localeCompare(b.host));
  return {coverage, missing, known, from, until, firstReport, candidates:leads.length,
    rows:leads.slice(0,20).map(item => ({...item, hours:item.hours.size, roles:[...item.roles].sort(),
      timing:!firstReport ? 'No report time' : firstReport < item.first ? 'After the reported time' :
        Date.parse(firstReport)-Date.parse(item.first) < 3600000 ? 'Same hour · order unknown' :
        'At least ' + Math.floor((Date.parse(firstReport)-Date.parse(item.first)-3600000)/60000) + ' min before the report',
    }))};
}
