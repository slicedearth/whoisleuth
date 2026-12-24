import assert from 'node:assert/strict';
import test from 'node:test';
import { rehearseRetirement } from '../frontend/src/lib/analysis/mail-retirement.ts';
import { parseMailReportFiles } from '../packages/interchange/mail-report-workbench.mts';

const key = (id: string, domain='example.test') => `<dkim><domain>${domain}</domain><selector>${id}</selector><result>pass</result></dkim>`;
const row = (count:number, extra='', reason='', header='example.test') => `
<record><row><source_ip>192.0.2.5</source_ip><count>${count}</count><policy_evaluated>
<disposition>none</disposition><dkim>pass</dkim><spf>${extra.includes('<spf>')?'pass':'fail'}</spf>${reason}
</policy_evaluated></row><identifiers><header_from>${header}</header_from></identifiers>
<auth_results>${key('old')}${extra}</auth_results></record>`;
function file(body: string, day = 0) {
  return {name:'report.xml', bytes:new TextEncoder().encode(`<feedback>
<report_metadata><org_name>Reporter</org_name><report_id>day-${day}</report_id>
<date_range><begin>${1728000000+day*86400}</begin><end>${1728086400+day*86400}</end></date_range></report_metadata>
<policy_published><domain>example.test</domain></policy_published>${body}</feedback>`)};
}
const before = file(row(12)+row(2,key('new'))+row(3,'<spf><domain>example.test</domain><scope>mfrom</scope><result>pass</result></spf>')+
  row(5,'','<reason><type>local_policy</type></reason>')+row(1,key(''))+row(2,'','','child.example.test'));
const after = file(row(10).replace('old','new'),1);
const read = (input: typeof before) => parseMailReportFiles(input.name,input.bytes);
const args = {files:[before,after], domain:'example.test',selector:'old',strict:true};

test('model message paths, not signature counts, without inferring historical alignment or delivery', async () => {
  const reports = [...await read(before),...await read(after)];
  const result = await rehearseRetirement({...args,reports});
  assert.equal(result.before.dkim,2);
  assert.equal(result.before.spf,3);
  assert.equal(result.before.sole,12);
  assert.equal(result.before.unknown,8);
  assert.equal(result.after?.selectorPass,0);
  assert.equal(result.after?.evaluatedPass,10);
  assert.equal(result.after?.unknown,0);
  assert.equal(result.after?.notReported,10);
  assert.equal((await rehearseRetirement({...args,reports,strict:false})).before.sole,14);
});
test('unselected, reordered or conflicting originals cannot answer a retirement question', async () => {
  const reports = [...await read(before),...await read(after)];
  await assert.rejects(rehearseRetirement({...args,reports,files:[file(row(3))]}));
  await assert.rejects(rehearseRetirement({...args,reports,files:[after,before]}));
  await assert.rejects(rehearseRetirement({...args,reports:[...reports,...await read(file(row(3)))]}));
});

test('an unsupported result or repeated envelope identity cannot establish a sole or alternative route', async () => {
  const envelope = '<spf><domain>example.test</domain><scope>mfrom</scope><result>pass</result></spf>';
  const mixed = file(row(2, key('new').replace('pass', 'unsupported'))
    + row(3, envelope + envelope.replace('pass', 'fail')) + row(4, envelope + envelope.replace('mfrom', 'other')));
  const { before } = await rehearseRetirement({ ...args, files: [mixed], reports: await read(mixed) });
  assert.equal(before.unknown, 9);
  assert.equal(before.spf, 0);
  assert.equal(before.sole, 0);
  assert.equal(before.selectorPass, 9);
});

test('SPF-only passes without the target signature do not count as alternatives to it', async () => {
  const envelope = '<spf><domain>example.test</domain><scope>mfrom</scope><result>pass</result></spf>';
  const body = file(row(6, envelope).replace(key('old'), '').replace('<dkim>pass</dkim>', '<dkim>fail</dkim>'));
  const { before } = await rehearseRetirement({ ...args, files: [body], reports: await read(body) });
  assert.equal(before.notReported, 6);
  assert.equal(before.spf, 0);
  assert.equal(before.unknown, 0);
  assert.equal(before.selectorPass, 0);
});
