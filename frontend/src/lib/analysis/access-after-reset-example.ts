const account = 'member-1', tenant = 'directory-1', appId = 'invoicing', principal = 'client-object';
const common = {tenant,account,principals:[{appId,id:principal}], role:[], rule:[], delegate:null};
export const resetExample = {
  account,tenant,appId,resetAt:'2026-05-01T10:00:00Z',
  before:{...common,observedAt:'2026-05-01T09:00:00Z', method:['key-1'], grant:[]},
  after:{...common,observedAt:'2026-05-01T11:00:00Z', method:['key-2'],
    grant:[{clientId:principal, consentType:'AllPrincipals', principalId:null,resourceId:'mail',scope:'Mail.Read'}]},
  events:[{account, tenant, at:'2026-05-01T10:30:00Z',route:'method',principalId:null,action:'added'},
    {account:null,tenant,at:'2026-05-01T11:15:00Z',route:'grant',principalId:principal,action:'requested'}],
};
