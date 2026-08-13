import { tryEntityId, tryISODate, type EntityId, type ISODate } from './identifiers.js';
import { isJsonObject, validateJsonSafe, type JsonObject, type JsonValue } from './json.js';
import { err, isFailure, ok, type ContractError, type Result } from './result.js';
import { tryNonNegativeInteger, type NonNegativeInteger } from './units.js';

type UnknownRecord = { readonly [key: string]: unknown };
type ErrorFactory = (message: string, path?: string) => ContractError;

export interface EngineCommand {
  readonly schemaVersion: 1;
  readonly kind: 'EngineCommand';
  readonly commandId: EntityId;
  readonly idempotencyKey: EntityId;
  readonly issuedAt: ISODate;
  readonly expectedSequence: NonNegativeInteger;
  readonly type: string;
  readonly payload: JsonObject;
}

export interface DomainEvent {
  readonly schemaVersion: 1;
  readonly kind: 'DomainEvent';
  readonly eventId: EntityId;
  readonly occurredAt: ISODate;
  readonly sequence: NonNegativeInteger;
  readonly type: string;
  readonly payload: JsonObject;
  readonly causedByCommandId?: EntityId;
}

export interface TickResult {
  readonly schemaVersion: 1;
  readonly kind: 'TickResult';
  readonly tickId: EntityId;
  readonly fromSequence: NonNegativeInteger;
  readonly toSequence: NonNegativeInteger;
  readonly events: readonly DomainEvent[];
  readonly stateHash: string;
}

export interface ViewModelEnvelope<TViewModel extends JsonValue = JsonValue> {
  readonly schemaVersion: 1;
  readonly kind: 'ViewModelEnvelope';
  readonly sequence: NonNegativeInteger;
  readonly generatedAt: ISODate;
  readonly stateHash: string;
  readonly viewModel: TViewModel;
}

function isRecord(value: unknown): value is UnknownRecord {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function makeError(code: ContractError['code'], message: string, path?: string): ContractError {
  return path === undefined ? { code, message } : { code, message, path };
}

const commandError: ErrorFactory = (message, path) => makeError('INVALID_COMMAND', message, path);
const eventError: ErrorFactory = (message, path) => makeError('INVALID_EVENT', message, path);
const tickError: ErrorFactory = (message, path) => makeError('INVALID_TICK_RESULT', message, path);
const viewModelError: ErrorFactory = (message, path) => makeError('INVALID_VIEW_MODEL', message, path);

function requiredString(record: UnknownRecord, key: string, error: ErrorFactory): Result<string, ContractError> {
  const value = record[key];
  if (typeof value !== 'string' || value.length === 0) {
    return err(error('Expected a non-empty string.', `$.${key}`));
  }
  return ok(value);
}

function parseJsonObject(value: unknown, path: string, error: ErrorFactory): Result<JsonObject, ContractError> {
  const json = validateJsonSafe(value);
  if (json.ok === false) {
    return err(error(json.error.message, path));
  }
  if (!isJsonObject(json.value)) {
    return err(error('Expected a JSON object.', path));
  }
  return ok(json.value);
}

function parseEntityId(record: UnknownRecord, key: string, error: ErrorFactory): Result<EntityId, ContractError> {
  const result = tryEntityId(record[key]);
  if (isFailure(result)) {
    return err(error(result.error.message, `$.${key}`));
  }
  return ok(result.value);
}

function parseISODate(record: UnknownRecord, key: string, error: ErrorFactory): Result<ISODate, ContractError> {
  const result = tryISODate(record[key]);
  if (isFailure(result)) {
    return err(error(result.error.message, `$.${key}`));
  }
  return ok(result.value);
}

function parseSequence(record: UnknownRecord, key: string, error: ErrorFactory): Result<NonNegativeInteger, ContractError> {
  const result = tryNonNegativeInteger(record[key]);
  if (isFailure(result)) {
    return err(error(result.error.message, `$.${key}`));
  }
  return ok(result.value);
}

function parseKind(record: UnknownRecord, expected: string, error: ErrorFactory): Result<true, ContractError> {
  if (record.schemaVersion !== 1 || record.kind !== expected) {
    return err(error(`Expected schemaVersion 1 and kind ${expected}.`, '$'));
  }
  return ok(true);
}

export function parseEngineCommand(input: unknown): Result<EngineCommand, ContractError> {
  if (!isRecord(input)) return err(commandError('EngineCommand must be a plain object.', '$'));
  const kind = parseKind(input, 'EngineCommand', commandError);
  if (kind.ok === false) return err(kind.error);

  const commandId = parseEntityId(input, 'commandId', commandError);
  if (isFailure(commandId)) return err(commandId.error);
  const idempotencyKey = parseEntityId(input, 'idempotencyKey', commandError);
  if (isFailure(idempotencyKey)) return err(idempotencyKey.error);
  const issuedAt = parseISODate(input, 'issuedAt', commandError);
  if (isFailure(issuedAt)) return err(issuedAt.error);
  const expectedSequence = parseSequence(input, 'expectedSequence', commandError);
  if (isFailure(expectedSequence)) return err(expectedSequence.error);
  const type = requiredString(input, 'type', commandError);
  if (isFailure(type)) return err(type.error);
  const payload = parseJsonObject(input.payload, '$.payload', commandError);
  if (isFailure(payload)) return err(payload.error);

  return ok({
    schemaVersion: 1,
    kind: 'EngineCommand',
    commandId: commandId.value,
    idempotencyKey: idempotencyKey.value,
    issuedAt: issuedAt.value,
    expectedSequence: expectedSequence.value,
    type: type.value,
    payload: payload.value,
  });
}

export function parseDomainEvent(input: unknown): Result<DomainEvent, ContractError> {
  if (!isRecord(input)) return err(eventError('DomainEvent must be a plain object.', '$'));
  const kind = parseKind(input, 'DomainEvent', eventError);
  if (kind.ok === false) return err(kind.error);

  const eventId = parseEntityId(input, 'eventId', eventError);
  if (isFailure(eventId)) return err(eventId.error);
  const occurredAt = parseISODate(input, 'occurredAt', eventError);
  if (isFailure(occurredAt)) return err(occurredAt.error);
  const sequence = parseSequence(input, 'sequence', eventError);
  if (isFailure(sequence)) return err(sequence.error);
  const type = requiredString(input, 'type', eventError);
  if (isFailure(type)) return err(type.error);
  const payload = parseJsonObject(input.payload, '$.payload', eventError);
  if (isFailure(payload)) return err(payload.error);

  let causedByCommandId: EntityId | undefined;
  if (input.causedByCommandId !== undefined) {
    const parsed = tryEntityId(input.causedByCommandId);
    if (isFailure(parsed)) return err(eventError(parsed.error.message, '$.causedByCommandId'));
    causedByCommandId = parsed.value;
  }

  const base = {
    schemaVersion: 1 as const,
    kind: 'DomainEvent' as const,
    eventId: eventId.value,
    occurredAt: occurredAt.value,
    sequence: sequence.value,
    type: type.value,
    payload: payload.value,
  };
  return causedByCommandId === undefined ? ok(base) : ok({ ...base, causedByCommandId });
}

export function parseTickResult(input: unknown): Result<TickResult, ContractError> {
  if (!isRecord(input)) return err(tickError('TickResult must be a plain object.', '$'));
  const kind = parseKind(input, 'TickResult', tickError);
  if (kind.ok === false) return err(kind.error);

  const tickId = parseEntityId(input, 'tickId', tickError);
  if (isFailure(tickId)) return err(tickId.error);
  const fromSequence = parseSequence(input, 'fromSequence', tickError);
  if (isFailure(fromSequence)) return err(fromSequence.error);
  const toSequence = parseSequence(input, 'toSequence', tickError);
  if (isFailure(toSequence)) return err(toSequence.error);
  if (toSequence.value < fromSequence.value) return err(tickError('toSequence must not be less than fromSequence.', '$.toSequence'));
  if (!Array.isArray(input.events)) return err(tickError('Expected an array of DomainEvent values.', '$.events'));

  const events: DomainEvent[] = [];
  for (let index = 0; index < input.events.length; index += 1) {
    const event = parseDomainEvent(input.events[index]);
    if (isFailure(event)) {
      const nestedPath = event.error.path === undefined ? '' : event.error.path.slice(1);
      return err(tickError(event.error.message, `$.events[${index}]${nestedPath}`));
    }
    events.push(event.value);
  }

  const stateHash = requiredString(input, 'stateHash', tickError);
  if (isFailure(stateHash)) return err(stateHash.error);
  return ok({
    schemaVersion: 1,
    kind: 'TickResult',
    tickId: tickId.value,
    fromSequence: fromSequence.value,
    toSequence: toSequence.value,
    events,
    stateHash: stateHash.value,
  });
}

export function parseViewModelEnvelope(input: unknown): Result<ViewModelEnvelope<JsonValue>, ContractError> {
  if (!isRecord(input)) return err(viewModelError('ViewModelEnvelope must be a plain object.', '$'));
  const kind = parseKind(input, 'ViewModelEnvelope', viewModelError);
  if (kind.ok === false) return err(kind.error);

  const sequence = parseSequence(input, 'sequence', viewModelError);
  if (isFailure(sequence)) return err(sequence.error);
  const generatedAt = parseISODate(input, 'generatedAt', viewModelError);
  if (isFailure(generatedAt)) return err(generatedAt.error);
  const stateHash = requiredString(input, 'stateHash', viewModelError);
  if (isFailure(stateHash)) return err(stateHash.error);
  const viewModel = validateJsonSafe(input.viewModel);
  if (isFailure(viewModel)) return err(viewModelError(viewModel.error.message, '$.viewModel'));

  return ok({
    schemaVersion: 1,
    kind: 'ViewModelEnvelope',
    sequence: sequence.value,
    generatedAt: generatedAt.value,
    stateHash: stateHash.value,
    viewModel: viewModel.value,
  });
}

export function isEngineCommand(input: unknown): input is EngineCommand {
  return parseEngineCommand(input).ok;
}

export function isDomainEvent(input: unknown): input is DomainEvent {
  return parseDomainEvent(input).ok;
}

export function isTickResult(input: unknown): input is TickResult {
  return parseTickResult(input).ok;
}

export function isViewModelEnvelope(input: unknown): input is ViewModelEnvelope<JsonValue> {
  return parseViewModelEnvelope(input).ok;
}
