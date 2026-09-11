import { Dexie, type Table } from 'dexie';

import {
  parseSaveEnvelope,
  SaveConflictError,
  SaveValidationError,
  type JsonValue,
  type SaveEnvelope,
  type SaveRepository,
  type SaveSnapshot,
  type SaveCommit,
} from './index.ts';

function isFailure<T, E>(result: { readonly ok: boolean; readonly value?: T; readonly error?: E }): result is { readonly ok: false; readonly error: E } {
  return result.ok === false;
}

export interface DexieSaveRepositoryOptions {
  readonly databaseName: string;
}

function isSafeDatabaseName(value: unknown): value is string {
  return typeof value === 'string'
    && value.length > 0 && value.length <= 64
    && /^koryto26-(?:game-save-v1|expanded-save-v3|persistence-test|runtime-test)(?:-[0-9]+)?$/.test(value);
}

interface StoredSaveRecord {
  readonly id?: number;
  readonly envelope: unknown;
}

interface StoredMetadata {
  readonly key: 'head';
  readonly revision: number;
  readonly checksum: string | null;
}

function assertMetadataHead(metadata: StoredMetadata, envelope: SaveEnvelope<JsonValue, JsonValue> | null): void {
  if (!Number.isSafeInteger(metadata.revision) || metadata.revision < 0 || (metadata.checksum !== null && typeof metadata.checksum !== 'string')) {
    throw new Error('Save metadata is invalid; refusing to write.');
  }
  if (metadata.checksum === null && (metadata.revision !== 0 || envelope !== null)) {
    throw new Error('Save metadata is invalid; refusing to write.');
  }
  if ((envelope?.checksum ?? null) !== metadata.checksum) {
    throw new Error('Save metadata does not match the committed save.');
  }
}

class SaveDatabase extends Dexie {
  public readonly records!: Table<StoredSaveRecord, number>;
  public readonly metadata!: Table<StoredMetadata, string>;

  public constructor(databaseName: string) {
    super(databaseName);
    this.version(1).stores({ records: '++id' });
    this.version(2).stores({ records: '++id', metadata: '&key' });
  }
}

export class DexieSaveRepository<
  TSnapshot extends JsonValue = JsonValue,
  TCommand extends JsonValue = JsonValue,
> implements SaveRepository<TSnapshot, TCommand> {
  private readonly database: SaveDatabase;

  public constructor(options: DexieSaveRepositoryOptions) {
    if (!isSafeDatabaseName(options.databaseName)) {
      throw new RangeError('databaseName must be an application-safe Koryto26 name.');
    }
    this.database = new SaveDatabase(options.databaseName);
  }

  public async readAll(): Promise<readonly unknown[]> {
    const records = await this.database.records.orderBy(':id').toArray();
    return records.map((record) => record.envelope);
  }

  private static latest<TSnapshot extends JsonValue, TCommand extends JsonValue>(records: readonly StoredSaveRecord[]): SaveEnvelope<TSnapshot, TCommand> | null {
    let latest: SaveEnvelope<TSnapshot, TCommand> | null = null;
    for (const record of records) {
      const parsed = parseSaveEnvelope<TSnapshot, TCommand>(record.envelope);
      if (parsed.ok && (latest === null || parsed.value.gameDate >= latest.gameDate)) latest = parsed.value;
    }
    return latest;
  }

  public async readSnapshot(): Promise<SaveSnapshot<TSnapshot, TCommand>> {
    return this.database.transaction('r', [this.database.records, this.database.metadata], async () => {
      const metadata = await this.database.metadata.get('head');
      const records = await this.database.records.toArray();
      const envelope = DexieSaveRepository.latest<TSnapshot, TCommand>(records);
      if (metadata === undefined) return { envelope, revision: 0, checksum: envelope?.checksum ?? null };
      assertMetadataHead(metadata, envelope);
      return { envelope, revision: metadata.revision, checksum: metadata.checksum };
    });
  }

  public async replace(envelope: SaveEnvelope<TSnapshot, TCommand>): Promise<void> {
    const parsed = parseSaveEnvelope(envelope);
    if (isFailure(parsed)) throw new SaveValidationError(parsed.error);

    await this.database.transaction('rw', this.database.records, async () => {
      const records = await this.database.records.toArray();
      const corruptRecords = records
        .filter((record) => isFailure(parseSaveEnvelope(record.envelope)))
        .map((record) => ({ envelope: record.envelope }));
      await this.database.records.clear();
      await this.database.records.bulkAdd([...corruptRecords, { envelope: parsed.value }]);
    });
  }

  public async commit(envelope: SaveEnvelope<TSnapshot, TCommand>, expectedRevision: number, expectedChecksum: string | null): Promise<SaveCommit<TSnapshot, TCommand>> {
    const parsed = parseSaveEnvelope(envelope);
    if (isFailure(parsed)) throw new SaveValidationError(parsed.error);
    return this.database.transaction('rw', [this.database.records, this.database.metadata], async () => {
      const metadata = await this.database.metadata.get('head');
      const records = await this.database.records.toArray();
      const currentEnvelope = DexieSaveRepository.latest<TSnapshot, TCommand>(records);
      const currentRevision = metadata?.revision ?? 0;
      const currentChecksum = metadata === undefined ? currentEnvelope?.checksum ?? null : metadata.checksum;
      if (metadata !== undefined) assertMetadataHead(metadata, currentEnvelope);
      else if (!Number.isSafeInteger(currentRevision) || currentRevision < 0) throw new Error('Save metadata is invalid; refusing to write.');
      if (currentRevision !== expectedRevision || currentChecksum !== expectedChecksum) {
        throw new SaveConflictError(expectedRevision, expectedChecksum, currentRevision, currentChecksum);
      }
      if (currentRevision === Number.MAX_SAFE_INTEGER) throw new Error('Save revision overflow; refusing to write.');
      const corruptRecords = records.filter((record) => isFailure(parseSaveEnvelope(record.envelope))).map((record) => ({ envelope: record.envelope }));
      await this.database.records.clear();
      await this.database.records.bulkAdd([...corruptRecords, { envelope: parsed.value }]);
      const revision = currentRevision + 1;
      await this.database.metadata.put({ key: 'head', revision, checksum: parsed.value.checksum });
      const committed = DexieSaveRepository.latest<TSnapshot, TCommand>(await this.database.records.toArray());
      const committedMetadata = await this.database.metadata.get('head');
      if (committed?.checksum !== parsed.value.checksum || committedMetadata?.revision !== revision || committedMetadata.checksum !== parsed.value.checksum) {
        throw new Error('Save commit read-back did not match the committed state.');
      }
      return { envelope: parsed.value as SaveEnvelope<TSnapshot, TCommand>, revision, checksum: parsed.value.checksum };
    });
  }

  public close(): void {
    this.database.close();
  }
}
