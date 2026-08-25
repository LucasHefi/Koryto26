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

export interface ProposeLegislationCommand extends EngineCommandFields {
  readonly type: 'propose-legislation';
  readonly payload: {
    readonly proposalId: string;
    readonly title: string;
    readonly kind: 'ordinary' | 'budget';
    readonly institution: string;
    readonly resources: number;
    readonly implementationLagDays: number;
  };
}

export interface OpenMediaCommand extends EngineCommandFields {
  readonly type: 'open-media';
  readonly payload: EmptyPayload;
}

export interface PublishMediaCommand extends EngineCommandFields {
  readonly type: 'publish-media';
  readonly payload: { readonly mediaId: string; readonly headline: string; readonly sourceLabel: string };
}

export interface CampaignActionCommand extends EngineCommandFields {
  readonly type: 'campaign-action';
  readonly payload: { readonly actionId: string; readonly kind: 'rally' | 'canvass' | 'media' | 'policy' | 'debate' | 'fundraiser'; readonly cost: number; readonly influence: number };
}

export interface PublishPollCommand extends EngineCommandFields {
  readonly type: 'publish-poll';
  readonly payload: { readonly pollId: string; readonly subjectId: string; readonly share: number; readonly marginOfError: number; readonly sampleSize: number; readonly sourceLabel: string };
}

export interface StartElectionCommand extends EngineCommandFields {
  readonly type: 'start-election';
  readonly payload: EmptyPayload;
}

export interface ResolveElectionCommand extends EngineCommandFields {
  readonly type: 'resolve-election';
  readonly payload: EmptyPayload;
}

export type NegotiationIntent = OpenNegotiationCommand | MakeOfferCommand | RespondToOfferCommand;
export type LegislationIntent = ProposeLegislationCommand;
export type MediaElectionIntent = OpenMediaCommand | PublishMediaCommand | CampaignActionCommand | PublishPollCommand | StartElectionCommand | ResolveElectionCommand;

export type LegacyEngineCommand = AdvanceCommand | AdjustTreasuryCommand | SetPausedCommand | AdjustScoreCommand;
/** Compatibility name for the finite legacy command set; unknown commands are not accepted. */
export type GenericEngineCommand = LegacyEngineCommand;
export type EngineCommand = OpenAgendaCommand | NegotiationIntent | LegislationIntent | MediaElectionIntent | LegacyEngineCommand;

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

type OwnDataProperty =
  | { readonly safe: false }
  | { readonly safe: true; readonly present: false }
  | { readonly safe: true; readonly present: true; readonly value: unknown };

function readOwnDataProperty(value: object, key: string): OwnDataProperty {
  try {
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    if (descriptor === undefined) return { safe: true, present: false };
    if (!Object.prototype.hasOwnProperty.call(descriptor, 'value')) return { safe: false };
    return { safe: true, present: true, value: descriptor.value };
  } catch {
    return { safe: false };
  }
}

function safeOwnKeys(value: object): readonly PropertyKey[] | undefined {
  try {
    return Reflect.ownKeys(value);
  } catch {
    return undefined;
  }
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null) return false;
  try {
    if (Array.isArray(value)) return false;
    const prototype = Object.getPrototypeOf(value);
    return prototype === Object.prototype || prototype === null;
  } catch {
    return false;
  }
}

function hasOwn(record: Record<string, unknown>, key: string): boolean {
  const property = readOwnDataProperty(record, key);
  return property.safe && property.present;
}

function ownValue(record: Record<string, unknown>, key: string): unknown {
  const property = readOwnDataProperty(record, key);
  return property.safe && property.present ? property.value : undefined;
}

function validationError(message: string, path?: string): ProtocolValidationError {
  return path === undefined ? { code: 'INVALID_MESSAGE', message } : { code: 'INVALID_MESSAGE', message, path };
}

function rejectUnknownFields(record: Record<string, unknown>, allowed: readonly string[], path: string): Result<true, ProtocolValidationError> {
  const allowedFields = new Set(allowed);
  const ownKeys = safeOwnKeys(record);
  if (ownKeys === undefined) return fail(validationError('Protocol object could not be inspected safely.', path));
  for (const key of ownKeys) {
    const field = typeof key === 'string' ? key : String(key);
    const property = typeof key === 'string' ? readOwnDataProperty(record, key) : undefined;
    if (property === undefined || !property.safe) {
      return fail(validationError(`Protocol field ${field} must be a data property.`, `${path}.${field}`));
    }
    if (!allowedFields.has(field)) {
      return fail(validationError(`Unknown protocol field ${field}.`, `${path}.${field}`));
    }
  }
  return ok(true);
}

function requiredString(record: Record<string, unknown>, key: string, path: string): Result<string, ProtocolValidationError> {
  const property = readOwnDataProperty(record, key);
  if (!property.safe || !property.present) return fail(validationError(`Expected a non-empty string at ${path}.${key}.`, `${path}.${key}`));
  const value = property.value;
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
  let inputIsArray = false;
  try {
    inputIsArray = Array.isArray(input);
  } catch {
    return fail(validationError('Value could not be inspected safely.', path));
  }
  if (inputIsArray) {
    const length = readOwnDataProperty(input, 'length');
    if (!length.safe || !length.present || !validNonNegativeInteger(length.value)) {
      return fail(validationError('Arrays must expose a safe length.', path));
    }
    const values: JsonValue[] = [];
    for (let index = 0; index < length.value; index += 1) {
      const item = readOwnDataProperty(input, String(index));
      if (!item.safe || !item.present) return fail(validationError('Array items must be data properties.', `${path}[${index}]`));
      const result = validateJsonValue(item.value, `${path}[${index}]`, nextAncestors);
      if (result.ok === false) return result;
      values.push(result.value);
    }
    return ok(values as readonly JsonValue[]);
  }
  if (!isPlainObject(input)) return fail(validationError('Objects must be plain JSON objects.', path));

  const object: Record<string, JsonValue> = {};
  const ownKeys = safeOwnKeys(input);
  if (ownKeys === undefined) return fail(validationError('Object could not be inspected safely.', path));
  for (const key of ownKeys) {
    if (typeof key !== 'string') return fail(validationError('JSON objects may only contain string keys.', path));
    const property = readOwnDataProperty(input, key);
    if (!property.safe || !property.present) return fail(validationError('Object fields must be data properties.', `${path}.${key}`));
    const result = validateJsonValue(property.value, `${path}.${key}`, nextAncestors);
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
  const protocolVersion = readOwnDataProperty(record, 'protocolVersion');
  const kind = readOwnDataProperty(record, 'kind');
  if (!protocolVersion.safe || !protocolVersion.present || !kind.safe || !kind.present) {
    return fail(validationError(`Expected protocolVersion ${WORKER_BRIDGE_PROTOCOL_VERSION} and kind ${expectedKind}.`, '$'));
  }
  if (protocolVersion.value !== WORKER_BRIDGE_PROTOCOL_VERSION) {
    return {
      ok: false,
      error: {
        code: 'UNSUPPORTED_VERSION',
        message: `Expected protocolVersion ${WORKER_BRIDGE_PROTOCOL_VERSION}.`,
        path: '$.protocolVersion',
      },
    };
  }
  if (kind.value !== expectedKind) return fail(validationError(`Expected kind ${expectedKind}.`, '$.kind'));
  return ok(true);
}

export function parseEngineCommand(input: unknown): Result<EngineCommand, ProtocolValidationError> {
  if (!isPlainObject(input)) return fail(validationError('EngineCommand must be a plain object.', '$.command'));
  const fields = rejectUnknownFields(input, ['schemaVersion', 'kind', 'commandId', 'idempotencyKey', 'issuedAt', 'expectedSequence', 'type', 'payload'], '$.command');
  if (fields.ok === false) return fields;
  const requiredFields = ['schemaVersion', 'kind', 'commandId', 'idempotencyKey', 'issuedAt', 'expectedSequence', 'type', 'payload'];
  if (requiredFields.some((key) => !hasOwn(input, key))) return fail(validationError('EngineCommand is missing a required field.', '$.command'));
  const schemaVersion = ownValue(input, 'schemaVersion');
  const kind = ownValue(input, 'kind');
  if (schemaVersion !== 1 || kind !== 'EngineCommand') {
    return fail(validationError('Expected EngineCommand schemaVersion 1 and kind EngineCommand.', '$.command'));
  }
  const commandId = requiredString(input, 'commandId', '$.command');
  if (commandId.ok === false) return commandId;
  const idempotencyKey = requiredString(input, 'idempotencyKey', '$.command');
  if (idempotencyKey.ok === false) return idempotencyKey;
  const issuedAt = requiredString(input, 'issuedAt', '$.command');
  if (issuedAt.ok === false) return issuedAt;
  const expectedSequence = ownValue(input, 'expectedSequence');
  if (!validNonNegativeInteger(expectedSequence)) {
    return fail(validationError('expectedSequence must be a non-negative safe integer.', '$.command.expectedSequence'));
  }
  const type = requiredString(input, 'type', '$.command');
  if (type.ok === false) return type;
  const payload = validateJsonObject(ownValue(input, 'payload'), '$.command.payload');
  if (payload.ok === false) return payload;
  const commandFields = {
    schemaVersion: 1,
    kind: 'EngineCommand',
    commandId: commandId.value,
    idempotencyKey: idempotencyKey.value,
    issuedAt: issuedAt.value,
    expectedSequence,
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
    case 'propose-legislation':
      return exactPayload(['proposalId', 'title', 'kind', 'institution', 'resources', 'implementationLagDays'])
        && !keysAreNotStrings(payload.value, ['proposalId', 'title', 'institution'])
        && (payload.value.kind === 'ordinary' || payload.value.kind === 'budget')
        && typeof payload.value.resources === 'number'
        && Number.isSafeInteger(payload.value.resources)
        && payload.value.resources >= 0
        && typeof payload.value.implementationLagDays === 'number'
        && Number.isSafeInteger(payload.value.implementationLagDays)
        && payload.value.implementationLagDays > 0
        ? ok({
          ...commandFields,
          type: 'propose-legislation',
          payload: {
            proposalId: payload.value.proposalId as string,
            title: payload.value.title as string,
            kind: payload.value.kind,
            institution: payload.value.institution as string,
            resources: payload.value.resources,
            implementationLagDays: payload.value.implementationLagDays,
          },
        })
        : fail(validationError('propose-legislation payload is malformed.', '$.command.payload'));
    case 'open-media':
    case 'start-election':
    case 'resolve-election':
      return Object.keys(payload.value).length === 0
        ? ok({ ...commandFields, type: type.value, payload: {} })
        : fail(validationError(`${type.value} payload must be an empty object.`, '$.command.payload'));
    case 'publish-media':
      return exactPayload(['mediaId', 'headline', 'sourceLabel']) && !keysAreNotStrings(payload.value, ['mediaId', 'headline', 'sourceLabel'])
        ? ok({ ...commandFields, type: 'publish-media', payload: { mediaId: payload.value.mediaId as string, headline: payload.value.headline as string, sourceLabel: payload.value.sourceLabel as string } })
        : fail(validationError('publish-media payload is malformed.', '$.command.payload'));
    case 'campaign-action':
      return exactPayload(['actionId', 'kind', 'cost', 'influence'])
        && !keysAreNotStrings(payload.value, ['actionId'])
        && typeof payload.value.kind === 'string'
        && ['rally', 'canvass', 'media', 'policy', 'debate', 'fundraiser'].includes(payload.value.kind)
        && typeof payload.value.cost === 'number' && Number.isSafeInteger(payload.value.cost) && payload.value.cost >= 0
        && typeof payload.value.influence === 'number' && Number.isSafeInteger(payload.value.influence) && payload.value.influence >= 0
        ? ok({ ...commandFields, type: 'campaign-action', payload: { actionId: payload.value.actionId as string, kind: payload.value.kind as CampaignActionCommand['payload']['kind'], cost: payload.value.cost, influence: payload.value.influence } })
        : fail(validationError('campaign-action payload is malformed.', '$.command.payload'));
    case 'publish-poll':
      return exactPayload(['pollId', 'subjectId', 'share', 'marginOfError', 'sampleSize', 'sourceLabel'])
        && !keysAreNotStrings(payload.value, ['pollId', 'subjectId', 'sourceLabel'])
        && typeof payload.value.share === 'number' && Number.isFinite(payload.value.share) && payload.value.share >= 0 && payload.value.share <= 100
        && typeof payload.value.marginOfError === 'number' && Number.isFinite(payload.value.marginOfError) && payload.value.marginOfError >= 0
        && typeof payload.value.sampleSize === 'number' && Number.isSafeInteger(payload.value.sampleSize) && payload.value.sampleSize > 0
        ? ok({ ...commandFields, type: 'publish-poll', payload: { pollId: payload.value.pollId as string, subjectId: payload.value.subjectId as string, share: payload.value.share, marginOfError: payload.value.marginOfError, sampleSize: payload.value.sampleSize, sourceLabel: payload.value.sourceLabel as string } })
        : fail(validationError('publish-poll payload is malformed.', '$.command.payload'));
    default:
      return fail(validationError(`Unsupported EngineCommand type ${type.value}.`, '$.command.type'));
  }
}

function keysAreNotStrings(record: JsonObject, keys: readonly string[]): boolean {
  return keys.some((key) => {
    const value = ownValue(record, key);
    return typeof value !== 'string' || value.trim().length === 0;
  });
}

function parseRequestRecord(record: Record<string, unknown>): Result<EngineCommandRequest, ProtocolValidationError> {
  const fields = rejectUnknownFields(record, ['protocolVersion', 'kind', 'requestId', 'sequence', 'command'], '$');
  if (fields.ok === false) return fields;
  if (['protocolVersion', 'kind', 'requestId', 'sequence', 'command'].some((key) => !hasOwn(record, key))) return fail(validationError('EngineCommandRequest is missing a required field.', '$'));
  const header = validateProtocolHeader(record, 'EngineCommandRequest');
  if (header.ok === false) return header;
  const requestId = requiredString(record, 'requestId', '$');
  if (requestId.ok === false) return requestId;
  const sequence = ownValue(record, 'sequence');
  if (!validPositiveInteger(sequence)) return fail(validationError('sequence must be a positive safe integer.', '$.sequence'));
  const command = parseEngineCommand(ownValue(record, 'command'));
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
  const fields = rejectUnknownFields(record, ['protocolVersion', 'kind', 'requestId', 'sequence', 'stateHash', 'viewModel'], '$');
  if (fields.ok === false) return fields;
  if (['protocolVersion', 'kind', 'requestId', 'sequence', 'stateHash', 'viewModel'].some((key) => !hasOwn(record, key))) return fail(validationError('ViewModelEnvelope is missing a required field.', '$'));
  const header = validateProtocolHeader(record, 'ViewModelEnvelope');
  if (header.ok === false) return header;
  const requestId = requiredString(record, 'requestId', '$');
  if (requestId.ok === false) return requestId;
  const sequence = ownValue(record, 'sequence');
  if (!validPositiveInteger(sequence)) return fail(validationError('sequence must be a positive safe integer.', '$.sequence'));
  const stateHash = requiredString(record, 'stateHash', '$');
  if (stateHash.ok === false) return stateHash;
  const viewModel = validateJsonValue(ownValue(record, 'viewModel'), '$.viewModel');
  if (viewModel.ok === false) return viewModel;
  return ok({
    protocolVersion: WORKER_BRIDGE_PROTOCOL_VERSION,
    kind: 'ViewModelEnvelope',
    requestId: requestId.value,
    sequence,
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
  const sequence = ownValue(record, 'sequence');
  if (!validPositiveInteger(sequence)) return fail(validationError('sequence must be a positive safe integer.', '$.sequence'));
  const errorRecord = ownValue(record, 'error');
  if (!isPlainObject(errorRecord)) return fail(validationError('error must be a plain object.', '$.error'));
  if (!hasOwn(errorRecord, 'code') || !hasOwn(errorRecord, 'message')) return fail(validationError('ErrorEnvelope error is missing a required field.', '$.error'));
  const errorFields = rejectUnknownFields(errorRecord, ['code', 'message', 'details'], '$.error');
  if (errorFields.ok === false) return errorFields;
  const code = requiredString(errorRecord, 'code', '$.error');
  if (code.ok === false) return code;
  const message = requiredString(errorRecord, 'message', '$.error');
  if (message.ok === false) return message;
  let details: JsonObject | undefined;
  if (hasOwn(errorRecord, 'details')) {
    const parsedDetails = validateJsonObject(ownValue(errorRecord, 'details'), '$.error.details');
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

export function createProposeLegislationCommand(input: Omit<ProposeLegislationCommand, 'schemaVersion' | 'kind' | 'type'>): ProposeLegislationCommand {
  return { schemaVersion: 1, kind: 'EngineCommand', ...input, type: 'propose-legislation' };
}

export function createOpenMediaCommand(input: Omit<OpenMediaCommand, 'schemaVersion' | 'kind' | 'type'>): OpenMediaCommand {
  return { schemaVersion: 1, kind: 'EngineCommand', ...input, type: 'open-media', payload: {} };
}

export function createPublishMediaCommand(input: Omit<PublishMediaCommand, 'schemaVersion' | 'kind' | 'type'>): PublishMediaCommand {
  return { schemaVersion: 1, kind: 'EngineCommand', ...input, type: 'publish-media' };
}

export function createCampaignActionCommand(input: Omit<CampaignActionCommand, 'schemaVersion' | 'kind' | 'type'>): CampaignActionCommand {
  return { schemaVersion: 1, kind: 'EngineCommand', ...input, type: 'campaign-action' };
}

export function createPublishPollCommand(input: Omit<PublishPollCommand, 'schemaVersion' | 'kind' | 'type'>): PublishPollCommand {
  return { schemaVersion: 1, kind: 'EngineCommand', ...input, type: 'publish-poll' };
}

export function createStartElectionCommand(input: Omit<StartElectionCommand, 'schemaVersion' | 'kind' | 'type'>): StartElectionCommand {
  return { schemaVersion: 1, kind: 'EngineCommand', ...input, type: 'start-election', payload: {} };
}

export function createResolveElectionCommand(input: Omit<ResolveElectionCommand, 'schemaVersion' | 'kind' | 'type'>): ResolveElectionCommand {
  return { schemaVersion: 1, kind: 'EngineCommand', ...input, type: 'resolve-election', payload: {} };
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
    if (!isPlainObject(input)) return fail(validationError('Worker bridge request must be a plain object.'));
    return parseRequestRecord(input);
  } catch {
    return fail(validationError('Worker bridge request could not be validated safely.'));
  }
}

export const parseEngineCommandTransportEnvelope = parseWorkerBridgeRequest;

export function parseWorkerBridgeResponse(input: unknown): Result<WorkerBridgeResponse, ProtocolValidationError> {
  try {
    if (!isPlainObject(input)) return fail(validationError('Worker bridge response must be a plain object.'));
    const kind = ownValue(input, 'kind');
    if (!hasOwn(input, 'kind')) return fail(validationError('Expected kind ViewModelEnvelope or ErrorEnvelope.', '$.kind'));
    if (kind === 'ViewModelEnvelope') return parseViewModelRecord(input);
    if (kind === 'ErrorEnvelope') return parseErrorRecord(input);
    return fail(validationError('Expected kind ViewModelEnvelope or ErrorEnvelope.', '$.kind'));
  } catch {
    return fail(validationError('Worker bridge response could not be validated safely.'));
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
