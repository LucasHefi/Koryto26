export const SAVE_SCHEMA_VERSION = 1 as const;
import { normalizeJsonValue, RESOURCE_LIMIT_MESSAGE } from '../../save-io/src/schema.ts';

export type JsonPrimitive = string | number | boolean | null;
export type JsonValue = JsonPrimitive | readonly JsonValue[] | JsonObject;
export interface JsonObject {
  readonly [key: string]: JsonValue;
}

export interface SaveEnvelope<
  TSnapshot extends JsonValue = JsonValue,
  TCommand extends JsonValue = JsonValue,
> {
  readonly schemaVersion: typeof SAVE_SCHEMA_VERSION;
  readonly kind: 'SaveEnvelope';
  readonly engineVersion: string;
  readonly scenarioPackHash: string;
  readonly rulePackVersion: string;
  readonly gameDate: string;
  readonly rootSeed: string;
  readonly snapshot: TSnapshot;
  readonly commands: readonly TCommand[];
  readonly checksum: string;
}

export type SaveEnvelopeInput<
  TSnapshot extends JsonValue = JsonValue,
  TCommand extends JsonValue = JsonValue,
> = Omit<SaveEnvelope<TSnapshot, TCommand>, 'schemaVersion' | 'kind' | 'checksum'>;

export type SaveErrorCode =
  | 'RESOURCE_LIMIT_EXCEEDED'
  | 'INVALID_ENVELOPE'
  | 'UNSUPPORTED_SCHEMA_VERSION'
  | 'INVALID_FIELD'
  | 'INVALID_JSON'
  | 'INVALID_GAME_DATE'
  | 'CHECKSUM_MISMATCH'
  | 'STALE_WRITE'
  | 'REPOSITORY_ERROR';

export interface SaveError {
  readonly code: SaveErrorCode;
  readonly message: string;
  readonly path?: string;
}

export type Result<T, E = SaveError> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly error: E };

function isFailure<T, E>(result: Result<T, E>): result is { readonly ok: false; readonly error: E } {
  return result.ok === false;
}

export interface SaveRepository<
  TSnapshot extends JsonValue = JsonValue,
  TCommand extends JsonValue = JsonValue,
> {
  /** Read committed records; individual records may be malformed after a crash. */
  readonly readAll: () => Promise<readonly unknown[]>;
  /** Atomically make this envelope the current committed save. */
  readonly replace: (envelope: SaveEnvelope<TSnapshot, TCommand>) => Promise<void>;
  /** Read the current valid save and its monotonic coordination head atomically. */
  readonly readSnapshot?: () => Promise<SaveSnapshot<TSnapshot, TCommand>>;
  /** Replace only if both expected head values still match. */
  readonly commit?: (
    envelope: SaveEnvelope<TSnapshot, TCommand>,
    expectedRevision: number,
    expectedChecksum: string | null,
  ) => Promise<SaveCommit<TSnapshot, TCommand>>;
}

export interface SaveSnapshot<TSnapshot extends JsonValue = JsonValue, TCommand extends JsonValue = JsonValue> {
  readonly envelope: SaveEnvelope<TSnapshot, TCommand> | null;
  readonly revision: number;
  readonly checksum: string | null;
}

export interface SaveCommit<TSnapshot extends JsonValue = JsonValue, TCommand extends JsonValue = JsonValue> {
  readonly envelope: SaveEnvelope<TSnapshot, TCommand>;
  readonly revision: number;
  readonly checksum: string;
}

export class SaveConflictError extends Error {
  public readonly code = 'STALE_WRITE' as const;
  public readonly expectedRevision: number;
  public readonly expectedChecksum: string | null;
  public readonly actualRevision: number;
  public readonly actualChecksum: string | null;

  public constructor(expectedRevision: number, expectedChecksum: string | null, actualRevision: number, actualChecksum: string | null) {
    super('Save writer is stale; the repository head changed before commit.');
    this.name = 'SaveConflictError';
    this.expectedRevision = expectedRevision;
    this.expectedChecksum = expectedChecksum;
    this.actualRevision = actualRevision;
    this.actualChecksum = actualChecksum;
  }
}

const ISO_DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;
const FNV_OFFSET_BASIS = 0xcbf29ce484222325n;
const FNV_PRIME = 0x100000001b3n;
const UINT64_MASK = 0xffffffffffffffffn;
const ENVELOPE_KEYS = new Set([
  'schemaVersion',
  'kind',
  'engineVersion',
  'scenarioPackHash',
  'rulePackVersion',
  'gameDate',
  'rootSeed',
  'snapshot',
  'commands',
  'checksum',
]);
const SAVE_INPUT_KEYS = new Set([
  'engineVersion',
  'scenarioPackHash',
  'rulePackVersion',
  'gameDate',
  'rootSeed',
  'snapshot',
  'commands',
]);

type UnknownRecord = { readonly [key: string]: unknown };

function isPlainRecord(value: unknown): value is UnknownRecord {
  try {
    if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
    const prototype = Object.getPrototypeOf(value);
    return prototype === Object.prototype || prototype === null;
  } catch {
    return false;
  }
}

function ownDataKeys(value: object): readonly string[] | null {
  try {
    const keys = Reflect.ownKeys(value);
    const stringKeys: string[] = [];
    for (const key of keys) {
      if (typeof key !== 'string') return null;
      const descriptor = Object.getOwnPropertyDescriptor(value, key);
      if (descriptor === undefined || !('value' in descriptor)) return null;
      stringKeys.push(key);
    }
    return stringKeys;
  } catch {
    return null;
  }
}

function readOwnDataProperty(value: object, key: string): { readonly present: boolean; readonly value?: unknown } | null {
  try {
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    if (descriptor === undefined) return { present: false };
    if (!('value' in descriptor)) return null;
    return { present: true, value: descriptor.value };
  } catch {
    return null;
  }
}

function error(code: SaveErrorCode, message: string, path?: string): SaveError {
  return path === undefined ? { code, message } : { code, message, path };
}

function isValidCalendarDate(value: string): boolean {
  const match = ISO_DATE_PATTERN.exec(value);
  if (match === null) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (month < 1 || month > 12 || day < 1) return false;
  const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  const daysInMonth = month === 2
    ? (leap ? 29 : 28)
    : ([4, 6, 9, 11].indexOf(month) !== -1 ? 30 : 31);
  return day <= daysInMonth;
}

function validateJson(value: unknown, path: string): Result<JsonValue> {
  try {
    return { ok: true, value: normalizeJsonValue(value, path) };
  } catch (caught: unknown) {
    if (caught instanceof Error && 'code' in caught && (caught as { code?: unknown }).code === 'RESOURCE_LIMIT_EXCEEDED') {
      return { ok: false, error: error('RESOURCE_LIMIT_EXCEEDED', RESOURCE_LIMIT_MESSAGE) };
    }
    if (caught instanceof Error) return { ok: false, error: error('INVALID_JSON', caught.message, path) };
    return { ok: false, error: error('INVALID_JSON', 'Value is not JSON-safe.', path) };
  }
}

function canonicalStringify(value: JsonValue): string {
  if (value === null || typeof value === 'string' || typeof value === 'boolean' || typeof value === 'number') {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map(canonicalStringify).join(',')}]`;
  }
  const objectValue = value as JsonObject;
  return `{${Object.keys(objectValue).sort().map((key) => `${JSON.stringify(key)}:${canonicalStringify(objectValue[key]!)}`).join(',')}}`;
}

function hash64(value: string): string {
  let hash = FNV_OFFSET_BASIS;
  for (let index = 0; index < value.length; index += 1) {
    hash ^= BigInt(value.charCodeAt(index));
    hash = (hash * FNV_PRIME) & UINT64_MASK;
  }
  return hash.toString(16).padStart(16, '0');
}

function checksumPayload(envelope: Omit<SaveEnvelope, 'checksum'>): JsonObject {
  return {
    schemaVersion: envelope.schemaVersion,
    kind: envelope.kind,
    engineVersion: envelope.engineVersion,
    scenarioPackHash: envelope.scenarioPackHash,
    rulePackVersion: envelope.rulePackVersion,
    gameDate: envelope.gameDate,
    rootSeed: envelope.rootSeed,
    snapshot: envelope.snapshot,
    commands: envelope.commands,
  };
}

export function computeSaveChecksum(envelope: Omit<SaveEnvelope, 'checksum'>): string {
  const validatedEnvelope = validateJson(envelope, '$');
  if (isFailure(validatedEnvelope)) {
    throw new SaveValidationError(validatedEnvelope.error);
  }
  const validated = validateJson(checksumPayload(validatedEnvelope.value as Omit<SaveEnvelope, 'checksum'>), '$');
  if (isFailure(validated)) {
    throw new SaveValidationError(validated.error);
  }
  return `fnv1a64:${hash64(canonicalStringify(validated.value))}`;
}

export class SaveValidationError extends Error {
  public readonly code: SaveErrorCode;
  public readonly path: string | undefined;

  public constructor(saveError: SaveError) {
    super(saveError.message);
    this.name = 'SaveValidationError';
    this.code = saveError.code;
    this.path = saveError.path;
  }
}

function assertInputString(record: UnknownRecord, key: string): string {
  const property = readOwnDataProperty(record, key);
  const value = property?.value;
  if (typeof value !== 'string' || value.length === 0) {
    throw new SaveValidationError(error('INVALID_FIELD', 'Expected a non-empty string.', `$.${key}`));
  }
  return value;
}

function normalizeSafeInput<TSnapshot extends JsonValue, TCommand extends JsonValue>(
  input: UnknownRecord,
): Omit<SaveEnvelope<TSnapshot, TCommand>, 'checksum'> {
  if (!isPlainRecord(input)) {
    throw new SaveValidationError(error('INVALID_ENVELOPE', 'SaveEnvelope input must be a plain object.', '$'));
  }
  const keys = ownDataKeys(input);
  if (keys === null) {
    throw new SaveValidationError(error('INVALID_ENVELOPE', 'SaveEnvelope input must contain only own data properties.', '$'));
  }
  for (const key of keys) {
    if (SAVE_INPUT_KEYS.has(key)) continue;
    throw new SaveValidationError(error('INVALID_ENVELOPE', `Unknown SaveEnvelope input field: ${key}.`, `$.${key}`));
  }
  const engineVersion = assertInputString(input, 'engineVersion');
  const scenarioPackHash = assertInputString(input, 'scenarioPackHash');
  const rulePackVersion = assertInputString(input, 'rulePackVersion');
  const rootSeed = assertInputString(input, 'rootSeed');
  const gameDate = assertInputString(input, 'gameDate');
  if (!isValidCalendarDate(gameDate)) {
    throw new SaveValidationError(error('INVALID_GAME_DATE', 'gameDate must be a valid YYYY-MM-DD date.', '$.gameDate'));
  }

  const snapshotProperty = readOwnDataProperty(input, 'snapshot');
  const commandsProperty = readOwnDataProperty(input, 'commands');
  if (snapshotProperty === null || !snapshotProperty.present || commandsProperty === null || !commandsProperty.present) {
    throw new SaveValidationError(error('INVALID_ENVELOPE', 'SaveEnvelope input must contain only own data properties.', '$'));
  }
  if (!Array.isArray(commandsProperty.value)) {
    throw new SaveValidationError(error('INVALID_FIELD', 'commands must be an array.', '$.commands'));
  }

  return {
    schemaVersion: SAVE_SCHEMA_VERSION,
    kind: 'SaveEnvelope',
    engineVersion,
    scenarioPackHash,
    rulePackVersion,
    gameDate,
    rootSeed,
    snapshot: snapshotProperty.value as TSnapshot,
    commands: commandsProperty.value as readonly TCommand[],
  };
}

function normalizeInput<TSnapshot extends JsonValue, TCommand extends JsonValue>(
  input: SaveEnvelopeInput<TSnapshot, TCommand>,
): Omit<SaveEnvelope<TSnapshot, TCommand>, 'checksum'> {
  const normalized = validateJson(input, '$');
  if (isFailure(normalized)) throw new SaveValidationError(normalized.error);
  if (!isPlainRecord(normalized.value)) {
    throw new SaveValidationError(error('INVALID_ENVELOPE', 'SaveEnvelope input must be a plain object.', '$'));
  }
  return normalizeSafeInput(normalized.value);
}

export function createSaveEnvelope<
  TSnapshot extends JsonValue,
  TCommand extends JsonValue,
>(input: SaveEnvelopeInput<TSnapshot, TCommand>): SaveEnvelope<TSnapshot, TCommand> {
  const normalized = normalizeInput(input);
  return {
    ...normalized,
    checksum: computeSaveChecksum(normalized),
  };
}

export function parseSaveEnvelope<TSnapshot extends JsonValue = JsonValue, TCommand extends JsonValue = JsonValue>(
  input: unknown,
): Result<SaveEnvelope<TSnapshot, TCommand>> {
  const normalizedInput = validateJson(input, '$');
  if (isFailure(normalizedInput)) return { ok: false, error: normalizedInput.error };
  if (!isPlainRecord(normalizedInput.value)) {
    return { ok: false, error: error('INVALID_ENVELOPE', 'SaveEnvelope must be a plain object.', '$') };
  }
  const safeInput = normalizedInput.value;
  const keys = ownDataKeys(safeInput);
  if (keys === null) return { ok: false, error: error('INVALID_ENVELOPE', 'SaveEnvelope must contain only own data properties.', '$') };
  const schemaVersion = readOwnDataProperty(safeInput, 'schemaVersion');
  const kind = readOwnDataProperty(safeInput, 'kind');
  const checksum = readOwnDataProperty(safeInput, 'checksum');
  if (schemaVersion === null || kind === null || checksum === null) {
    return { ok: false, error: error('INVALID_ENVELOPE', 'SaveEnvelope must contain only own data properties.', '$') };
  }
  if (schemaVersion.value !== SAVE_SCHEMA_VERSION) {
    return { ok: false, error: error('UNSUPPORTED_SCHEMA_VERSION', `schemaVersion must be ${SAVE_SCHEMA_VERSION}.`, '$.schemaVersion') };
  }
  if (kind.value !== 'SaveEnvelope') {
    return { ok: false, error: error('INVALID_ENVELOPE', 'kind must be SaveEnvelope.', '$.kind') };
  }
  for (const key of keys) {
    if (!ENVELOPE_KEYS.has(key)) {
      return { ok: false, error: error('INVALID_ENVELOPE', `Unknown SaveEnvelope field: ${key}.`, `$.${key}`) };
    }
  }
  if (typeof checksum.value !== 'string' || checksum.value.length === 0) {
    return { ok: false, error: error('INVALID_FIELD', 'checksum must be a non-empty string.', '$.checksum') };
  }

  try {
    const normalized = normalizeSafeInput<TSnapshot, TCommand>({
      engineVersion: assertInputString(safeInput, 'engineVersion'),
      scenarioPackHash: assertInputString(safeInput, 'scenarioPackHash'),
      rulePackVersion: assertInputString(safeInput, 'rulePackVersion'),
      gameDate: assertInputString(safeInput, 'gameDate'),
      rootSeed: assertInputString(safeInput, 'rootSeed'),
      snapshot: readOwnDataProperty(safeInput, 'snapshot')?.value as TSnapshot,
      commands: readOwnDataProperty(safeInput, 'commands')?.value as readonly TCommand[],
    });
    const expectedChecksum = computeSaveChecksum(normalized);
    if (checksum.value !== expectedChecksum) {
      return { ok: false, error: error('CHECKSUM_MISMATCH', 'SaveEnvelope checksum does not match its contents.', '$.checksum') };
    }
      return { ok: true, value: { ...normalized, checksum: checksum.value } };
  } catch (caught: unknown) {
    if (caught instanceof SaveValidationError) {
      return { ok: false, error: { code: caught.code, message: caught.message, ...(caught.path === undefined ? {} : { path: caught.path }) } };
    }
    return { ok: false, error: error('INVALID_ENVELOPE', 'SaveEnvelope could not be validated.', '$') };
  }
}

export function isSaveEnvelope(input: unknown): input is SaveEnvelope {
  return parseSaveEnvelope(input).ok;
}

export class InMemorySaveRepository<
  TSnapshot extends JsonValue = JsonValue,
  TCommand extends JsonValue = JsonValue,
> implements SaveRepository<TSnapshot, TCommand> {
  private records: readonly unknown[] = [];
  private pendingCrash: Error | undefined;
  private revision = 0;

  private currentSnapshot(): SaveSnapshot<TSnapshot, TCommand> {
    let envelope: SaveEnvelope<TSnapshot, TCommand> | null = null;
    let index = -1;
    for (let candidate = 0; candidate < this.records.length; candidate += 1) {
      const parsed = parseSaveEnvelope<TSnapshot, TCommand>(this.records[candidate]);
      if (parsed.ok && (envelope === null || parsed.value.gameDate > envelope.gameDate || (parsed.value.gameDate === envelope.gameDate && candidate > index))) {
        envelope = parsed.value;
        index = candidate;
      }
    }
    return { envelope, revision: this.revision, checksum: envelope?.checksum ?? null };
  }

  public async readAll(): Promise<readonly unknown[]> {
    return this.records.slice();
  }

  public async replace(envelope: SaveEnvelope<TSnapshot, TCommand>): Promise<void> {
    const parsed = parseSaveEnvelope(envelope);
    if (isFailure(parsed)) throw new SaveValidationError(parsed.error);

    const stagedRecords = [
      ...this.records.filter((record) => isFailure(parseSaveEnvelope(record))),
      parsed.value,
    ];
    const crash = this.pendingCrash;
    this.pendingCrash = undefined;
    if (crash !== undefined) throw crash;
    this.records = stagedRecords;
  }

  public async readSnapshot(): Promise<SaveSnapshot<TSnapshot, TCommand>> {
    return this.currentSnapshot();
  }

  public async commit(envelope: SaveEnvelope<TSnapshot, TCommand>, expectedRevision: number, expectedChecksum: string | null): Promise<SaveCommit<TSnapshot, TCommand>> {
    const current = this.currentSnapshot();
    if (current.revision !== expectedRevision || current.checksum !== expectedChecksum) {
      throw new SaveConflictError(expectedRevision, expectedChecksum, current.revision, current.checksum);
    }
    await this.replace(envelope);
    this.revision += 1;
    return { envelope, revision: this.revision, checksum: envelope.checksum };
  }

  /** Test-only hook for simulating a torn/corrupt record left by a storage adapter. */
  public async appendRaw(record: unknown): Promise<void> {
    this.records = [...this.records, record];
  }

  /** Test-only hook: the next replacement fails before its staged records commit. */
  public crashNextReplacement(reason: Error = new Error('replacement interrupted')): void {
    this.pendingCrash = reason;
  }
}

export async function loadLatestValidSave<
  TSnapshot extends JsonValue = JsonValue,
  TCommand extends JsonValue = JsonValue,
>(repository: SaveRepository<TSnapshot, TCommand>): Promise<SaveEnvelope<TSnapshot, TCommand> | null> {
  const records = await repository.readAll();
  let latest: { envelope: SaveEnvelope<TSnapshot, TCommand>; index: number } | undefined;
  for (let index = 0; index < records.length; index += 1) {
    const parsed = parseSaveEnvelope<TSnapshot, TCommand>(records[index]);
    if (isFailure(parsed)) continue;
    if (
      latest === undefined
      || parsed.value.gameDate > latest.envelope.gameDate
      || (parsed.value.gameDate === latest.envelope.gameDate && index > latest.index)
    ) {
      latest = { envelope: parsed.value, index };
    }
  }
  return latest?.envelope ?? null;
}

export const findLatestValidSave = loadLatestValidSave;

export interface AutosavePolicyOptions {
  readonly commandInterval?: number;
  readonly dayInterval?: number;
}

export interface AutosaveActivity {
  readonly commands?: number;
  readonly force?: boolean;
}

function assertPositiveInteger(value: number, name: string): void {
  if (!Number.isSafeInteger(value) || value <= 0) {
    throw new RangeError(`${name} must be a positive safe integer.`);
  }
}

function daysBetween(start: string, end: string): number {
  const startTime = Date.parse(`${start}T00:00:00Z`);
  const endTime = Date.parse(`${end}T00:00:00Z`);
  return Math.floor((endTime - startTime) / 86_400_000);
}

export class AutosavePolicy<
  TSnapshot extends JsonValue = JsonValue,
  TCommand extends JsonValue = JsonValue,
> {
  private readonly repository: SaveRepository<TSnapshot, TCommand>;
  private readonly commandInterval: number;
  private readonly dayInterval: number | undefined;
  private pendingCommands = 0;
  private lastSavedDate: string | undefined;
  private queue: Promise<void> = Promise.resolve();

  public constructor(
    repository: SaveRepository<TSnapshot, TCommand>,
    options: AutosavePolicyOptions = {},
  ) {
    this.repository = repository;
    this.commandInterval = options.commandInterval ?? 1;
    this.dayInterval = options.dayInterval;
    assertPositiveInteger(this.commandInterval, 'commandInterval');
    if (this.dayInterval !== undefined) assertPositiveInteger(this.dayInterval, 'dayInterval');
  }

  private async write(envelope: SaveEnvelope<TSnapshot, TCommand>): Promise<void> {
    if (this.repository.readSnapshot !== undefined && this.repository.commit !== undefined) {
      const snapshot = await this.repository.readSnapshot();
      await this.repository.commit(envelope, snapshot.revision, snapshot.checksum);
      return;
    }
    await this.repository.replace(envelope);
  }

  public maybeAutosave(
    envelope: SaveEnvelope<TSnapshot, TCommand>,
    activity: AutosaveActivity = {},
  ): Promise<boolean> {
    const commands = activity.commands ?? 1;
    if (!Number.isSafeInteger(commands) || commands < 0) {
      return Promise.reject(new RangeError('activity.commands must be a non-negative safe integer.'));
    }
    const operation = this.queue.then(async () => {
      this.pendingCommands += commands;
      const dueByCommands = this.pendingCommands >= this.commandInterval;
      const dueByDays = this.dayInterval !== undefined
        && this.lastSavedDate !== undefined
        && daysBetween(this.lastSavedDate, envelope.gameDate) >= this.dayInterval;
      if (!activity.force && !dueByCommands && !dueByDays) return false;

      await this.write(envelope);
      this.pendingCommands = 0;
      this.lastSavedDate = envelope.gameDate;
      return true;
    });
    this.queue = operation.then(() => undefined, () => undefined);
    return operation;
  }

  public saveNow(envelope: SaveEnvelope<TSnapshot, TCommand>): Promise<void> {
    const operation = this.queue.then(async () => {
      await this.write(envelope);
      this.pendingCommands = 0;
      this.lastSavedDate = envelope.gameDate;
    });
    this.queue = operation.then(() => undefined, () => undefined);
    return operation;
  }
}

export async function autosave<
  TSnapshot extends JsonValue,
  TCommand extends JsonValue,
>(
  repository: SaveRepository<TSnapshot, TCommand>,
  envelope: SaveEnvelope<TSnapshot, TCommand>,
  options?: AutosavePolicyOptions,
): Promise<void> {
  const policy = new AutosavePolicy(repository, options);
  await policy.saveNow(envelope);
}
