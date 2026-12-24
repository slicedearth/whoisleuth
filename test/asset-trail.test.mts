import assert from 'node:assert/strict';
import test from 'node:test';
import { trailExample as file } from '../frontend/src/lib/analysis/asset-trail-example.ts';
import { assetTrail } from '../frontend/src/lib/analysis/asset-trail.ts';

const review = (raw:unknown) => assetTrail(raw,file.until);
test('unknown and syndicated traffic stay out of the lead list and a forged origin is only a lead', () => {
  const result = review(file);
  assert.equal(result.missing,8);
  assert.equal(result.known,8);
  assert.equal(result.candidates,1);
  assert.equal(result.rows[0]?.timing,'At least 195 min before the report');
  assert.equal(review({...file,firstReport:file.from}).rows[0]?.timing,'Same hour · order unknown');
  assert.equal(review({...file,bins:[]}).candidates,0);
});
test('referrer review rejects paths, IPs, raw logs and duplicate bins', () => {
  for (const change of [{referrer:'https://192.0.2.1'},{referrer:'https://shop.example/path'},{agent:'user'}]) {
    assert.throws(() => review({...file,bins:[{...file.bins[0],...change}]}));
  }
  assert.throws(() => review({...file,bins:[...file.bins,...file.bins]}));
});
