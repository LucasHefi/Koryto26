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

interface EngineCommandFields {
  readonly schemaVersion: 1;
  readonly kind: 'EngineCommand';
  readonly commandId: string;
  readonly idempotencyKey: string;
  readonly issuedAt: string;
  readonly expectedSequence: number;
}

/** Typed intent for the first political phase boundary. */
export interface OpenAgendaIntent {
  readonly type: 'open-agenda';
}

export type OpenAgendaCommand = EngineCommandFields & OpenAgendaIntent & { readonly payload: Record<string, never> };
export type GenericEngineCommand = EngineCommandFields & { readonly type: string; readonly payload: JsonObject };
export type EngineCommand = OpenAgendaCommand | GenericEngineCommand;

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

function validationError(message: string, path?: string): ProtocolValidationError {
  return path === undefined ? { code: 'INVALID_MESSAGE', message } : { code: 'INVALID_MESSAGE', message, path };
}

function rejectUnknownFields(record: Record<string, unknown>, allowed: readonly string[], path: string): Result<true, ProtocolValidationError> {
  const allowedFields = new Set(allowed);
  for (const key of Object.keys(record)) {
    if (!allowedFields.has(key)) {
      return fail(validationError(`Unknown protocol field ${key}.`, `${path}.${key}`));
    }
  }
  return ok(true);
}

function requiredString(record: Record<string, unknown>, key: string, path: string): Result<string, ProtocolValidationError> {
  const value = record[key];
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
    const values: JsonValue[] = [];
    for (let index = 0; index < input.length; index += 1) {
      const result = validateJsonValue(input[index], `${path}[${index}]`, nextAncestors);
      if (result.ok === false) return result;
      values.push(result.value);
    }
    return ok(values as readonly JsonValue[]);
  }
  if (!isPlainObject(input)) return fail(validationError('Objects must be plain JSON objects.', path));

  const object: Record<string, JsonValue> = {};
  for (const [key, value] of Object.entries(input)) {
    const result = validateJsonValue(value, `${path}.${key}`, nextAncestors);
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

function validateProtocolHeader(record: Record<string, unknown>, expectedKind: string): Result<true, ProtocolValidationError> {
  if (record.protocolVersion !== WORKER_BRIDGE_PROTOCOL_VERSION) {
    return {
      ok: false,
      error: {
        code: 'UNSUPPORTED_VERSION',
        message: `Expected protocolVersion ${WORKER_BRIDGE_PROTOCOL_VERSION}.`,
        path: '$.protocolVersion',
      },
    };
  }
  if (record.kind !== expectedKind) return fail(validationError(`Expected kind ${expectedKind}.`, '$.kind'));
  return ok(true);
}

export function parseEngineCommand(input: unknown): Result<EngineCommand, ProtocolValidationError> {
  if (!isPlainObject(input)) return fail(validationError('EngineCommand must be a plain object.', '$.command'));
  const fields = rejectUnknownFields(input, ['schemaVersion', 'kind', 'commandId', 'idempotencyKey', 'issuedAt', 'expectedSequence', 'type', 'payload'], '$.command');
  if (fields.ok === false) return fields;
  if (input.schemaVersion !== 1 || input.kind !== 'EngineCommand') {
    return fail(validationError('Expected EngineCommand schemaVersion 1 and kind EngineCommand.', '$.command'));
  }
  const commandId = requiredString(input, 'commandId', '$.command');
  if (commandId.ok === false) return commandId;
  const idempotencyKey = requiredString(input, 'idempotencyKey', '$.command');
  if (idempotencyKey.ok === false) return idempotencyKey;
  const issuedAt = requiredString(input, 'issuedAt', '$.command');
  if (issuedAt.ok === false) return issuedAt;
  if (!validNonNegativeInteger(input.expectedSequence)) {
    return fail(validationError('expectedSequence must be a non-negative safe integer.', '$.command.expectedSequence'));
  }
  const type = requiredString(input, 'type', '$.command');
  if (type.ok === false) return type;
  const payload = validateJsonObject(input.payload, '$.command.payload');
  if (payload.ok === false) return payload;
  if (type.value === 'open-agenda' && Object.keys(payload.value).length !== 0) {
    return fail(validationError('open-agenda payload must be an empty object.', '$.command.payload'));
  }
  return ok({
    schemaVersion: 1,
    kind: 'EngineCommand',
    commandId: commandId.value,
    idempotencyKey: idempotencyKey.value,
    issuedAt: issuedAt.value,
    expectedSequence: input.expectedSequence,
    type: type.value,
    payload: payload.value,
  });
}

function parseRequestRecord(record: Record<string, unknown>): Result<EngineCommandRequest, ProtocolValidationError> {
  const fields = rejectUnknownFields(record, ['protocolVersion', 'kind', 'requestId', 'sequence', 'command'], '$');
  if (fields.ok === false) return fields;
  const header = validateProtocolHeader(record, 'EngineCommandRequest');
  if (header.ok === false) return header;
  const requestId = requiredString(record, 'requestId', '$');
  if (requestId.ok === false) return requestId;
  if (!validPositiveInteger(record.sequence)) return fail(validationError('sequence must be a positive safe integer.', '$.sequence'));
  const command = parseEngineCommand(record.command);
  if (command.ok === false) return command;
  return ok({
    protocolVersion: WORKER_BRIDGE_PROTOCOL_VERSION,
    kind: 'EngineCommandRequest',
    requestId: requestId.value,
    sequence: record.sequence,
    command: command.value,
  });
}

function parseViewModelRecord(record: Record<string, unknown>): Result<ViewModelEnvelope, ProtocolValidationError> {
  const fields = rejectUnknownFields(record, ['protocolVersion', 'kind', 'requestId', 'sequence', 'stateHash', 'viewModel'], '$');
  if (fields.ok === false) return fields;
  const header = validateProtocolHeader(record, 'ViewModelEnvelope');
  if (header.ok === false) return header;
  const requestId = requiredString(record, 'requestId', '$');
  if (requestId.ok === false) return requestId;
  if (!validPositiveInteger(record.sequence)) return fail(validationError('sequence must be a positive safe integer.', '$.sequence'));
  const stateHash = requiredString(record, 'stateHash', '$');
  if (stateHash.ok === false) return stateHash;
  const viewModel = validateJsonValue(record.viewModel, '$.viewModel');
  if (viewModel.ok === false) return viewModel;
  return ok({
    protocolVersion: WORKER_BRIDGE_PROTOCOL_VERSION,
    kind: 'ViewModelEnvelope',
    requestId: requestId.value,
    sequence: record.sequence,
    stateHash: stateHash.value,
    viewModel: viewModel.value,
  });
}

function parseErrorRecord(record: Record<string, unknown>): Result<ErrorEnvelope, ProtocolValidationError> {
  const fields = rejectUnknownFields(record, ['protocolVersion', 'kind', 'requestId', 'sequence', 'error'], '$');
  if (fields.ok === false) return fields;
  const header = validateProtocolHeader(record, 'ErrorEnvelope');
  if (header.ok === false) return header;
  const requestId = requiredString(record, 'requestId', '$');
  if (requestId.ok === false) return requestId;
  if (!validPositiveInteger(record.sequence)) return fail(validationError('sequence must be a positive safe integer.', '$.sequence'));
  if (!isPlainObject(record.error)) return fail(validationError('error must be a plain object.', '$.error'));
  const errorFields = rejectUnknownFields(record.error, ['code', 'message', 'details'], '$.error');
  if (errorFields.ok === false) return errorFields;
  const code = requiredString(record.error, 'code', '$.error');
  if (code.ok === false) return code;
  const message = requiredString(record.error, 'message', '$.error');
  if (message.ok === false) return message;
  let details: JsonObject | undefined;
  if (record.error.details !== undefined) {
    const parsedDetails = validateJsonObject(record.error.details, '$.error.details');
    if (parsedDetails.ok === false) return parsedDetails;
    details = parsedDetails.value;
  }
  const error = details === undefined ? { code: code.value, message: message.value } : { code: code.value, message: message.value, details };
  return ok({
    protocolVersion: WORKER_BRIDGE_PROTOCOL_VERSION,
    kind: 'ErrorEnvelope',
    requestId: requestId.value,
    sequence: record.sequence,
    error,
  });
}

export function createEngineCommand(input: EngineCommandInput): EngineCommand {
  return { schemaVersion: 1, kind: 'EngineCommand', ...input };
}

export function createOpenAgendaCommand(input: Omit<EngineCommandInput, 'type' | 'payload'>): OpenAgendaCommand {
  return { schemaVersion: 1, kind: 'EngineCommand', ...input, type: 'open-agenda', payload: {} };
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
  if (!isPlainObject(input)) return fail(validationError('Worker bridge request must be a plain object.'));
  return parseRequestRecord(input);
}

export const parseEngineCommandTransportEnvelope = parseWorkerBridgeRequest;

export function parseWorkerBridgeResponse(input: unknown): Result<WorkerBridgeResponse, ProtocolValidationError> {
  if (!isPlainObject(input)) return fail(validationError('Worker bridge response must be a plain object.'));
  if (input.kind === 'ViewModelEnvelope') return parseViewModelRecord(input);
  if (input.kind === 'ErrorEnvelope') return parseErrorRecord(input);
  return fail(validationError('Expected kind ViewModelEnvelope or ErrorEnvelope.', '$.kind'));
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
