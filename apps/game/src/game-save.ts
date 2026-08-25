import {
  CURRENT_SAVE_VERSION,
  MigrationRegistry,
  decodeSave,
  encodeSave,
  type SaveDocument,
} from '../../../packages/save-io/src/index.ts'
import {
  createSaveEnvelope as createPersistenceSaveEnvelope,
  parseSaveEnvelope,
  type JsonValue,
  type SaveEnvelope,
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

function browserBackupStorage(): SaveBackupStorage {
  if (typeof window === 'undefined' || window.localStorage === undefined) {
    throw new Error('Trvalé browserové úložiště pro zálohu není dostupné.')
  }
  return window.localStorage
}

function isStrictIsoCalendarDate(item: unknown): item is string {
  if (typeof item !== 'string') return false
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(item)
  if (match === null) return false
  const year = Number(match[1])
  const month = Number(match[2])
  const day = Number(match[3])
  if (month < 1 || month > 12 || day < 1) return false
  const daysInMonth = [31, year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0) ? 29 : 28,
    31, 30, 31, 30, 31, 31, 30, 31, 30, 31]
  return day <= daysInMonth[month - 1]
}

function exactObject(value: unknown, keys: readonly string[]): Record<string, unknown> | null {
  try {
    if (typeof value !== 'object' || value === null || Array.isArray(value) || Object.getPrototypeOf(value) !== Object.prototype) return null
    const ownKeys = Reflect.ownKeys(value)
    if (ownKeys.length !== keys.length || ownKeys.some((key) => typeof key !== 'string' || !keys.includes(key))) return null
    const result: Record<string, unknown> = {}
    for (const key of keys) {
      const descriptor = Object.getOwnPropertyDescriptor(value, key)
      if (descriptor === undefined || !('value' in descriptor)) return null
      result[key] = descriptor.value
    }
    return result
  } catch {
    return null
  }
}

function exactArray(value: unknown): unknown[] | null {
  try {
    if (!Array.isArray(value) || Object.getPrototypeOf(value) !== Array.prototype) return null
    const length = Object.getOwnPropertyDescriptor(value, 'length')
    if (length === undefined || !('value' in length) || typeof length.value !== 'number' || !Number.isSafeInteger(length.value)) return null
    const keys = Reflect.ownKeys(value)
    if (keys.length !== length.value + 1 || !keys.every((key) => typeof key === 'string' && (key === 'length' || Number.isInteger(Number(key)) && Number(key) >= 0 && Number(key) < length.value))) return null
    const result: unknown[] = []
    for (let index = 0; index < length.value; index += 1) {
      const descriptor = Object.getOwnPropertyDescriptor(value, String(index))
      if (descriptor === undefined || !('value' in descriptor)) return null
      result.push(descriptor.value)
    }
    return result
  } catch {
    return null
  }
}

function assertGameState(value: unknown): GameState {
  const root = exactObject(value, ['phase', 'status', 'error', 'selectedDecisionId', 'selectedPartyIds', 'coalition', 'legislation', 'implementation', 'election', 'actions'])
  if (root === null) throw new Error('Importovaný payload neobsahuje bezpečný objekt GameState.')
  const phases = new Set(['briefing', 'agenda', 'coalition', 'legislation', 'implementation', 'media', 'election', 'complete'])
  const statuses = new Set(['ready', 'loading', 'error', 'empty'])
  const isFiniteNumber = (item: unknown): item is number => typeof item === 'number' && Number.isFinite(item)
  const strings = (item: unknown): string[] | null => {
    const array = exactArray(item)
    return array !== null && array.every((entry) => typeof entry === 'string') ? array as string[] : null
  }
  if (typeof root.phase !== 'string' || !phases.has(root.phase)) throw new Error('Importovaný GameState má neplatnou fázi.')
  if (typeof root.status !== 'string' || !statuses.has(root.status)) throw new Error('Importovaný GameState má neplatný status.')
  if (root.error !== null && typeof root.error !== 'string') throw new Error('Importovaný GameState má neplatnou chybu.')
  if (root.selectedDecisionId !== null && typeof root.selectedDecisionId !== 'string') throw new Error('Importovaný GameState má neplatné rozhodnutí.')
  const selectedPartyIds = strings(root.selectedPartyIds)
  const actions = strings(root.actions)
  if (selectedPartyIds === null) throw new Error('Importovaný GameState má neplatné strany.')
  if (actions === null) throw new Error('Importovaný GameState má neplatný action log.')
  let coalition: GameState['coalition'] = null
  if (root.coalition !== null) {
    const item = exactObject(root.coalition, ['name', 'acceptedPartyIds', 'supportSeats', 'supportPercent', 'cabinetSeats'])
    const acceptedPartyIds = item === null ? null : strings(item.acceptedPartyIds)
    if (item === null || typeof item.name !== 'string' || acceptedPartyIds === null
      || !isFiniteNumber(item.supportSeats) || !isFiniteNumber(item.supportPercent) || !isFiniteNumber(item.cabinetSeats)) {
      throw new Error('Importovaný GameState má neplatnou koalici.')
    }
    coalition = { name: item.name, acceptedPartyIds, supportSeats: item.supportSeats, supportPercent: item.supportPercent, cabinetSeats: item.cabinetSeats }
  }
  let legislation: GameState['legislation'] = null
  if (root.legislation !== null) {
    const item = exactObject(root.legislation, ['events', 'budget'])
    const budget = item === null ? null : exactObject(item.budget, ['deficit', 'spending', 'revenue', 'events'])
    const events = item === null ? null : exactArray(item.events)
    const budgetEvents = budget === null ? null : strings(budget.events)
    if (item === null || events === null || budget === null || budgetEvents === null
      || !events.every((event) => { const decoded = exactObject(event, ['label', 'phase', 'rulePackId']); return decoded !== null && typeof decoded.label === 'string' && typeof decoded.phase === 'string' && typeof decoded.rulePackId === 'string' })
      || !isFiniteNumber(budget.deficit) || !isFiniteNumber(budget.spending) || !isFiniteNumber(budget.revenue)) {
      throw new Error('Importovaný GameState má neplatnou legislativu.')
    }
    legislation = { events: events.map((event) => { const decoded = exactObject(event, ['label', 'phase', 'rulePackId'])!; return { label: decoded.label as string, phase: decoded.phase as string, rulePackId: decoded.rulePackId as string } }), budget: { deficit: budget.deficit as number, spending: budget.spending as number, revenue: budget.revenue as number, events: budgetEvents } }
  }
  let implementation: GameState['implementation'] = null
  if (root.implementation !== null) {
    const item = exactObject(root.implementation, ['date', 'label'])
    if (item === null || !isStrictIsoCalendarDate(item.date) || typeof item.label !== 'string') throw new Error('Importovaný GameState má neplatnou implementaci.')
    implementation = { date: item.date, label: item.label }
  }
  let election: GameState['election'] = null
  if (root.election !== null) {
    const item = exactObject(root.election, ['electionId', 'date', 'totalVotes', 'seats', 'results'])
    const results = item === null ? null : exactArray(item.results)
    if (item === null || results === null || typeof item.electionId !== 'string' || !isStrictIsoCalendarDate(item.date) || !isFiniteNumber(item.totalVotes) || !isFiniteNumber(item.seats)
      || !results.every((result) => { const decoded = exactObject(result, ['label', 'votes', 'seats', 'eligible']); return decoded !== null && typeof decoded.label === 'string' && isFiniteNumber(decoded.votes) && isFiniteNumber(decoded.seats) && typeof decoded.eligible === 'boolean' })) throw new Error('Importovaný GameState má neplatné volby.')
    election = { electionId: item.electionId, date: item.date, totalVotes: item.totalVotes as number, seats: item.seats as number, results: results.map((result) => { const decoded = exactObject(result, ['label', 'votes', 'seats', 'eligible'])!; return { label: decoded.label as string, votes: decoded.votes as number, seats: decoded.seats as number, eligible: decoded.eligible as boolean } }) }
  }
  const sanitized = { phase: root.phase as GameState['phase'], status: root.status as GameState['status'], error: root.error as string | null, selectedDecisionId: root.selectedDecisionId as string | null, selectedPartyIds, coalition, legislation, implementation, election, actions }
  const clone = (globalThis as typeof globalThis & { structuredClone?: (item: unknown) => unknown }).structuredClone
  if (typeof clone !== 'function') throw new Error('Importovaný GameState nelze bezpečně ověřit.')
  try {
    clone(value)
  } catch {
    throw new Error('Importovaný GameState nelze bezpečně ověřit.')
  }
  return sanitized
}

function stateToPayload(state: GameState): GameSavePayload {
  return {
    kind: 'GameState',
    schemaVersion: 1,
    state,
  }
}

function payloadToState(payload: unknown): GameState {
  const value = exactObject(payload, ['kind', 'schemaVersion', 'state'])
  if (value === null || value.kind !== 'GameState' || value.schemaVersion !== 1) {
    throw new Error('Save payload neobsahuje podporovaný GameState.')
  }
  return assertGameState(value.state)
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

async function loadLatestValidGameState(repository: SaveRepository<JsonValue, JsonValue>): Promise<{ envelope: SaveEnvelope<JsonValue, JsonValue>; state: GameState } | null> {
  const records = await repository.readAll()
  let latest: { envelope: SaveEnvelope<JsonValue, JsonValue>; state: GameState; index: number } | undefined
  for (let index = 0; index < records.length; index += 1) {
    const parsed = parseSaveEnvelope<JsonValue, JsonValue>(records[index])
    if (parsed.ok === false) continue
    try {
      const state = assertGameState(parsed.value.snapshot)
      if (latest === undefined || parsed.value.gameDate > latest.envelope.gameDate
        || (parsed.value.gameDate === latest.envelope.gameDate && index > latest.index)) {
        latest = { envelope: parsed.value, state, index }
      }
    } catch {
      // A checksum-valid record can still contain an invalid GameState.
    }
  }
  return latest ?? null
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
    const readBack = await loadLatestValidGameState(this.repository)
    if (readBack === null || readBack.envelope.checksum !== envelope.checksum) {
      throw new Error('Read-back uloženého stavu se neshoduje s commitem.')
    }
  }

  public async load(): Promise<GameState | null> {
    const loaded = await loadLatestValidGameState(this.repository)
    return loaded?.state ?? null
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
        const serialized = JSON.stringify(source)
        this.backupStorage.setItem(GAME_SAVE_BACKUP_KEY, serialized)
        let readBack: unknown
        try {
          const stored = this.backupStorage.getItem(GAME_SAVE_BACKUP_KEY)
          if (stored === null) throw new Error('backup is missing')
          readBack = JSON.parse(stored)
        } catch {
          throw new Error('Ověření zálohy migrace selhalo.')
        }
        if (JSON.stringify(readBack) !== serialized) throw new Error('Ověření zálohy migrace selhalo.')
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
