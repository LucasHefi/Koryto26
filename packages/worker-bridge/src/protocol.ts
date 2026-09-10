import { preflightExpandedCommand, preflightExpandedRequest } from './expanded-budget.ts';
import { preflightExpandedResponse } from './expanded-response-budget.ts';

export const WORKER_BRIDGE_PROTOCOL_VERSION = 1 as const;

export type JsonPrimitive = null | string | boolean | number;
export type JsonValue = JsonPrimitive | readonly JsonValue[] | JsonObject;
export type JsonObject = { readonly [key: string]: JsonValue };

export type ProtocolValidationCode = 'INVALID_MESSAGE' | 'UNSUPPORTED_VERSION';
export type ProtocolValidationError = {
  readonly code: ProtocolValidationCode;
  readonly message: string;
  readonly path?: string;
};

export type Result<T, E> = { readonly ok: true; readonly value: T } | { readonly ok: false; readonly error: E };

const ok = <T>(value: T): Result<T, never> => ({ ok: true, value });
const fail = (error: ProtocolValidationError): Result<never, ProtocolValidationError> => ({ ok: false, error });

export interface EngineCommand {
  readonly schemaVersion: 1;
  readonly kind: 'EngineCommand';
  readonly commandId: string;
  readonly idempotencyKey: string;
  readonly issuedAt: string;
  readonly expectedSequence: number;
  readonly type: string;
  readonly payload: JsonObject;
}

export type EngineCommandInput = Omit<EngineCommand, 'schemaVersion' | 'kind'>;

export interface EngineCommandRequest {
  readonly protocolVersion: typeof WORKER_BRIDGE_PROTOCOL_VERSION;
  readonly kind: 'EngineCommandRequest';
  readonly requestId: string;
  readonly sequence: number;
  readonly command: EngineCommand;
}

export type WorkerBridgeRequest = EngineCommandRequest;
/** Explicit name for the transport envelope consumed by worker adapters. */
export type EngineCommandTransportEnvelope = EngineCommandRequest;

export interface ViewModelEnvelope<TViewModel extends JsonValue = JsonValue> {
  readonly protocolVersion: typeof WORKER_BRIDGE_PROTOCOL_VERSION;
  readonly kind: 'ViewModelEnvelope';
  readonly requestId: string;
  readonly sequence: number;
  readonly stateHash: string;
  /** A deliberately projected snapshot. Canonical engine state never crosses this boundary. */
  readonly viewModel: TViewModel;
  /** Typed authoritative projection metadata, separate from the view model. */
  readonly projection?: JsonObject;
}

export interface ErrorEnvelope {
  readonly protocolVersion: typeof WORKER_BRIDGE_PROTOCOL_VERSION;
  readonly kind: 'ErrorEnvelope';
  readonly requestId: string;
  readonly sequence: number;
  readonly error: {
    readonly code: string;
    readonly message: string;
    readonly details?: JsonObject;
  };
}

export type WorkerBridgeResponse<TViewModel extends JsonValue = JsonValue> =
  | ViewModelEnvelope<TViewModel>
  | ErrorEnvelope;

export type EngineCommandRequestInput = {
  readonly requestId: string;
  readonly sequence: number;
  readonly command: EngineCommand;
};

export type ViewModelEnvelopeInput<TViewModel extends JsonValue = JsonValue> = {
  readonly requestId: string;
  readonly sequence: number;
  readonly stateHash: string;
  readonly viewModel: TViewModel;
  readonly projection?: JsonObject;
};

export type ErrorEnvelopeInput = {
  readonly requestId: string;
  readonly sequence: number;
  readonly error: {
    readonly code: string;
    readonly message: string;
    readonly details?: JsonObject;
  };
};

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

function ownData(record: Record<string, unknown>, key: string): unknown {
  const descriptor = Object.getOwnPropertyDescriptor(record, key)
  if (descriptor === undefined || !('value' in descriptor)) throw new Error(`Unsafe protocol field ${key}`)
  return descriptor.value
}

function validationError(message: string, path?: string): ProtocolValidationError {
  return path === undefined ? { code: 'INVALID_MESSAGE', message } : { code: 'INVALID_MESSAGE', message, path };
}

function rejectUnknownFields(record: Record<string, unknown>, allowed: readonly string[], path: string): Result<true, ProtocolValidationError> {
  if (Reflect.ownKeys(record).some((key) => typeof key !== 'string')) return fail(validationError('Symbol protocol fields are not valid.', path));
  const allowedFields = new Set(allowed);
  for (const key of Object.keys(record)) {
    if (!allowedFields.has(key)) {
      return fail(validationError(`Unknown protocol field ${key}.`, `${path}.${key}`));
    }
  }
  return ok(true);
}

function requiredString(record: Record<string, unknown>, key: string, path: string): Result<string, ProtocolValidationError> {
  const value = ownData(record, key);
  return typeof value === 'string' && value.length > 0
    ? ok(value)
    : fail(validationError(`Expected a non-empty string at ${path}.${key}.`, `${path}.${key}`));
}

function validNonNegativeInteger(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

function validPositiveInteger(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0;
}

function validateJsonValue(input: unknown, path = '$', ancestors = new Set<object>()): Result<JsonValue, ProtocolValidationError> {
  if (input === null || typeof input === 'string' || typeof input === 'boolean') return ok(input);
  if (typeof input === 'number') {
    return Number.isFinite(input) ? ok(input) : fail(validationError('JSON numbers must be finite.', path));
  }
  if (typeof input !== 'object') return fail(validationError('Value must be JSON-safe.', path));
  if (ancestors.has(input)) return fail(validationError('Cyclic values are not valid protocol payloads.', path));

  const nextAncestors = new Set(ancestors);
  nextAncestors.add(input);
  if (Array.isArray(input)) {
    if (Object.getPrototypeOf(input) !== Array.prototype) return fail(validationError('Arrays must have the default prototype.', path));
    const keys = Reflect.ownKeys(input);
    if (keys.some((key) => typeof key !== 'string')) return fail(validationError('Symbol JSON fields are not valid.', path));
    const lengthDescriptor = Object.getOwnPropertyDescriptor(input, 'length');
    if (lengthDescriptor === undefined || !('value' in lengthDescriptor) || !validNonNegativeInteger(lengthDescriptor.value)) {
      return fail(validationError('Arrays must have a valid data length.', path));
    }
    const length = lengthDescriptor.value;
    const indexedValues = new Map<number, unknown>();
    for (const key of keys) {
      if (key === 'length') continue;
      if (typeof key !== 'string') return fail(validationError('Symbol JSON fields are not valid.', path));
      if (!/^(0|[1-9]\d*)$/.test(key)) return fail(validationError('Arrays may contain only indexed JSON values.', `${path}.${key}`));
      const index = Number(key);
      if (!Number.isSafeInteger(index) || index >= length) return fail(validationError('Arrays must not contain out-of-range values.', `${path}[${key}]`));
      const descriptor = Object.getOwnPropertyDescriptor(input, key);
      if (descriptor === undefined || !('value' in descriptor)) return fail(validationError('Accessor JSON fields are not valid.', `${path}[${key}]`));
      indexedValues.set(index, descriptor.value);
    }
    const values: JsonValue[] = [];
    for (let index = 0; index < length; index += 1) {
      if (!indexedValues.has(index)) return fail(validationError('Sparse arrays are not valid JSON values.', `${path}[${index}]`));
      const result = validateJsonValue(indexedValues.get(index), `${path}[${index}]`, nextAncestors);
      if (result.ok === false) return result;
      values.push(result.value);
    }
    return ok(values as readonly JsonValue[]);
  }
  if (!isPlainObject(input)) return fail(validationError('Objects must be plain JSON objects.', path));

  const object: Record<string, JsonValue> = {};
  for (const key of Reflect.ownKeys(input)) {
    if (typeof key !== 'string') return fail(validationError('Symbol JSON fields are not valid.', path));
    const descriptor = Object.getOwnPropertyDescriptor(input, key);
    if (descriptor === undefined || !('value' in descriptor)) return fail(validationError('Accessor JSON fields are not valid.', `${path}.${key}`));
    const result = validateJsonValue(descriptor.value, `${path}.${key}`, nextAncestors);
    if (result.ok === false) return result;
    object[key] = result.value;
  }
  return ok(object as JsonObject);
}

function validateJsonObject(value: unknown, path: string): Result<JsonObject, ProtocolValidationError> {
  if (!isPlainObject(value)) return fail(validationError('Expected a plain JSON object.', path));
  const result = validateJsonValue(value, path);
  if (result.ok === false) return result;
  if (!isPlainObject(result.value)) return fail(validationError('Expected a plain JSON object.', path));
  return ok(result.value as JsonObject);
}

function validateExternalEnvelope(value: unknown): boolean {
  const clone = (globalThis as { structuredClone?: (value: unknown) => unknown }).structuredClone;
  if (typeof clone !== 'function') return false;
  try {
    clone(value);
    return true;
  } catch {
    return false;
  }
}

function hasSafeExternalShape(value: unknown, ancestors = new Set<object>()): boolean {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return true;
  if (typeof value === 'number') return Number.isFinite(value);
  if (typeof value !== 'object' || ancestors.has(value)) return false;
  const nextAncestors = new Set(ancestors);
  nextAncestors.add(value);
  let keys: readonly (string | symbol)[];
  try { keys = Reflect.ownKeys(value); } catch { return false; }
  if (Array.isArray(value)) {
    if (Object.getPrototypeOf(value) !== Array.prototype) return false;
    const length = Object.getOwnPropertyDescriptor(value, 'length');
    if (length === undefined || !('value' in length) || !validNonNegativeInteger(length.value)) return false;
    if (keys.length !== length.value + 1 || !keys.includes('length')) return false;
    for (let index = 0; index < length.value; index += 1) {
      const descriptor = Object.getOwnPropertyDescriptor(value, String(index));
      if (descriptor === undefined || !('value' in descriptor) || !hasSafeExternalShape(descriptor.value, nextAncestors)) return false;
    }
    return keys.every((key) => key === 'length' || (typeof key === 'string' && /^(0|[1-9]\d*)$/.test(key) && Number(key) < length.value));
  }
  if (!isPlainObject(value)) return false;
  for (const key of keys) {
    if (typeof key !== 'string') return false;
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    if (descriptor === undefined || !('value' in descriptor) || !hasSafeExternalShape(descriptor.value, nextAncestors)) return false;
  }
  return true;
}

function validateProtocolHeader(record: Record<string, unknown>, expectedKind: string): Result<true, ProtocolValidationError> {
  if (ownData(record, 'protocolVersion') !== WORKER_BRIDGE_PROTOCOL_VERSION) {
    return {
      ok: false,
      error: {
        code: 'UNSUPPORTED_VERSION',
        message: `Expected protocolVersion ${WORKER_BRIDGE_PROTOCOL_VERSION}.`,
        path: '$.protocolVersion',
      },
    };
  }
  if (ownData(record, 'kind') !== expectedKind) return fail(validationError(`Expected kind ${expectedKind}.`, '$.kind'));
  return ok(true);
}

export function parseEngineCommand(input: unknown): Result<EngineCommand, ProtocolValidationError> {
  try {
    const expanded = preflightExpandedCommand(input);
    if (expanded.status === 'invalid') return fail(validationError('Expanded command failed bounded data validation.', '$.command'));
    if (expanded.status === 'valid') input = expanded.value;
    if (!isPlainObject(input)) return fail(validationError('EngineCommand must be a plain object.', '$.command'));
    const fields = rejectUnknownFields(input, ['schemaVersion', 'kind', 'commandId', 'idempotencyKey', 'issuedAt', 'expectedSequence', 'type', 'payload'], '$.command');
    if (fields.ok === false) return fields;
    if (ownData(input, 'schemaVersion') !== 1 || ownData(input, 'kind') !== 'EngineCommand') {
      return fail(validationError('Expected EngineCommand schemaVersion 1 and kind EngineCommand.', '$.command'));
    }
    const commandId = requiredString(input, 'commandId', '$.command');
    if (commandId.ok === false) return commandId;
    const idempotencyKey = requiredString(input, 'idempotencyKey', '$.command');
    if (idempotencyKey.ok === false) return idempotencyKey;
    const issuedAt = requiredString(input, 'issuedAt', '$.command');
    if (issuedAt.ok === false) return issuedAt;
    const expectedSequence = ownData(input, 'expectedSequence')
    if (!validNonNegativeInteger(expectedSequence)) {
      return fail(validationError('expectedSequence must be a non-negative safe integer.', '$.command.expectedSequence'));
    }
    const type = requiredString(input, 'type', '$.command');
    if (type.ok === false) return type;
    const payload = validateJsonObject(ownData(input, 'payload'), '$.command.payload');
    if (payload.ok === false) return payload;
    return ok({
      schemaVersion: 1,
      kind: 'EngineCommand',
      commandId: commandId.value,
      idempotencyKey: idempotencyKey.value,
      issuedAt: issuedAt.value,
      expectedSequence,
      type: type.value,
      payload: payload.value,
    });
  } catch {
    return fail(validationError('EngineCommand could not be inspected safely.', '$.command'));
  }
}

function parseRequestRecord(record: Record<string, unknown>): Result<EngineCommandRequest, ProtocolValidationError> {
  const fields = rejectUnknownFields(record, ['protocolVersion', 'kind', 'requestId', 'sequence', 'command'], '$');
  if (fields.ok === false) return fields;
  const header = validateProtocolHeader(record, 'EngineCommandRequest');
  if (header.ok === false) return header;
  const requestId = requiredString(record, 'requestId', '$');
  if (requestId.ok === false) return requestId;
  const sequence = ownData(record, 'sequence')
  if (!validPositiveInteger(sequence)) return fail(validationError('sequence must be a positive safe integer.', '$.sequence'));
  const command = parseEngineCommand(ownData(record, 'command'));
  if (command.ok === false) return command;
  return ok({
    protocolVersion: WORKER_BRIDGE_PROTOCOL_VERSION,
    kind: 'EngineCommandRequest',
    requestId: requestId.value,
    sequence,
    command: command.value,
  });
}

function parseViewModelRecord(record: Record<string, unknown>): Result<ViewModelEnvelope, ProtocolValidationError> {
  const fields = rejectUnknownFields(record, ['protocolVersion', 'kind', 'requestId', 'sequence', 'stateHash', 'viewModel', 'projection'], '$');
  if (fields.ok === false) return fields;
  const header = validateProtocolHeader(record, 'ViewModelEnvelope');
  if (header.ok === false) return header;
  const requestId = requiredString(record, 'requestId', '$');
  if (requestId.ok === false) return requestId;
  const sequence = ownData(record, 'sequence')
  if (!validPositiveInteger(sequence)) return fail(validationError('sequence must be a positive safe integer.', '$.sequence'));
  const stateHash = requiredString(record, 'stateHash', '$');
  if (stateHash.ok === false) return stateHash;
  const viewModel = validateJsonValue(ownData(record, 'viewModel'), '$.viewModel');
  if (viewModel.ok === false) return viewModel;
  let projection: JsonObject | undefined;
  const rawProjection = Object.prototype.hasOwnProperty.call(record, 'projection') ? ownData(record, 'projection') : undefined;
  if (rawProjection !== undefined) {
    const parsedProjection = validateJsonObject(rawProjection, '$.projection');
    if (parsedProjection.ok === false) return parsedProjection;
    projection = parsedProjection.value;
  }
  return ok({
    protocolVersion: WORKER_BRIDGE_PROTOCOL_VERSION,
    kind: 'ViewModelEnvelope',
    requestId: requestId.value,
    sequence,
    stateHash: stateHash.value,
    viewModel: viewModel.value,
    ...(projection === undefined ? {} : { projection }),
  });
}

function parseErrorRecord(record: Record<string, unknown>): Result<ErrorEnvelope, ProtocolValidationError> {
  const fields = rejectUnknownFields(record, ['protocolVersion', 'kind', 'requestId', 'sequence', 'error'], '$');
  if (fields.ok === false) return fields;
  const header = validateProtocolHeader(record, 'ErrorEnvelope');
  if (header.ok === false) return header;
  const requestId = requiredString(record, 'requestId', '$');
  if (requestId.ok === false) return requestId;
  const sequence = ownData(record, 'sequence');
  if (!validPositiveInteger(sequence)) return fail(validationError('sequence must be a positive safe integer.', '$.sequence'));
  const rawError = ownData(record, 'error');
  if (!isPlainObject(rawError)) return fail(validationError('error must be a plain object.', '$.error'));
  const errorFields = rejectUnknownFields(rawError, ['code', 'message', 'details'], '$.error');
  if (errorFields.ok === false) return errorFields;
  const code = requiredString(rawError, 'code', '$.error');
  if (code.ok === false) return code;
  const message = requiredString(rawError, 'message', '$.error');
  if (message.ok === false) return message;
  let details: JsonObject | undefined;
  const rawDetails = Object.prototype.hasOwnProperty.call(rawError, 'details') ? ownData(rawError, 'details') : undefined;
  if (rawDetails !== undefined) {
    const parsedDetails = validateJsonObject(rawDetails, '$.error.details');
    if (parsedDetails.ok === false) return parsedDetails;
    details = parsedDetails.value;
  }
  const error = details === undefined ? { code: code.value, message: message.value } : { code: code.value, message: message.value, details };
  return ok({
    protocolVersion: WORKER_BRIDGE_PROTOCOL_VERSION,
    kind: 'ErrorEnvelope',
    requestId: requestId.value,
    sequence,
    error,
  });
}

export function createEngineCommand(input: EngineCommandInput): EngineCommand {
  return { schemaVersion: 1, kind: 'EngineCommand', ...input };
}

export function createEngineCommandRequest(input: EngineCommandRequestInput): EngineCommandRequest {
  return {
    protocolVersion: WORKER_BRIDGE_PROTOCOL_VERSION,
    kind: 'EngineCommandRequest',
    ...input,
  };
}

export function createViewModelEnvelope<TViewModel extends JsonValue>(input: ViewModelEnvelopeInput<TViewModel>): ViewModelEnvelope<TViewModel> {
  return {
    protocolVersion: WORKER_BRIDGE_PROTOCOL_VERSION,
    kind: 'ViewModelEnvelope',
    ...input,
  };
}

export function createErrorEnvelope(input: ErrorEnvelopeInput): ErrorEnvelope {
  return {
    protocolVersion: WORKER_BRIDGE_PROTOCOL_VERSION,
    kind: 'ErrorEnvelope',
    ...input,
  };
}

export function parseWorkerBridgeRequest(input: unknown): Result<WorkerBridgeRequest, ProtocolValidationError> {
  try {
    const expanded = preflightExpandedRequest(input);
    if (expanded.status === 'invalid') return fail(validationError('Expanded request failed bounded data validation.'));
    if (expanded.status === 'valid') input = expanded.value;
    if (!isPlainObject(input)) return fail(validationError('Worker bridge request must be a plain object.'));
    if (!hasSafeExternalShape(input) || !validateExternalEnvelope(input)) return fail(validationError('Worker bridge request is not cloneable.'));
    const parsed = parseRequestRecord(input);
    if (parsed.ok === false) return parsed;
    return parsed;
  } catch {
    return fail(validationError('Worker bridge request could not be inspected safely.'));
  }
}

export const parseEngineCommandTransportEnvelope = parseWorkerBridgeRequest;

export function parseWorkerBridgeResponse(input: unknown): Result<WorkerBridgeResponse, ProtocolValidationError> {
  try {
    const expanded = preflightExpandedResponse(input);
    if (expanded.status === 'invalid') return fail(validationError('Expanded response failed bounded data validation.'));
    if (expanded.status === 'valid') input = expanded.value;
    if (!isPlainObject(input)) return fail(validationError('Worker bridge response must be a plain object.'));
    if (!hasSafeExternalShape(input) || !validateExternalEnvelope(input)) return fail(validationError('Worker bridge response is not cloneable.'));
    const kind = ownData(input, 'kind')
    const parsed = kind === 'ViewModelEnvelope'
      ? parseViewModelRecord(input)
      : kind === 'ErrorEnvelope'
        ? parseErrorRecord(input)
        : fail(validationError('Expected kind ViewModelEnvelope or ErrorEnvelope.', '$.kind'));
    if (parsed.ok === false) return parsed;
    return parsed;
  } catch {
    return fail(validationError('Worker bridge response could not be inspected safely.'));
  }
}

export function isWorkerBridgeRequest(input: unknown): input is WorkerBridgeRequest {
  return parseWorkerBridgeRequest(input).ok;
}

export function isWorkerBridgeResponse(input: unknown): input is WorkerBridgeResponse {
  return parseWorkerBridgeResponse(input).ok;
}

/** Builds a response from worker-owned state while exposing only the projected snapshot. */
export function projectSnapshot<TCanonicalState, TViewModel extends JsonValue>(input: {
  readonly requestId: string;
  readonly sequence: number;
  readonly stateHash: string;
  readonly state: TCanonicalState;
  readonly project: (state: TCanonicalState) => TViewModel;
}): ViewModelEnvelope<TViewModel> {
  return createViewModelEnvelope({
    requestId: input.requestId,
    sequence: input.sequence,
    stateHash: input.stateHash,
    viewModel: input.project(input.state),
  });
}
