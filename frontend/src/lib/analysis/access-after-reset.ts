import { array, enumeration, exact, text } from '../../../../packages/evidence/artifact-structure.mts';
import { normalizeExplicitIsoTimestamp as timestamp } from '../../../../packages/evidence/observation.mts';

export const accessRoutes = {
  method:'Authentication methods', grant:'Delegated grants', role:'Application roles',
  rule:'Mailbox rules', delegate:'Mailbox delegates',
};
const routes = Object.keys(accessRoutes) as (keyof typeof accessRoutes)[];

function id(value: unknown) {
  const name = text(value, 'local identifier', 128);
  if (!/^[a-z0-9._-]+$/iu.test(name)) throw new TypeError('Use stable aliases or object IDs, not account names or URLs.');
  return name;
}

function inventory(value: unknown, tenant: string, app: string, subject: string) {
  const row = exact(value,['tenant','account','observedAt','principals',...routes],'access inventory');
  const time = timestamp(row.observedAt);
  if (!time || id(row.tenant) !== tenant || id(row.account) !== subject) {
    throw new TypeError('Both inventories must be dated for the same directory and account.');
  }
  const principals = row.principals === null ? [] : array(row.principals,'service principals',128).map(value => {
    const entry = exact(value,['appId','id'],'service principal');
    return {app:id(entry.appId), object:id(entry.id)};
  });
  const targets = principals.filter(item => item.app === app);
  const principal = targets.length === 1 && principals.filter(item => item.object === targets[0]!.object).length === 1
    ? targets[0]!.object : null;
  const fields = routes.map(route => {
    const collection = row[route];
    const values = new Set<string>(), wide = new Set<string>();
    const visible = collection !== null && (route !== 'grant' && route !== 'role' || !!principal);
    if (collection !== null) for (const item of array(collection,'inventory entries',160)) {
      if (route === 'grant') {
        const grant = exact(item,['clientId','consentType','principalId','resourceId','scope'],'delegated grant');
        const all = enumeration(grant.consentType,['Principal','AllPrincipals'] as const,'grant scope') === 'AllPrincipals';
        if (all !== (grant.principalId === null)) throw new TypeError('Check the principal for each grant.');
        if (id(grant.clientId) !== principal || !all && id(grant.principalId) !== subject) continue;
        const resource = id(grant.resourceId);
        const tokens = text(grant.scope,'delegated scopes',600).split(/\s+/u).filter(Boolean);
        if (!tokens.length) throw new TypeError('Supply at least one delegated scope.');
        for (const token of tokens) {
          const identity = JSON.stringify([principal,all,resource,id(token)]);
          values.add(identity);
          if (all) wide.add(identity);
        }
      } else if (route === 'role') {
        const role = exact(item,['principalId','resourceId','appRoleId'],'application role');
        if (id(role.principalId) === principal) values.add(JSON.stringify([principal,id(role.resourceId),id(role.appRoleId)]));
      } else values.add(id(item));
    }
    return {route, tenantWide:visible ? wide.size : null, values:visible ? values : null};
  });
  return {time, fields, principal};
}

export function reviewAfterReset(value: unknown, at: string) {
  const doc = exact(value,['tenant','account','appId','resetAt','before','after','events'],'recovery review');
  const tenant = id(doc.tenant), subject = id(doc.account), app = id(doc.appId);
  const before = inventory(doc.before,tenant,app,subject), after = inventory(doc.after,tenant,app,subject);
  const reset = timestamp(doc.resetAt), now = timestamp(at);
  if (!reset || !now || reset <= before.time || reset >= after.time || after.time > now) {
    throw new TypeError('Place the reset strictly between two dated inventories, neither in the future.');
  }
  let omitted = 0;

  const events = array(doc.events,'audit events',200).flatMap(value => {
    const event = exact(value,['tenant','account','at','route','principalId','action'],'directory event');
    const time = timestamp(event.at);
    const route = enumeration(event.route,routes,'access route');
    const action = enumeration(event.action,['requested','added','modified','removed'] as const,'event action');
    const service = route === 'grant' || route === 'role';
    const appMatch = service ? event.principalId !== null && after.principal !== null &&
      after.principal === before.principal && id(event.principalId) === after.principal : event.principalId === null;
    if (!time || time <= reset || time > now || id(event.tenant) !== tenant || !appMatch ||
      (event.account === null ? !service : id(event.account) !== subject)) {
      omitted++;
      return [];
    }
    return [{time,route,action,directory:event.account === null,afterInventory:time>after.time}];
  }).sort((a,b) => a.time.localeCompare(b.time));
  const rows = before.fields.map(({route,values:old},index) => {
    const { values:current, tenantWide } = after.fields[index]!;
    return { route, earlier:old?.size ?? null, later:current?.size ?? null, tenantWide,
      added:current && old ? [...current].filter(key => !old.has(key)).length : null,
      missing:current && old ? [...old].filter(key => !current.has(key)).length : null,
      events:events.filter(event => event.route === route) };
  });
  return {before:before.time, after:after.time, reset, rows, omitted,
    principal: !before.principal || !after.principal ? 'Mapping incomplete'
      : before.principal === after.principal ? 'Same service principal' : 'Service principal changed'};
}
