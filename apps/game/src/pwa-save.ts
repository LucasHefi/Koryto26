import { gameSaveIdentity } from './game-save.ts'
import {
  createSaveEnvelope,
  parseSaveEnvelope,
  type JsonValue,
} from '../../../packages/persistence/src/index.ts'
import type { GameState } from './game-model'

export const BROWSER_SAVE_KEY = 'koryto26.save.v1'

export interface SaveStorage {
  readonly getItem: (key: string) => string | null
  readonly setItem: (key: string, value: string) => void
}

export interface RuntimeSaveAdapter {
  readonly save: (state: GameState) => Promise<void>
}

export interface GameSaveSnapshot {
  readonly phase: GameState['phase']
  readonly status: GameState['status']
  readonly selectedDecisionId: string | null
  readonly selectedPartyIds: readonly string[]
  readonly coalition: GameState['coalition']
  readonly legislation: GameState['legislation']
  readonly implementation: GameState['implementation']
  readonly election: GameState['election']
  readonly actions: readonly string[]
  readonly campaign?: GameState['campaign']
}

function toSnapshot(state: GameState): GameSaveSnapshot {
  return {
    phase: state.phase,
    status: state.status,
    selectedDecisionId: state.selectedDecisionId,
    selectedPartyIds: [...state.selectedPartyIds],
    coalition: state.coalition,
    legislation: state.legislation,
    implementation: state.implementation,
    election: state.election,
    actions: [...state.actions],
    ...(state.campaign === undefined ? {} : { campaign: { ...state.campaign } }),
  }
}

export function createSaveForUpdate(
  getState: () => GameState,
  storage?: SaveStorage,
  runtime?: RuntimeSaveAdapter,
): () => Promise<void> {
  return async () => {
    const state = getState()
    if (runtime !== undefined) {
      await runtime.save(state)
      return
    }
    if (storage === undefined) {
      throw new Error('Explicit storage or runtime adapter is required.')
    }
    const targetStorage = storage
    const snapshot = toSnapshot(state) as unknown as JsonValue
    const envelope = createSaveEnvelope({
      engineVersion: gameSaveIdentity(state).engineVersion,
      scenarioPackHash: gameSaveIdentity(state).scenarioPackHash,
      rulePackVersion: gameSaveIdentity(state).rulePackVersion,
      gameDate: state.campaign?.date ?? state.election?.date ?? state.implementation?.date ?? '1993-02-02',
      rootSeed: '260426',
      snapshot,
      commands: [...state.actions],
    })
    const serialized = JSON.stringify(envelope)
    targetStorage.setItem(BROWSER_SAVE_KEY, serialized)
    const readBack = targetStorage.getItem(BROWSER_SAVE_KEY)
    if (readBack === null) {
      throw new Error('Read-back uloženého stavu chybí.')
    }
    if (readBack !== serialized) {
      throw new Error('Read-back uloženého stavu se neshoduje s commitem.')
    }
    const parsed = parseSaveEnvelope(JSON.parse(readBack))
    if (parsed.ok) return
    throw new Error(`Validace uloženého stavu selhala: ${parsed.error.code}.`)
  }
}
