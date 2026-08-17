export const SAVE_SCHEMA_VERSION = 1 as const;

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
  | 'INVALID_ENVELOPE'
  | 'UNSUPPORTED_SCHEMA_VERSION'
  | 'INVALID_FIELD'
  | 'INVALID_JSON'
  | 'INVALID_GAME_DATE'
  | 'CHECKSUM_MISMATCH'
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

function rejectProxyByCloning(value: object, path: string): SaveError | undefined {
  if (typeof globalThis.structuredClone !== 'function') {
    return error('INVALID_JSON', 'Structured cloning is required to validate persisted values.', path);
  }
  try {
    globalThis.structuredClone(value);
    return undefined;
  } catch {
    return error('INVALID_JSON', 'Proxies and unclonable values are not JSON-safe.', path);
  }
}

function isStandardArray(value: object): boolean {
  try {
    return Object.getPrototypeOf(value) === Array.prototype;
  } catch {
    return false;
  }
}

function validateArrayKeys(value: object, length: number, path: string): SaveError | undefined {
  try {
    for (const key of Reflect.ownKeys(value)) {
      if (key === 'length') continue;
      if (typeof key !== 'string') {
        return error('INVALID_JSON', 'Arrays may only contain canonical indexed keys.', path);
      }
      const index = Number(key);
      if (!Number.isSafeInteger(index) || index < 0 || index >= length || String(index) !== key) {
        return error('INVALID_JSON', 'Arrays may only contain canonical indexed keys.', `${path}.${key}`);
      }
    }
    return undefined;
  } catch {
    return error('INVALID_JSON', 'Arrays may only contain canonical indexed keys.', path);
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

function validateJson(value: unknown, path: string, ancestors: readonly object[]): Result<JsonValue> {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') {
    return { ok: true, value: value as JsonPrimitive };
  }
  if (typeof value === 'number') {
    return Number.isFinite(value)
      ? { ok: true, value }
      : { ok: false, error: error('INVALID_JSON', 'JSON numbers must be finite.', path) };
  }
  if (typeof value !== 'object') {
    return { ok: false, error: error('INVALID_JSON', 'Value is not JSON-safe.', path) };
  }
  if (ancestors.indexOf(value) !== -1) {
    return { ok: false, error: error('INVALID_JSON', 'Cyclic structures are not JSON-safe.', path) };
  }

  const nextAncestors = [...ancestors, value];
  if (Array.isArray(value)) {
    if (!isStandardArray(value)) {
      return { ok: false, error: error('INVALID_JSON', 'Arrays must use the standard Array prototype.', path) };
    }
    const lengthDescriptor = readOwnDataProperty(value, 'length');
    if (lengthDescriptor === null || !lengthDescriptor.present || typeof lengthDescriptor.value !== 'number') {
      return { ok: false, error: error('INVALID_JSON', 'Arrays must expose a data length.', path) };
    }
    const keyError = validateArrayKeys(value, lengthDescriptor.value, path);
    if (keyError !== undefined) return { ok: false, error: keyError };
    const result: JsonValue[] = [];
    for (let index = 0; index < lengthDescriptor.value; index += 1) {
      const itemDescriptor = readOwnDataProperty(value, String(index));
      if (itemDescriptor === null || !itemDescriptor.present) {
        return { ok: false, error: error('INVALID_JSON', 'Arrays must contain own data elements.', `${path}[${index}]`) };
      }
      const item = validateJson(itemDescriptor.value, `${path}[${index}]`, nextAncestors);
      if (isFailure(item)) return item;
      result.push(item.value);
    }
    const cloneError = rejectProxyByCloning(value, path);
    return cloneError === undefined ? { ok: true, value: result } : { ok: false, error: cloneError };
  }
  if (!isPlainRecord(value)) {
    return { ok: false, error: error('INVALID_JSON', 'Only plain objects are JSON-safe.', path) };
  }

  const keys = ownDataKeys(value);
  if (keys === null) return { ok: false, error: error('INVALID_JSON', 'Only own data properties are JSON-safe.', path) };
  const result: Record<string, JsonValue> = keys.includes('__proto__') ? Object.create(null) as Record<string, JsonValue> : {};
  for (const key of keys) {
    const descriptor = readOwnDataProperty(value, key);
    if (descriptor === null || !descriptor.present) return { ok: false, error: error('INVALID_JSON', 'Only own data properties are JSON-safe.', `${path}.${key}`) };
    const item = validateJson(descriptor.value, `${path}.${key}`, nextAncestors);
    if (isFailure(item)) return item;
    result[key] = item.value;
  }
  const cloneError = rejectProxyByCloning(value, path);
  return cloneError === undefined ? { ok: true, value: result } : { ok: false, error: cloneError };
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
  const validatedEnvelope = validateJson(envelope, '$', []);
  if (isFailure(validatedEnvelope)) {
    throw new SaveValidationError(validatedEnvelope.error);
  }
  const validated = validateJson(checksumPayload(validatedEnvelope.value as Omit<SaveEnvelope, 'checksum'>), '$', []);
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

function normalizeInput<TSnapshot extends JsonValue, TCommand extends JsonValue>(
  input: SaveEnvelopeInput<TSnapshot, TCommand>,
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
  if (snapshotProperty === null || commandsProperty === null) {
    throw new SaveValidationError(error('INVALID_ENVELOPE', 'SaveEnvelope input must contain only own data properties.', '$'));
  }
  const snapshot = validateJson(snapshotProperty.value, '$.snapshot', []);
  if (isFailure(snapshot)) throw new SaveValidationError(snapshot.error);
  if (!Array.isArray(commandsProperty.value)) {
    throw new SaveValidationError(error('INVALID_FIELD', 'commands must be an array.', '$.commands'));
  }
  if (!isStandardArray(commandsProperty.value)) {
    throw new SaveValidationError(error('INVALID_JSON', 'commands must use the standard Array prototype.', '$.commands'));
  }
  const commands: JsonValue[] = [];
  const commandLength = readOwnDataProperty(commandsProperty.value, 'length');
  if (commandLength === null || !commandLength.present || typeof commandLength.value !== 'number') {
    throw new SaveValidationError(error('INVALID_FIELD', 'commands must be an array.', '$.commands'));
  }
  const commandKeyError = validateArrayKeys(commandsProperty.value, commandLength.value, '$.commands');
  if (commandKeyError !== undefined) throw new SaveValidationError(commandKeyError);
  for (let index = 0; index < commandLength.value; index += 1) {
    const commandProperty = readOwnDataProperty(commandsProperty.value, String(index));
    if (commandProperty === null || !commandProperty.present) {
      throw new SaveValidationError(error('INVALID_JSON', 'commands must contain own data elements.', `$.commands[${index}]`));
    }
    const command = validateJson(commandProperty.value, `$.commands[${index}]`, []);
    if (isFailure(command)) throw new SaveValidationError(command.error);
    commands.push(command.value);
  }
  const commandsCloneError = rejectProxyByCloning(commandsProperty.value, '$.commands');
  if (commandsCloneError !== undefined) throw new SaveValidationError(commandsCloneError);

  const inputCloneError = rejectProxyByCloning(input, '$');
  if (inputCloneError !== undefined) throw new SaveValidationError(inputCloneError);

  return {
    schemaVersion: SAVE_SCHEMA_VERSION,
    kind: 'SaveEnvelope',
    engineVersion,
    scenarioPackHash,
    rulePackVersion,
    gameDate,
    rootSeed,
    snapshot: snapshot.value as unknown as TSnapshot,
    commands: commands as unknown as readonly TCommand[],
  };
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
  if (!isPlainRecord(input)) {
    return { ok: false, error: error('INVALID_ENVELOPE', 'SaveEnvelope must be a plain object.', '$') };
  }
  const keys = ownDataKeys(input);
  if (keys === null) return { ok: false, error: error('INVALID_ENVELOPE', 'SaveEnvelope must contain only own data properties.', '$') };
  const schemaVersion = readOwnDataProperty(input, 'schemaVersion');
  const kind = readOwnDataProperty(input, 'kind');
  const checksum = readOwnDataProperty(input, 'checksum');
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
    const normalized = normalizeInput<TSnapshot, TCommand>({
      engineVersion: assertInputString(input, 'engineVersion'),
      scenarioPackHash: assertInputString(input, 'scenarioPackHash'),
      rulePackVersion: assertInputString(input, 'rulePackVersion'),
      gameDate: assertInputString(input, 'gameDate'),
      rootSeed: assertInputString(input, 'rootSeed'),
      snapshot: readOwnDataProperty(input, 'snapshot')?.value as TSnapshot,
      commands: readOwnDataProperty(input, 'commands')?.value as readonly TCommand[],
    });
    const inputCloneError = rejectProxyByCloning(input, '$');
    if (inputCloneError !== undefined) return { ok: false, error: inputCloneError };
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

      await this.repository.replace(envelope);
      this.pendingCommands = 0;
      this.lastSavedDate = envelope.gameDate;
      return true;
    });
    this.queue = operation.then(() => undefined, () => undefined);
    return operation;
  }

  public saveNow(envelope: SaveEnvelope<TSnapshot, TCommand>): Promise<void> {
    const operation = this.queue.then(async () => {
      await this.repository.replace(envelope);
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
