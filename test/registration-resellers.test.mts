import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import { MAX_REGISTRATION_RESELLERS, registrationResellers } from '../packages/investigation/registration-resellers.mts';
import { buildCliLookupDocument } from '../cli/formatters/json.mts';
import { formatTerminalLookup } from '../cli/formatters/terminal.mts';
import { classifyQuery } from '../lib/classify.mts';

const entity = (fields: Record<string, unknown>) => ({ handle: null, roles: ['reseller'], name: null, org: null, ...fields });

describe('registration resellers', () => {
  test('lists one name per reseller with every source that published it', () => {
    const resellers = registrationResellers({
      rdap: {
        parsed: { entitiesByRole: { reseller: [entity({ name: 'Example Reseller Ltd' })] } },
        registrarRdap: { parsed: { entitiesByRole: { reseller: [entity({ org: 'Second Example Reseller' })] } } },
      },
      whois: { parsed: { reseller: '  example reseller ltd ' } },
    });
    assert.deepEqual(resellers, [
      { name: 'Example Reseller Ltd', sources: ['Registry RDAP', 'WHOIS'] },
      { name: 'Second Example Reseller', sources: ['Registrar RDAP'] },
    ]);
  });

  test('ignores redaction placeholders, malformed values and anything past the bound', () => {
    assert.deepEqual(registrationResellers({ whois: { parsed: { reseller: 'REDACTED FOR PRIVACY' } } }), []);
    assert.deepEqual(registrationResellers({ rdap: { parsed: { entitiesByRole: { reseller: 'not a list' } } }, whois: { parsed: { reseller: 42 } } }), []);
    assert.deepEqual(registrationResellers(null), []);
    const many = Array.from({ length: 6 }, (_, index) => entity({ name: `Example Reseller ${index}` }));
    assert.equal(registrationResellers({ rdap: { parsed: { entitiesByRole: { reseller: many } } } }).length, MAX_REGISTRATION_RESELLERS);
    const [controlled] = registrationResellers({ whois: { parsed: { reseller: 'Example\u0000Reseller\nLtd' } } });
    assert.equal(controlled?.name, 'Example Reseller Ltd');
  });

  test('terminal Lookup output names the reseller and its source', () => {
    const document = buildCliLookupDocument('example.test', classifyQuery('example.test'), {
      rdap: { parsed: { domain: 'EXAMPLE.TEST', entitiesByRole: { reseller: [entity({ name: 'Example Reseller Ltd' })] } } },
      whois: { skipped: true, detail: 'WHOIS is omitted in fast mode.' },
      availability: { applicable: true, domain: 'example.test', state: 'registered', confidence: 'high' },
      diagnostics: { version: 4, rdap: { status: 'success' }, whois: { status: 'skipped' }, availability: { status: 'complete' } },
    }, '2026-11-23T00:00:00.000Z');
    const output = formatTerminalLookup(document, { now: new Date('2026-11-23T00:00:00.000Z') });
    assert.match(output, /Reseller\s+Example Reseller Ltd · Registry RDAP/u);
    assert.doesNotMatch(formatTerminalLookup(document, { detail: 'summary' }), /Example Reseller Ltd/u);
  });
});
