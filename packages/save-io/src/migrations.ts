import {
  CURRENT_SAVE_VERSION,
  validateSaveDocument,
  type SaveDocument,
} from './codec.ts'
import { SaveFormatError, type JsonObject } from './schema.ts'

export interface SaveMigration {
  readonly fromVersion: number
  readonly toVersion: number
  migrate(document: SaveDocument): SaveDocument
}

export interface MigrationHooks {
  /** Persist an immutable copy before any replacement occurs. */
  createBackup(document: SaveDocument): string
  /** Replace the active document only after backup and every migration succeed. */
  replace(document: SaveDocument): void
}

export interface MigrationResult {
  readonly document: SaveDocument
  readonly backupId: string
  readonly appliedVersions: readonly number[]
}

export class MigrationRegistry {
  private readonly migrations = new Map<number, SaveMigration>()

  register(migration: SaveMigration): void {
    if (!Number.isInteger(migration.fromVersion) || !Number.isInteger(migration.toVersion) || migration.toVersion <= migration.fromVersion) {
      throw new SaveFormatError('NO_SAFE_MIGRATION', 'Migrations must move forward by an integer version.')
    }
    if (this.migrations.has(migration.fromVersion)) {
      throw new SaveFormatError('NO_SAFE_MIGRATION', `A migration from version ${migration.fromVersion} is already registered.`)
    }
    this.migrations.set(migration.fromVersion, migration)
  }

  hasPath(fromVersion: number, toVersion: number): boolean {
    let version = fromVersion
    const visited = new Set<number>()
    while (version < toVersion) {
      if (visited.has(version)) return false
      visited.add(version)
      const migration = this.migrations.get(version)
      if (migration === undefined || migration.toVersion > toVersion) return false
      version = migration.toVersion
    }
    return version === toVersion
  }

  migrate(document: SaveDocument, targetVersion: number, hooks: MigrationHooks): MigrationResult {
    const source = validateSaveDocument(document)
    if (!Number.isInteger(targetVersion) || targetVersion < source.formatVersion) {
      throw new SaveFormatError('NO_SAFE_MIGRATION', `Cannot migrate version ${source.formatVersion} to ${targetVersion}.`)
    }
    if (source.formatVersion === targetVersion) {
      const backupId = hooks.createBackup(source)
      hooks.replace(source)
      return { document: source, backupId, appliedVersions: [] }
    }
    if (!this.hasPath(source.formatVersion, targetVersion)) {
      throw new SaveFormatError('NO_SAFE_MIGRATION', `No safe migration path from version ${source.formatVersion} to ${targetVersion}.`)
    }

    const backupId = hooks.createBackup(source)
    let current = source
    const appliedVersions: number[] = []
    try {
      while (current.formatVersion < targetVersion) {
        const migration = this.migrations.get(current.formatVersion)
        if (migration === undefined || migration.toVersion > targetVersion) {
          throw new SaveFormatError('NO_SAFE_MIGRATION', `No safe migration path from version ${current.formatVersion} to ${targetVersion}.`)
        }
        const migrated = migration.migrate(current)
        const validated = validateSaveDocument(migrated)
        if (validated.formatVersion !== migration.toVersion) {
          throw new SaveFormatError('MIGRATION_FAILED', `Migration from ${migration.fromVersion} did not produce version ${migration.toVersion}.`)
        }
        current = {
          format: validated.format,
          formatVersion: validated.formatVersion,
          payload: validated.payload,
        }
        appliedVersions.push(current.formatVersion)
      }
      hooks.replace(current)
      return { document: current, backupId, appliedVersions }
    } catch (error) {
      if (error instanceof SaveFormatError) throw error
      throw new SaveFormatError('MIGRATION_FAILED', error instanceof Error ? error.message : 'Migration failed.')
    }
  }
}

/** Fixture migration kept as an explicit forward-only compatibility example. */
export const fixtureV1ToV2Migration: SaveMigration = {
  fromVersion: 1,
  toVersion: 2,
  migrate(document) {
    const payload = document.payload as JsonObject
    return {
      format: document.format,
      formatVersion: 2,
      payload: {
        ...payload,
        migrationFixture: 'v1-to-v2',
      },
    }
  },
}

export function createFixtureMigrationRegistry(): MigrationRegistry {
  const registry = new MigrationRegistry()
  registry.register(fixtureV1ToV2Migration)
  return registry
}

export const defaultMigrationRegistry = createFixtureMigrationRegistry()

export { CURRENT_SAVE_VERSION }
