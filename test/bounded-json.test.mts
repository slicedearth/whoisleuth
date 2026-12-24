import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

import {
  MAX_BOUNDED_JSON_DEPTH,
  MAX_BOUNDED_JSON_CONTAINER_ITEMS,
  MAX_BOUNDED_JSON_KEYS,
  MAX_BOUNDED_JSON_VALUES,
  assertBoundedJsonStructure,
  boundedJsonLimitsForBytes,
  parseBoundedJson,
  parseBoundedJsonObject,
  scanBoundedJson,
} from '../lib/bounded-json.mts';

function nested(depth: number): unknown {
  let value: unknown = 'leaf';
  for (let index = 0; index < depth; index += 1) value = { value };
  return value;
}

function partitionedValues(totalLeaves: number, width = MAX_BOUNDED_JSON_CONTAINER_ITEMS): unknown[] {
  const groups: unknown[] = [];
  let remaining = totalLeaves;
  while (remaining > 0) {
    const count = Math.min(width, remaining);
    groups.push(Array.from({ length: count }, () => null));
    remaining -= count;
  }
  return groups;
}

function partitionedKeys(total: number, width = MAX_BOUNDED_JSON_CONTAINER_ITEMS): Record<string, unknown> {
  const groups: Record<string, unknown> = {};
  let remaining = total;
  let group = 0;
  while (remaining > 0) {
    const count = Math.min(width, remaining);
    groups[`group${group}`] = Object.fromEntries(Array.from({ length: count }, (_, index) => [`key${group}-${index}`, null]));
    remaining -= count;
    group += 1;
  }
  return groups;
}

describe('bounded parsed JSON structure', () => {
  test('optional string locations follow exact decoded paths and UTF-16 ranges without changing the legacy observer', () => {
    const raw = '{"a":[{"x":"same"},{"x":"same"}],"b":"\\u0061\\\"🙂"}';
    const locations: unknown[] = [], legacy: unknown[] = [];
    scanBoundedJson(raw, {}, entry => legacy.push(entry), entry => locations.push(entry));
    assert.deepEqual(locations, [
      { path: ['a', 0, 'x'], value: 'same', offset: 11, end: 17 },
      { path: ['a', 1, 'x'], value: 'same', offset: 24, end: 30 },
      { path: ['b'], value: 'a"🙂', offset: 37, end: 49 },
    ]);
    assert.deepEqual(legacy[1], { value: 'x', offset: 7, kind: 'key' });
    assert.deepEqual(legacy[2], { value: 'same', offset: 11, kind: 'value', propertyKey: 'x' });
    const root: unknown[] = [];
    assert.equal(parseBoundedJson('"root"', { maximumBytes: 6, observeStringLocation: entry => root.push(entry) }), 'root');
    assert.deepEqual(root, [{ path: [], value: 'root', offset: 0, end: 6 }]);
    const escaped: unknown[] = [];
    parseBoundedJson('{"na\\u006de":{"a.b":["x"]}}', { maximumBytes: 128, observeStringLocation: entry => escaped.push(entry.path) });
    assert.deepEqual(escaped, [['name', 'a.b', 0]]);
    for (const raw of ['{"x":"a","x":"b"}', '{"x":[[["a"]]]}', '{"x":"too long"}']) {
      assert.throws(() => parseBoundedJson(raw, { maximumBytes: 128, limits: { maximumDepth: 2, maximumStringCodeUnits: 4 }, observeStringLocation: () => {} }));
    }
  });

  test('accepts only the four JSON whitespace characters at every token boundary', () => {
    for (const space of [' ', '\t', '\n', '\r', ' \t\n\r'.repeat(4_096)]) {
      const raw = `${space}{${space}"rows"${space}:${space}[${space}1${space},${space}true${space}]${space}}${space}`;
      assert.deepEqual(parseBoundedJson(raw, { maximumBytes: Buffer.byteLength(raw) }), { rows: [1, true] });
    }
    for (const space of ['\v', '\f', '\u00a0', '\u2003', '\ufeff', '\u2028', '\u2029']) {
      for (const raw of [`${space}{}`, `{}${space}`, `{${space}"x":1}`, `{"x":${space}1}`, `[1,${space}2]`]) {
        assert.throws(() => scanBoundedJson(raw));
        assert.throws(() => JSON.parse(raw));
      }
    }
  });

  test('derives aggregate work from bytes without reducing valid minimal JSON or changing other bounds', () => {
    for (const raw of ['0', '[]', '{}', '[0]', '[0,0]', '[[],[]]', '{"":0}', '{"":{"":0}}', '{"é":"\\u0000"}']) {
      const maximumBytes = Buffer.byteLength(raw);
      const limits = boundedJsonLimitsForBytes(maximumBytes);
      assert.doesNotThrow(() => scanBoundedJson(raw, limits), raw);
      assert.doesNotThrow(() => assertBoundedJsonStructure(JSON.parse(raw), 'Fixture', limits), raw);
    }
    for (const budget of [0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY, Number.MAX_SAFE_INTEGER + 1]) {
      assert.throws(() => boundedJsonLimitsForBytes(budget), /positive safe integer/);
    }
    const raw = JSON.stringify(partitionedKeys(MAX_BOUNDED_JSON_KEYS + 1));
    assert.throws(() => scanBoundedJson(raw), /50000-key limit/);
    assert.doesNotThrow(() => scanBoundedJson(raw, boundedJsonLimitsForBytes(Buffer.byteLength(raw))));
    const limits = boundedJsonLimitsForBytes(4 * 1024 * 1024);
    assert.throws(() => scanBoundedJson('{"x":0,"x":1}', limits), /duplicate object key/);
    assert.throws(() => scanBoundedJson('{"__proto__":0}', limits), /unsafe object key/);
    assert.throws(() => scanBoundedJson(JSON.stringify(nested(MAX_BOUNDED_JSON_DEPTH + 1)), limits), /nesting limit/);
    assert.throws(() => scanBoundedJson(JSON.stringify(Array(10_001).fill(0)), limits), /container/);
    for (const [raw, value] of [['"abcd"', 'abcd'], ['{"abc":"d"}', { abc: 'd' }]] as const) {
      assert.throws(() => scanBoundedJson(raw, { maximumStringCodeUnits: 3 }), /aggregate text limit/);
      assert.throws(() => assertBoundedJsonStructure(value, 'Fixture', { maximumStringCodeUnits: 3 }), /aggregate text limit/);
      assert.doesNotThrow(() => scanBoundedJson(raw));
    }
  });

  test('accepts exact global depth, key, and value limits', () => {
    assert.doesNotThrow(() => assertBoundedJsonStructure(nested(MAX_BOUNDED_JSON_DEPTH)));
    assert.doesNotThrow(() => assertBoundedJsonStructure(
      partitionedKeys(MAX_BOUNDED_JSON_KEYS - 5),
    ));
    assert.doesNotThrow(() => assertBoundedJsonStructure(
      partitionedValues(MAX_BOUNDED_JSON_VALUES - 11),
    ));
  });

  test('rejects structures beyond each global budget with stable typed errors', () => {
    assert.throws(
      () => assertBoundedJsonStructure(nested(MAX_BOUNDED_JSON_DEPTH + 1), 'Fixture JSON'),
      /Fixture JSON exceeds the 48-level nesting limit/u,
    );
    assert.throws(
      () => assertBoundedJsonStructure(
        partitionedKeys(MAX_BOUNDED_JSON_KEYS),
        'Fixture JSON',
      ),
      /Fixture JSON exceeds the 50000-key limit/u,
    );
    assert.throws(
      () => assertBoundedJsonStructure(partitionedValues(MAX_BOUNDED_JSON_VALUES), 'Fixture JSON'),
      /Fixture JSON exceeds the 100000-value limit/u,
    );
  });

  test('rejects cycles and non-JSON scalar values without recursing indefinitely', () => {
    const cyclic: Record<string, unknown> = {};
    cyclic.self = cyclic;
    assert.throws(() => assertBoundedJsonStructure(cyclic), /cyclic object reference/u);
    assert.throws(() => assertBoundedJsonStructure(Number.NaN), /non-JSON number/u);
    assert.throws(() => assertBoundedJsonStructure(undefined), /non-JSON value/u);
  });

  test('rejects prototype-sensitive keys before or after JSON parsing', () => {
    for (const key of ['__proto__']) {
      const raw = `{"nested":{"${key}":{"domain":"forged.example.test"}}}`;
      assert.throws(() => scanBoundedJson(raw), /unsafe object key/u, key);
      assert.throws(() => assertBoundedJsonStructure(JSON.parse(raw)), /unsafe object key/u, key);
    }
    for (const key of ['constructor', 'prototype']) {
      const raw = `{"nested":{"${key}":"ordinary additive value"}}`;
      assert.doesNotThrow(() => scanBoundedJson(raw), key);
      assert.doesNotThrow(() => assertBoundedJsonStructure(JSON.parse(raw)), key);
    }
  });

  test('rejects non-finite numeric tokens while retaining the largest finite exponent', () => {
    assert.throws(() => scanBoundedJson('{"value":1e400}'), /contains a non-finite number/u);
    assert.throws(() => scanBoundedJson('{"value":-1e400}'), /contains a non-finite number/u);
    assert.doesNotThrow(() => scanBoundedJson('{"value":1.7976931348623157e308}'));
    assert.throws(
      () => parseBoundedJsonObject('{"value":1e400}', { maximumBytes: 64 }),
      /contains a non-finite number/u,
    );
  });

  test('parses any bounded JSON value without collapsing duplicate keys', () => {
    assert.deepEqual(parseBoundedJson('[true, null]', { maximumBytes: 64 }), [true, null]);
    assert.throws(
      () => parseBoundedJson('{"mode":"safe","mode":"unsafe"}', { maximumBytes: 64 }),
      /duplicate object key/u,
    );
    assert.throws(
      () => parseBoundedJson('[]', { maximumBytes: 1 }),
      /between 1 byte and 1 bytes/u,
    );
  });

  test('supports explicit wrapper budgets without changing the shared defaults', () => {
    assert.doesNotThrow(() => scanBoundedJson('{"wrapped":{"value":true}}', {
      maximumDepth: 2,
      maximumKeys: 3,
      maximumValues: 3,
    }));
    assert.throws(
      () => scanBoundedJson('{"wrapped":{"value":true}}', { maximumDepth: 1 }),
      /1-level nesting limit/u,
    );
  });

  test('bounds a container before reading its member descriptors and never evaluates accessors', () => {
    let inspections = 0;
    const probe = new Proxy({ a: 1, b: 2 }, {
      getOwnPropertyDescriptor(target, key) {
        inspections++;
        return Reflect.getOwnPropertyDescriptor(target, key);
      },
    });
    assert.throws(() => assertBoundedJsonStructure(probe, 'Fixture', { maximumContainerItems: 1 }), /container/);
    assert.equal(inspections, 0);
    const accessor = { enumerable: true, get() { inspections++; return 1; } };
    for (const value of [Object.defineProperty({}, 'field', accessor), Object.defineProperty([], '0', accessor)]) {
      assert.throws(() => assertBoundedJsonStructure(value), /accessor/);
    }
    assert.equal(inspections, 0);
    assert.throws(() => assertBoundedJsonStructure(Object.defineProperty([0], '0', { enumerable: false })), /non-enumerable/);
    assert.throws(() => assertBoundedJsonStructure(Object.defineProperty({}, 'field', { value: true })), /non-enumerable/);
    assert.throws(() => assertBoundedJsonStructure(new Proxy({ a: 1 }, {
      getOwnPropertyDescriptor() { throw new Error('private details'); },
    })), /could not be inspected safely/);
  });

  test('rejects over-bound arrays and objects before traversing their values', () => {
    const array = Array.from({ length: MAX_BOUNDED_JSON_CONTAINER_ITEMS + 1 }, () => null);
    const object = Object.fromEntries(array.map((_, index) => [`key${index}`, null]));
    assert.throws(() => scanBoundedJson(JSON.stringify(array)), /container with more than 10000 items/u);
    assert.throws(() => assertBoundedJsonStructure(array), /container with more than 10000 items/u);
    assert.throws(() => scanBoundedJson(JSON.stringify(object)), /container with more than 10000 items/u);
    assert.throws(() => assertBoundedJsonStructure(object), /container with more than 10000 items/u);
    assert.doesNotThrow(() => scanBoundedJson(JSON.stringify(array.slice(0, -1))));
  });
});
