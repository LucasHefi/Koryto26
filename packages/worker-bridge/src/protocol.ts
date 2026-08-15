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

type EmptyPayload = Record<string, never>;

export interface AdvanceCommand extends EngineCommandFields {
  readonly type: 'advance';
  readonly payload: { readonly unit: 'day' | 'month'; readonly amount: number };
}

export interface AdjustTreasuryCommand extends EngineCommandFields {
  readonly type: 'adjust-treasury';
  readonly payload: { readonly delta: number };
}

export interface SetPausedCommand extends EngineCommandFields {
  readonly type: 'set-paused';
  readonly payload: { readonly paused: boolean };
}

export interface AdjustScoreCommand extends EngineCommandFields {
  readonly type: 'adjust-score';
  readonly payload: { readonly delta: number };
}

export interface OpenAgendaCommand extends EngineCommandFields, OpenAgendaIntent {
  readonly payload: EmptyPayload;
}

export interface OpenNegotiationCommand extends EngineCommandFields {
  readonly type: 'open-negotiation';
  readonly payload: EmptyPayload;
}

export interface MakeOfferCommand extends EngineCommandFields {
  readonly type: 'make-offer';
  readonly payload: { readonly offerId: string; readonly actorId: string; readonly subject: string; readonly expiresOn: string };
}

export interface RespondToOfferCommand extends EngineCommandFields {
  readonly type: 'respond-to-offer';
  readonly payload: { readonly offerId: string };
}

export type NegotiationIntent = OpenNegotiationCommand | MakeOfferCommand | RespondToOfferCommand;

export type LegacyEngineCommand = AdvanceCommand | AdjustTreasuryCommand | SetPausedCommand | AdjustScoreCommand;
/** Compatibility name for the finite legacy command set; unknown commands are not accepted. */
export type GenericEngineCommand = LegacyEngineCommand;
export type EngineCommand = OpenAgendaCommand | NegotiationIntent | LegacyEngineCommand;

type WithoutEnvelope<T> = T extends EngineCommand ? Omit<T, 'schemaVersion' | 'kind'> : never;
export type EngineCommandInput = WithoutEnvelope<EngineCommand>;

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

function hasOwn(record: Record<string, unknown>, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(record, key);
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
  if (!hasOwn(record, key)) return fail(validationError(`Expected a non-empty string at ${path}.${key}.`, `${path}.${key}`));
  const value = record[key];
  return typeof value === 'string' && value.trim().length > 0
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
  if (!hasOwn(record, 'protocolVersion') || !hasOwn(record, 'kind')) {
    return fail(validationError(`Expected protocolVersion ${WORKER_BRIDGE_PROTOCOL_VERSION} and kind ${expectedKind}.`, '$'));
  }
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
  const requiredFields = ['schemaVersion', 'kind', 'commandId', 'idempotencyKey', 'issuedAt', 'expectedSequence', 'type', 'payload'];
  if (requiredFields.some((key) => !hasOwn(input, key))) return fail(validationError('EngineCommand is missing a required field.', '$.command'));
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
  const commandFields = {
    schemaVersion: 1,
    kind: 'EngineCommand',
    commandId: commandId.value,
    idempotencyKey: idempotencyKey.value,
    issuedAt: issuedAt.value,
    expectedSequence: input.expectedSequence,
  } as const;
  const exactPayload = (keys: readonly string[]): boolean => Object.keys(payload.value).length === keys.length && keys.every((key) => Object.prototype.hasOwnProperty.call(payload.value, key));
  switch (type.value) {
    case 'open-agenda':
    case 'open-negotiation':
      return Object.keys(payload.value).length === 0
        ? ok({ ...commandFields, type: type.value, payload: {} })
        : fail(validationError(`${type.value} payload must be an empty object.`, '$.command.payload'));
    case 'advance':
      return exactPayload(['unit', 'amount']) && (payload.value.unit === 'day' || payload.value.unit === 'month') && typeof payload.value.amount === 'number'
        ? ok({ ...commandFields, type: 'advance', payload: { unit: payload.value.unit, amount: payload.value.amount } })
        : fail(validationError('advance payload is malformed.', '$.command.payload'));
    case 'adjust-treasury':
    case 'adjust-score':
      return exactPayload(['delta']) && typeof payload.value.delta === 'number'
        ? ok({ ...commandFields, type: type.value, payload: { delta: payload.value.delta } })
        : fail(validationError(`${type.value} payload is malformed.`, '$.command.payload'));
    case 'set-paused':
      return exactPayload(['paused']) && typeof payload.value.paused === 'boolean'
        ? ok({ ...commandFields, type: 'set-paused', payload: { paused: payload.value.paused } })
        : fail(validationError('set-paused payload is malformed.', '$.command.payload'));
    case 'make-offer':
      return exactPayload(['offerId', 'actorId', 'subject', 'expiresOn']) && !keysAreNotStrings(payload.value, ['offerId', 'actorId', 'subject', 'expiresOn'])
        ? ok({ ...commandFields, type: 'make-offer', payload: { offerId: payload.value.offerId as string, actorId: payload.value.actorId as string, subject: payload.value.subject as string, expiresOn: payload.value.expiresOn as string } })
        : fail(validationError('make-offer payload is malformed.', '$.command.payload'));
    case 'respond-to-offer':
      return exactPayload(['offerId']) && !keysAreNotStrings(payload.value, ['offerId'])
        ? ok({ ...commandFields, type: 'respond-to-offer', payload: { offerId: payload.value.offerId as string } })
        : fail(validationError('respond-to-offer payload is malformed.', '$.command.payload'));
    default:
      return fail(validationError(`Unsupported EngineCommand type ${type.value}.`, '$.command.type'));
  }
}

function keysAreNotStrings(record: JsonObject, keys: readonly string[]): boolean {
  return keys.some((key) => typeof record[key] !== 'string' || (record[key] as string).trim().length === 0);
}

function parseRequestRecord(record: Record<string, unknown>): Result<EngineCommandRequest, ProtocolValidationError> {
  const fields = rejectUnknownFields(record, ['protocolVersion', 'kind', 'requestId', 'sequence', 'command'], '$');
  if (fields.ok === false) return fields;
  if (['protocolVersion', 'kind', 'requestId', 'sequence', 'command'].some((key) => !hasOwn(record, key))) return fail(validationError('EngineCommandRequest is missing a required field.', '$'));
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
  if (['protocolVersion', 'kind', 'requestId', 'sequence', 'stateHash', 'viewModel'].some((key) => !hasOwn(record, key))) return fail(validationError('ViewModelEnvelope is missing a required field.', '$'));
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
  if (['protocolVersion', 'kind', 'requestId', 'sequence', 'error'].some((key) => !hasOwn(record, key))) return fail(validationError('ErrorEnvelope is missing a required field.', '$'));
  const header = validateProtocolHeader(record, 'ErrorEnvelope');
  if (header.ok === false) return header;
  const requestId = requiredString(record, 'requestId', '$');
  if (requestId.ok === false) return requestId;
  if (!validPositiveInteger(record.sequence)) return fail(validationError('sequence must be a positive safe integer.', '$.sequence'));
  if (!isPlainObject(record.error)) return fail(validationError('error must be a plain object.', '$.error'));
  if (!hasOwn(record.error, 'code') || !hasOwn(record.error, 'message')) return fail(validationError('ErrorEnvelope error is missing a required field.', '$.error'));
  const errorFields = rejectUnknownFields(record.error, ['code', 'message', 'details'], '$.error');
  if (errorFields.ok === false) return errorFields;
  const code = requiredString(record.error, 'code', '$.error');
  if (code.ok === false) return code;
  const message = requiredString(record.error, 'message', '$.error');
  if (message.ok === false) return message;
  let details: JsonObject | undefined;
  if (hasOwn(record.error, 'details')) {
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
  return { schemaVersion: 1, kind: 'EngineCommand', ...input } as EngineCommand;
}

export function createOpenAgendaCommand(input: Omit<EngineCommandInput, 'type' | 'payload'>): OpenAgendaCommand {
  return { schemaVersion: 1, kind: 'EngineCommand', ...input, type: 'open-agenda', payload: {} };
}

export function createOpenNegotiationCommand(input: Omit<EngineCommandInput, 'type' | 'payload'>): OpenNegotiationCommand {
  return { schemaVersion: 1, kind: 'EngineCommand', ...input, type: 'open-negotiation', payload: {} };
}

export function createMakeOfferCommand(input: Omit<MakeOfferCommand, 'schemaVersion' | 'kind' | 'type'>): MakeOfferCommand {
  return { schemaVersion: 1, kind: 'EngineCommand', ...input, type: 'make-offer' };
}

export function createRespondToOfferCommand(input: Omit<RespondToOfferCommand, 'schemaVersion' | 'kind' | 'type'>): RespondToOfferCommand {
  return { schemaVersion: 1, kind: 'EngineCommand', ...input, type: 'respond-to-offer' };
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
  if (!hasOwn(input, 'kind')) return fail(validationError('Expected kind ViewModelEnvelope or ErrorEnvelope.', '$.kind'));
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
