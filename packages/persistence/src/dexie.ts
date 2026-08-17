import { Dexie, type Table } from 'dexie';

import {
  parseSaveEnvelope,
  SaveValidationError,
  type JsonValue,
  type SaveEnvelope,
  type SaveRepository,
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
    && /^koryto26-(?:game-save-v1|persistence-test|runtime-test)(?:-[0-9]+)?$/.test(value);
}

interface StoredSaveRecord {
  readonly id?: number;
  readonly envelope: unknown;
}

class SaveDatabase extends Dexie {
  public readonly records!: Table<StoredSaveRecord, number>;

  public constructor(databaseName: string) {
    super(databaseName);
    this.version(1).stores({ records: '++id' });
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

  public close(): void {
    this.database.close();
  }
}
