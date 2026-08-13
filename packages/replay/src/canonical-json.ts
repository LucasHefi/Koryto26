/** JSON values accepted by the replay wire format. Object keys are canonicalized on serialization. */
export type JsonPrimitive = string | number | boolean | null;
export type JsonValue = JsonPrimitive | JsonValue[] | { [key: string]: JsonValue };

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return false;
  }
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

function jsonError(path: string, message: string): TypeError {
  return new TypeError(`Cannot canonicalize JSON at ${path}: ${message}`);
}

function isFiniteNumber(value: number): boolean {
  return value === value && value !== Infinity && value !== -Infinity;
}

function normalize(value: unknown, path: string, ancestors: object[]): JsonValue {
  if (value === null) {
    return null;
  }
  if (typeof value === 'string') {
    return value;
  }
  if (typeof value === 'boolean') {
    return value;
  }
  if (typeof value === 'number') {
    if (!isFiniteNumber(value)) {
      throw jsonError(path, 'numbers must be finite');
    }
    return value;
  }
  if (typeof value !== 'object') {
    throw jsonError(path, 'value must be JSON-safe');
  }
  if (ancestors.indexOf(value) !== -1) {
    throw jsonError(path, 'cyclic structures are not supported');
  }
  ancestors.push(value);

  try {
    if (Array.isArray(value)) {
      return value.map((item, index) => normalize(item, `${path}[${index}]`, ancestors));
    }
    if (!isPlainObject(value)) {
      throw jsonError(path, 'only plain objects and arrays are supported');
    }

    const result: Record<string, JsonValue> = {};
    for (const key of Object.keys(value).sort()) {
      result[key] = normalize(value[key], `${path}.${key}`, ancestors);
    }
    return result;
  } finally {
    ancestors.pop();
  }
}

/** Return a JSON-safe deep copy whose object keys are visited in lexical order. */
export function normalizeJson(value: unknown): JsonValue {
  return normalize(value, '$', []);
}

function stringify(value: JsonValue): string {
  if (value === null || typeof value === 'string' || typeof value === 'boolean' || typeof value === 'number') {
    const encoded = JSON.stringify(value);
    if (encoded === undefined) {
      throw new TypeError('Canonical JSON serialization returned undefined.');
    }
    return encoded;
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => stringify(item)).join(',')}]`;
  }
  return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${stringify(value[key]!)}`).join(',')}}`;
}

/** Serialize JSON deterministically; object insertion order never affects the result. */
export function canonicalStringify(value: unknown): string {
  return stringify(normalizeJson(value));
}
