import type {
  CoalitionOutcome,
  ElectionOutcome,
  LegislationOutcome,
  VerticalSliceAdapter,
} from './integration-adapter'

export type GamePhase = 'briefing' | 'agenda' | 'coalition' | 'legislation' | 'implementation' | 'media' | 'election' | 'complete'
export type ScreenStatus = 'ready' | 'loading' | 'error' | 'empty'

export interface GameState {
  readonly phase: GamePhase
  readonly status: ScreenStatus
  readonly error: string | null
  readonly selectedDecisionId: string | null
  readonly selectedPartyIds: readonly string[]
  readonly coalition: CoalitionOutcome | null
  readonly legislation: LegislationOutcome | null
  readonly implementation: { readonly date: string; readonly label: string } | null
  readonly election: ElectionOutcome | null
  readonly actions: readonly string[]
}

export type GameAction =
  | { readonly type: 'start-briefing' }
  | { readonly type: 'select-decision'; readonly decisionId: string }
  | { readonly type: 'toggle-party'; readonly partyId: string }
  | { readonly type: 'negotiate'; readonly adapter: VerticalSliceAdapter }
  | { readonly type: 'enact'; readonly adapter: VerticalSliceAdapter }
  | { readonly type: 'implement'; readonly adapter: VerticalSliceAdapter }
  | { readonly type: 'publish-media' }
  | { readonly type: 'run-election'; readonly adapter: VerticalSliceAdapter }
  | { readonly type: 'hydrate'; readonly state: GameState }
  | { readonly type: 'reset' }
  | { readonly type: 'retry' }

export function createInitialGameState(): GameState {
  return {
    phase: 'briefing',
    status: 'ready',
    error: null,
    selectedDecisionId: null,
    selectedPartyIds: ['reform', 'civic'],
    coalition: null,
    legislation: null,
    implementation: null,
    election: null,
    actions: [],
  }
}

function withAction(state: GameState, action: string, next: Partial<GameState>): GameState {
  return {
    ...state,
    ...next,
    error: null,
    status: 'ready',
    actions: [...state.actions, action],
  }
}

function withError(state: GameState, action: string, error: unknown): GameState {
  return {
    ...state,
    status: 'error',
    error: error instanceof Error ? error.message : 'Akce se nepodařila.',
    actions: [...state.actions, action],
  }
}

export function gameReducer(state: GameState, action: GameAction): GameState {
  switch (action.type) {
    case 'hydrate':
      return { ...action.state, status: 'ready', error: null }
    case 'reset':
      return createInitialGameState()
    case 'start-briefing':
      return withAction(state, 'briefing:open', { phase: 'agenda' })
    case 'select-decision':
      return withAction(state, `decision:${action.decisionId}`, {
        selectedDecisionId: action.decisionId,
        phase: 'coalition',
      })
    case 'toggle-party': {
      const selected = state.selectedPartyIds.includes(action.partyId)
        ? state.selectedPartyIds.filter((partyId) => partyId !== action.partyId)
        : [...state.selectedPartyIds, action.partyId]
      return withAction(state, `party:${action.partyId}:${selected.includes(action.partyId) ? 'join' : 'leave'}`, {
        selectedPartyIds: selected,
      })
    }
    case 'negotiate':
      if (state.selectedPartyIds.length < 2) {
        return withError(state, 'coalition:error', new Error('Koalice potřebuje alespoň dvě strany.'))
      }
      try {
        return withAction(state, 'coalition:accepted', {
          phase: 'legislation',
          coalition: action.adapter.negotiate(state.selectedPartyIds),
        })
      } catch (error) {
        return withError(state, 'coalition:error', error)
      }
    case 'enact':
      try {
        return withAction(state, 'legislation:enacted', {
          phase: 'implementation',
          legislation: action.adapter.enact(),
        })
      } catch (error) {
        return withError(state, 'legislation:error', error)
      }
    case 'implement':
      try {
        return withAction(state, 'implementation:scheduled', {
          phase: 'media',
          implementation: action.adapter.applyImplementation(),
        })
      } catch (error) {
        return withError(state, 'implementation:error', error)
      }
    case 'publish-media':
      return withAction(state, 'media:published', { phase: 'election' })
    case 'run-election':
      try {
        return withAction(state, 'election:resolved', {
          phase: 'complete',
          election: action.adapter.runElection(),
        })
      } catch (error) {
        return withError(state, 'election:error', error)
      }
    case 'retry':
      return { ...state, status: 'ready', error: null }
  }
}

export function replayMarker(seed: number, actions: readonly string[]): string {
  let hash = 2_166_136_261
  const source = `${seed}|${actions.join('|')}`
  for (let index = 0; index < source.length; index += 1) {
    hash ^= source.charCodeAt(index)
    hash = Math.imul(hash, 16_777_619) >>> 0
  }
  return `MVP-${hash.toString(16).padStart(8, '0').toUpperCase()}`
}
