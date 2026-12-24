export const MAX_BOUNDED_JSON_DEPTH = 48;
export const MAX_BOUNDED_JSON_KEYS = 50_000;
export const MAX_BOUNDED_JSON_VALUES = 100_000;
export const MAX_BOUNDED_JSON_CONTAINER_ITEMS = 10_000;
export const UNSAFE_JSON_OBJECT_KEYS = Object.freeze(['__proto__']);

type UnknownRecord = Record<string, unknown>;
type BoundedJsonLimits = Readonly<{
  maximumDepth?: number;
  maximumKeys?: number;
  maximumValues?: number;
  maximumContainerItems?: number;
  maximumStringCodeUnits?: number;
}>;

type BoundedJsonParseOptions = Readonly<{
  label?: string;
  maximumBytes: number;
  limits?: BoundedJsonLimits;
  observeStringLocation?: (entry: BoundedJsonStringLocation) => void;
}>;

export type BoundedJsonStringLocation = Readonly<{
  value: string;
  /** Zero-based UTF-16 range, including the JSON string's quotes. */
  offset: number;
  end: number;
  path: readonly (string | number)[];
}>;

type BoundedJsonStringToken = Readonly<{
  value: string;
  offset: number;
  kind: 'key' | 'value';
  propertyKey?: string;
}>;
type BoundedJsonStringObserver = (entry: BoundedJsonStringToken) => void;

/** Aggregate work allowed by a separately enforced UTF-8 byte budget. */
export function boundedJsonLimitsForBytes(maximumBytes: number): Readonly<{ maximumKeys: number; maximumValues: number; maximumStringCodeUnits: number }> {
  if (!Number.isSafeInteger(maximumBytes) || maximumBytes < 1) {
    throw new TypeError('The JSON byte budget must be a positive safe integer.');
  }
  // A member needs at least five bytes (comma, two quotes, colon, value).
  // Values need at least two bytes each, apart from a scalar root or the last
  // array item. These upper bounds do not depend on a model's current fields.
  // Nesting and individual-container limits remain independently bounded.
  return {
    maximumKeys: Math.floor(maximumBytes / 5),
    maximumValues: Math.ceil(maximumBytes / 2),
    // Decoded text is a lower bound on its UTF-8 JSON representation. Checking
    // it before stringify also prevents an oversized string allocation.
    maximumStringCodeUnits: maximumBytes,
  };
}

export class InvalidJsonTextError extends TypeError {
  readonly reason: 'syntax' | 'duplicate';
  constructor(reason: 'syntax' | 'duplicate') {
    super(reason === 'duplicate' ? 'Artefact JSON contains a duplicate object key.' : 'Artefact input is not valid JSON.');
    this.reason = reason;
  }
}

function syntaxError(): never {
  throw new InvalidJsonTextError('syntax');
}

export function isSafeJsonObjectKey(value: string): boolean {
  return !UNSAFE_JSON_OBJECT_KEYS.includes(value);
}

export function assertBoundedJsonStructure(
  value: unknown,
  label = 'JSON value',
  limits: BoundedJsonLimits = {},
): void {
  const maximumDepth = limits.maximumDepth ?? MAX_BOUNDED_JSON_DEPTH;
  const maximumKeys = limits.maximumKeys ?? MAX_BOUNDED_JSON_KEYS;
  const maximumValues = limits.maximumValues ?? MAX_BOUNDED_JSON_VALUES;
  const maximumContainerItems = limits.maximumContainerItems ?? MAX_BOUNDED_JSON_CONTAINER_ITEMS;
  let keys = 0;
  let values = 0;
  let stringCodeUnits = 0;
  const ancestors = new Set<object>();
  // Inspect data properties without invoking getters or building a second,
  // potentially unbounded, object containing every property descriptor.
  const property = (object: object, key: string): PropertyDescriptor => {
    let descriptor: PropertyDescriptor | undefined;
    try {
      descriptor = Object.getOwnPropertyDescriptor(object, key);
    } catch {
      throw new TypeError(`${label} could not be inspected safely.`);
    }
    if (!descriptor || !Object.hasOwn(descriptor, 'value')) {
      throw new TypeError(`${label} contains an accessor property.`);
    }
    return descriptor;
  };
  const text = (value: string): void => {
    stringCodeUnits += value.length;
    if (limits.maximumStringCodeUnits !== undefined && stringCodeUnits > limits.maximumStringCodeUnits) {
      throw new TypeError(`${label} exceeds the aggregate text limit.`);
    }
  };

  const visit = (current: unknown, depth: number): void => {
    values += 1;
    if (values > maximumValues) {
      throw new TypeError(`${label} exceeds the ${maximumValues}-value limit.`);
    }
    if (depth > maximumDepth) {
      throw new TypeError(`${label} exceeds the ${maximumDepth}-level nesting limit.`);
    }
    if (typeof current === 'string') { text(current); return; }
    if (current === null || typeof current === 'boolean') return;
    if (typeof current === 'number') {
      if (!Number.isFinite(current)) throw new TypeError(`${label} contains a non-JSON number.`);
      return;
    }
    if (typeof current !== 'object') throw new TypeError(`${label} contains a non-JSON value.`);
    if (ancestors.has(current)) throw new TypeError(`${label} contains a cyclic object reference.`);

    let prototype: object | null;
    let ownKeys: (string | symbol)[];
    try {
      prototype = Object.getPrototypeOf(current);
      ownKeys = Reflect.ownKeys(current);
    } catch {
      throw new TypeError(`${label} could not be inspected safely.`);
    }
    if (ownKeys.some((key) => typeof key !== 'string')) {
      throw new TypeError(`${label} contains a symbol key.`);
    }

    ancestors.add(current);
    if (Array.isArray(current)) {
      if (prototype !== Array.prototype) {
        throw new TypeError(`${label} contains an array with a custom prototype.`);
      }
      const length: unknown = property(current, 'length').value;
      if (!Number.isSafeInteger(length) || (length as number) < 0 || (length as number) > maximumContainerItems) {
        throw new TypeError(`${label} contains a container with more than ${maximumContainerItems} items.`);
      }
      const invalidArray = () => new TypeError(`${label} contains a sparse, extended, or non-enumerable array.`);
      if (ownKeys.length - 1 !== length) throw invalidArray();
      let index = 0;
      for (const key of ownKeys) {
        if (key === 'length') continue;
        if (key !== String(index++)) throw invalidArray();
        const descriptor = property(current, key);
        if (!descriptor.enumerable) throw invalidArray();
        visit(descriptor.value, depth + 1);
      }
    } else {
      if (prototype !== Object.prototype && prototype !== null) {
        throw new TypeError(`${label} contains an object with a custom prototype.`);
      }
      const objectKeys = ownKeys as string[];
      if (objectKeys.length > maximumContainerItems) {
        throw new TypeError(`${label} contains a container with more than ${maximumContainerItems} items.`);
      }
      keys += objectKeys.length;
      if (keys > maximumKeys) {
        throw new TypeError(`${label} exceeds the ${maximumKeys}-key limit.`);
      }
      for (const key of objectKeys) {
        if (!isSafeJsonObjectKey(key)) throw new TypeError(`${label} contains an unsafe object key.`);
        const descriptor = property(current, key);
        if (!descriptor.enumerable) throw new TypeError(`${label} contains a non-enumerable object property.`);
        text(key);
        visit(descriptor.value, depth + 1);
      }
    }
    ancestors.delete(current);
  };

  visit(value, 0);
}

export function scanBoundedJson(
  raw: string,
  limits: BoundedJsonLimits = {},
  observeString?: BoundedJsonStringObserver,
  observeStringLocation?: (entry: BoundedJsonStringLocation) => void,
): void {
  const maximumDepth = limits.maximumDepth ?? MAX_BOUNDED_JSON_DEPTH;
  const maximumKeys = limits.maximumKeys ?? MAX_BOUNDED_JSON_KEYS;
  const maximumValues = limits.maximumValues ?? MAX_BOUNDED_JSON_VALUES;
  const maximumContainerItems = limits.maximumContainerItems ?? MAX_BOUNDED_JSON_CONTAINER_ITEMS;
  let index = 0;
  let keys = 0;
  let values = 0;
  let stringCodeUnits = 0;
  const path: (string | number)[] = [];

  const whitespace = () => {
    while (index < raw.length) {
      const code = raw.charCodeAt(index);
      if (code !== 0x20 && code !== 0x09 && code !== 0x0a && code !== 0x0d) break;
      index += 1;
    }
  };
  const stringToken = (): Readonly<{ value: string; offset: number }> => {
    const start = index;
    index += 1;
    while (index < raw.length) {
      const character = raw[index]!;
      if (character === '"') {
        index += 1;
        let value: string;
        try {
          value = JSON.parse(raw.slice(start, index)) as string;
        } catch { syntaxError(); }
        stringCodeUnits += value.length;
        if (limits.maximumStringCodeUnits !== undefined && stringCodeUnits > limits.maximumStringCodeUnits) {
          throw new TypeError('Artefact JSON exceeds the aggregate text limit.');
        }
        return { value, offset: start };
      }
      if (character === '\\') {
        index += 1;
        if (index >= raw.length) syntaxError();
        if (raw[index] === 'u') {
          if (!/^[a-fA-F0-9]{4}$/u.test(raw.slice(index + 1, index + 5))) syntaxError();
          index += 5;
        } else {
          if (!/["\\/bfnrt]/u.test(raw[index]!)) syntaxError();
          index += 1;
        }
        continue;
      }
      if (character.charCodeAt(0) <= 0x1f) syntaxError();
      index += 1;
    }
    return syntaxError();
  };
  const literal = (token: string) => {
    if (raw.slice(index, index + token.length) !== token) syntaxError();
    index += token.length;
  };
  const number = () => {
    const match = /^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?/u.exec(raw.slice(index));
    if (!match) syntaxError();
    if (!Number.isFinite(Number(match[0]))) {
      throw new TypeError('Artefact JSON contains a non-finite number.');
    }
    index += match[0].length;
  };
  const value = (depth: number, propertyKey?: string): void => {
    values += 1;
    if (values > maximumValues) {
      throw new TypeError(`Artefact JSON exceeds the ${maximumValues}-value limit.`);
    }
    if (depth > maximumDepth) {
      throw new TypeError(`Artefact JSON exceeds the ${maximumDepth}-level nesting limit.`);
    }
    whitespace();
    const character = raw[index];
    if (character === '"') {
      const parsedString = stringToken();
      observeString?.({ ...parsedString, kind: 'value', ...(propertyKey === undefined ? {} : { propertyKey }) });
      observeStringLocation?.({ ...parsedString, end: index, path: [...path] });
      return;
    }
    if (character === '{') {
      index += 1;
      whitespace();
      const seen = new Set<string>();
      if (raw[index] === '}') { index += 1; return; }
      while (index < raw.length) {
        if (raw[index] !== '"') syntaxError();
        const parsedKey = stringToken();
        const key = parsedKey.value;
        if (seen.size >= maximumContainerItems) {
          throw new TypeError(`Artefact JSON contains a container with more than ${maximumContainerItems} items.`);
        }
        keys += 1;
        if (keys > maximumKeys) {
          throw new TypeError(`Artefact JSON exceeds the ${maximumKeys}-key limit.`);
        }
        if (seen.has(key)) throw new InvalidJsonTextError('duplicate');
        if (!isSafeJsonObjectKey(key)) throw new TypeError('Artefact JSON contains an unsafe object key.');
        seen.add(key);
        observeString?.({ ...parsedKey, kind: 'key' });
        whitespace();
        if (raw[index] !== ':') syntaxError();
        index += 1;
        if (observeStringLocation) path.push(key);
        value(depth + 1, key);
        if (observeStringLocation) path.pop();
        whitespace();
        if (raw[index] === '}') { index += 1; return; }
        if (raw[index] !== ',') syntaxError();
        index += 1;
        whitespace();
      }
      syntaxError();
    }
    if (character === '[') {
      index += 1;
      whitespace();
      if (raw[index] === ']') { index += 1; return; }
      let items = 0;
      while (index < raw.length) {
        items += 1;
        if (items > maximumContainerItems) {
          throw new TypeError(`Artefact JSON contains a container with more than ${maximumContainerItems} items.`);
        }
        if (observeStringLocation) path.push(items - 1);
        value(depth + 1);
        if (observeStringLocation) path.pop();
        whitespace();
        if (raw[index] === ']') { index += 1; return; }
        if (raw[index] !== ',') syntaxError();
        index += 1;
        whitespace();
      }
      syntaxError();
    }
    if (character === 't') { literal('true'); return; }
    if (character === 'f') { literal('false'); return; }
    if (character === 'n') { literal('null'); return; }
    number();
  };

  whitespace();
  value(0);
  whitespace();
  if (index !== raw.length) syntaxError();
}

export type {
  BoundedJsonLimits,
  BoundedJsonParseOptions,
  BoundedJsonStringObserver,
  BoundedJsonStringToken,
};

export function parseBoundedJson(
  raw: string,
  options: BoundedJsonParseOptions,
): unknown {
  const label = options.label ?? 'Artefact input';
  if (typeof raw !== 'string') throw new TypeError(`${label} must be UTF-8 JSON text.`);
  const bytes = new TextEncoder().encode(raw).byteLength;
  if (bytes < 1 || bytes > options.maximumBytes) {
    throw new TypeError(`${label} must be between 1 byte and ${options.maximumBytes} bytes.`);
  }
  scanBoundedJson(raw, options.limits, undefined, options.observeStringLocation);
  try { return JSON.parse(raw) as unknown; } catch { return syntaxError(); }
}

export function parseBoundedJsonObject(
  raw: string,
  options: BoundedJsonParseOptions,
): UnknownRecord {
  const label = options.label ?? 'Artefact input';
  const parsed = parseBoundedJson(raw, options);
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new TypeError(`${label} must contain one JSON object.`);
  }
  return parsed as UnknownRecord;
}
