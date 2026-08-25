import {
  CURRENT_SAVE_VERSION,
  MigrationRegistry,
  decodeSave,
  encodeSave,
  type SaveDocument,
} from '../../../packages/save-io/src/index.ts'
import {
  createSaveEnvelope as createPersistenceSaveEnvelope,
  loadLatestValidSave,
  type JsonValue,
  type SaveRepository,
} from '../../../packages/persistence/src/index.ts'
import { DexieSaveRepository } from '../../../packages/persistence/src/dexie.ts'
import type { GameState } from './game-model'

export const GAME_SAVE_DATABASE = 'koryto26-game-save-v1'
export const GAME_SAVE_BACKUP_KEY = 'koryto26.save.backup.v1'
export const GAME_SAVE_ENGINE_VERSION = 'mvp-1'
export const GAME_SAVE_SCENARIO_HASH = 'synthetic:mvp-1'
export const GAME_SAVE_RULE_PACK = 'ordinary-default'
export const GAME_SAVE_ROOT_SEED = '260426'

export interface SaveBackupStorage {
  readonly getItem: (key: string) => string | null
  readonly setItem: (key: string, value: string) => void
}

export interface GameSaveRuntimeOptions {
  readonly repository?: SaveRepository<JsonValue, JsonValue>
  readonly databaseName?: string
  readonly backupStorage?: SaveBackupStorage
  readonly migrationRegistry?: MigrationRegistry
}

interface GameSavePayload {
  readonly kind: 'GameState'
  readonly schemaVersion: 1
  readonly state: GameState
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function browserBackupStorage(): SaveBackupStorage {
  if (typeof window === 'undefined' || window.localStorage === undefined) {
    throw new Error('Trvalé browserové úložiště pro zálohu není dostupné.')
  }
  return window.localStorage
}

function assertGameState(value: unknown): GameState {
  if (!isRecord(value)) throw new Error('Importovaný payload neobsahuje objekt GameState.')
  const phases = new Set(['briefing', 'agenda', 'coalition', 'legislation', 'implementation', 'media', 'election', 'complete'])
  const statuses = new Set(['ready', 'loading', 'error', 'empty'])
  if (typeof value.phase !== 'string' || !phases.has(value.phase)) throw new Error('Importovaný GameState má neplatnou fázi.')
  if (typeof value.status !== 'string' || !statuses.has(value.status)) throw new Error('Importovaný GameState má neplatný status.')
  if (value.error !== null && typeof value.error !== 'string') throw new Error('Importovaný GameState má neplatnou chybu.')
  if (value.selectedDecisionId !== null && typeof value.selectedDecisionId !== 'string') throw new Error('Importovaný GameState má neplatné rozhodnutí.')
  if (!Array.isArray(value.selectedPartyIds) || !value.selectedPartyIds.every((item) => typeof item === 'string')) throw new Error('Importovaný GameState má neplatné strany.')
  if (!Array.isArray(value.actions) || !value.actions.every((item) => typeof item === 'string')) throw new Error('Importovaný GameState má neplatný action log.')
  return value as unknown as GameState
}

function stateToPayload(state: GameState): GameSavePayload {
  return {
    kind: 'GameState',
    schemaVersion: 1,
    state,
  }
}

function payloadToState(payload: unknown): GameState {
  if (!isRecord(payload) || payload.kind !== 'GameState' || payload.schemaVersion !== 1) {
    throw new Error('Save payload neobsahuje podporovaný GameState.')
  }
  return assertGameState(payload.state)
}

function gameDate(state: GameState): string {
  return state.election?.date ?? state.implementation?.date ?? '2026-04-01'
}

function createPersistenceEnvelope(state: GameState) {
  return createPersistenceSaveEnvelope({
    engineVersion: GAME_SAVE_ENGINE_VERSION,
    scenarioPackHash: GAME_SAVE_SCENARIO_HASH,
    rulePackVersion: GAME_SAVE_RULE_PACK,
    gameDate: gameDate(state),
    rootSeed: GAME_SAVE_ROOT_SEED,
    snapshot: state as unknown as JsonValue,
    commands: [...state.actions],
  })
}

function createRuntimeMigrationRegistry(): MigrationRegistry {
  const registry = new MigrationRegistry()
  registry.register({
    fromVersion: 0,
    toVersion: CURRENT_SAVE_VERSION,
    migrate(document) {
      return {
        format: document.format,
        formatVersion: CURRENT_SAVE_VERSION,
        payload: document.payload,
      }
    },
  })
  return registry
}

export class GameSaveRuntime {
  private readonly repository: SaveRepository<JsonValue, JsonValue>
  private readonly backupStorage: SaveBackupStorage
  private readonly migrationRegistry: MigrationRegistry
  private readonly ownsRepository: boolean

  public constructor(options: GameSaveRuntimeOptions = {}) {
    this.ownsRepository = options.repository === undefined
    this.repository = options.repository ?? new DexieSaveRepository({
      databaseName: options.databaseName ?? GAME_SAVE_DATABASE,
    })
    this.backupStorage = options.backupStorage ?? browserBackupStorage()
    this.migrationRegistry = options.migrationRegistry ?? createRuntimeMigrationRegistry()
  }

  public async save(state: GameState): Promise<void> {
    const envelope = createPersistenceEnvelope(assertGameState(state))
    await this.repository.replace(envelope)
    const readBack = await loadLatestValidSave(this.repository)
    if (readBack === null || readBack.checksum !== envelope.checksum) {
      throw new Error('Read-back uloženého stavu se neshoduje s commitem.')
    }
  }

  public async load(): Promise<GameState | null> {
    const envelope = await loadLatestValidSave(this.repository)
    return envelope === null ? null : assertGameState(envelope.snapshot)
  }

  public export(state: GameState): Uint8Array {
    return encodeSave({
      format: 'koryto-save',
      formatVersion: CURRENT_SAVE_VERSION,
      payload: stateToPayload(assertGameState(state)) as unknown as Record<string, JsonValue>,
    })
  }

  public async import(bytes: Uint8Array): Promise<GameState> {
    const document = decodeSave(bytes, { currentVersion: CURRENT_SAVE_VERSION })
    let migrated: SaveDocument = document
    this.migrationRegistry.migrate(document, CURRENT_SAVE_VERSION, {
      createBackup: (source) => {
        this.backupStorage.setItem(GAME_SAVE_BACKUP_KEY, JSON.stringify(source))
        return `${GAME_SAVE_BACKUP_KEY}:${source.formatVersion}`
      },
      replace: (next) => {
        migrated = next
      },
    })
    const canonicalBytes = encodeSave(migrated, { currentVersion: CURRENT_SAVE_VERSION })
    const canonical = decodeSave(canonicalBytes, { currentVersion: CURRENT_SAVE_VERSION })
    const state = payloadToState(canonical.payload)
    await this.save(state)
    return state
  }

  public close(): void {
    if (!this.ownsRepository) return
    const repository = this.repository as SaveRepository<JsonValue, JsonValue> & { close?: () => void }
    repository.close?.()
  }
}
