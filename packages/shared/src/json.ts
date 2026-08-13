import { err, isFailure, ok, type ContractError, type Result } from './result.js';

export type JsonPrimitive = string | number | boolean | null;
export type JsonValue = JsonPrimitive | readonly JsonValue[] | JsonObject;
export interface JsonObject {
  readonly [key: string]: JsonValue;
}

type UnknownRecord = { readonly [key: string]: unknown };

function isPlainRecord(value: unknown): value is UnknownRecord {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

function invalidJson(message: string, path: string): ContractError {
  return { code: 'INVALID_JSON', message, path };
}

function validateJsonValue(value: unknown, path: string, ancestors: object[]): Result<JsonValue, ContractError> {
  if (value === null) {
    return ok<JsonValue>(null);
  }
  if (typeof value === 'string') {
    return ok<JsonValue>(value);
  }
  if (typeof value === 'boolean') {
    return ok<JsonValue>(value);
  }
  if (typeof value === 'number') {
    return value === value && value !== Infinity && value !== -Infinity
      ? ok<JsonValue>(value)
      : err(invalidJson('JSON numbers must be finite.', path));
  }
  if (typeof value !== 'object') {
    return err(invalidJson('Value is not JSON-safe.', path));
  }
  if (ancestors.indexOf(value) !== -1) {
    return err(invalidJson('Cyclic structures are not JSON-safe.', path));
  }
  ancestors.push(value);

  if (Array.isArray(value)) {
    const items: JsonValue[] = [];
    for (let index = 0; index < value.length; index += 1) {
      const item = validateJsonValue(value[index], `${path}[${index}]`, ancestors);
      if (isFailure(item)) {
        ancestors.splice(ancestors.indexOf(value), 1);
        return err(item.error);
      }
      items.push(item.value);
    }
    ancestors.splice(ancestors.indexOf(value), 1);
    return ok(items);
  }

  if (!isPlainRecord(value)) {
    ancestors.splice(ancestors.indexOf(value), 1);
    return err(invalidJson('Only plain objects are JSON-safe.', path));
  }

  const result: Record<string, JsonValue> = {};
  for (const key of Object.keys(value)) {
    const item = validateJsonValue(value[key], `${path}.${key}`, ancestors);
    if (isFailure(item)) {
      ancestors.splice(ancestors.indexOf(value), 1);
      return err(item.error);
    }
    result[key] = item.value;
  }
  ancestors.splice(ancestors.indexOf(value), 1);
  return ok(result);
}

export function validateJsonSafe(value: unknown): Result<JsonValue, ContractError> {
  return validateJsonValue(value, '$', []);
}

export function isJsonObject(value: JsonValue): value is JsonObject {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function jsonString(value: JsonValue): string {
  const encoded = JSON.stringify(value);
  if (encoded === undefined) {
    throw new TypeError('Value could not be serialized as JSON.');
  }
  return encoded;
}

function canonicalStringify(value: JsonValue): string {
  if (value === null || typeof value === 'string' || typeof value === 'boolean' || typeof value === 'number') {
    return jsonString(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => canonicalStringify(item)).join(',')}]`;
  }
  const objectValue = value as JsonObject;
  const entries = Object.keys(objectValue)
    .sort()
    .map((key) => `${JSON.stringify(key)}:${canonicalStringify(objectValue[key]!)}`);
  return `{${entries.join(',')}}`;
}

export function serializeDeterministic(value: unknown): Result<string, ContractError> {
  const validated = validateJsonSafe(value);
  if (isFailure(validated)) {
    if (validated.error.path === undefined) {
      return err({ code: 'SERIALIZATION_ERROR', message: validated.error.message });
    }
    return err({ code: 'SERIALIZATION_ERROR', message: validated.error.message, path: validated.error.path });
  }
  return ok(canonicalStringify(validated.value));
}

export function parseJsonText(text: string): Result<JsonValue, ContractError> {
  try {
    const parsed: unknown = JSON.parse(text);
    return validateJsonSafe(parsed);
  } catch {
    return err({ code: 'INVALID_JSON', message: 'Input is not valid JSON.', path: '$' });
  }
}
