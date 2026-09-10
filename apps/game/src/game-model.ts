import type {
  CoalitionOutcome,
  ElectionOutcome,
  LegislationOutcome,
  VerticalSliceAdapter,
} from './integration-adapter'
import { createTrustedAction, deserializeTrustedAction, serializeTrustedAction, type AppAction } from '../../../packages/app-integration/src/index.ts'
import type { SyntheticProjection, CampaignProjection } from '../../../packages/app-integration/src/projection.ts'
import { decodeSave } from '../../../packages/save-io/src/index.ts'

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
  readonly campaign?: { readonly schemaVersion: 1 | 2; readonly date: string; readonly checkpoint: string }
}

export interface SyntheticElectionRow {
  readonly party: string
  readonly voteShare: number
  readonly seats: number
}

const SYNTHETIC_ELECTION_PARTIES = ['Občanská obnova', 'Městská dohoda', 'Regiony spolu'] as const

/** Keep election units explicit: vote share is a percent, seats are counts. */
export function createSyntheticElectionRows(election: NonNullable<SyntheticProjection['election']>): readonly SyntheticElectionRow[] {
  return Object.freeze(election.votes.map((voteShare, index) => Object.freeze({
    party: SYNTHETIC_ELECTION_PARTIES[index] ?? `Strana ${index + 1}`,
    voteShare,
    seats: election.seats[index] ?? 0,
  })))
}

/** Scenario facts are briefing input only; a Worker projection supersedes them. */
export function shouldShowScenarioFacts(projectionAvailable: boolean): boolean {
  return !projectionAvailable
}

const SUPPORTED_SYNTHETIC_ACTIONS = new Set([
  'synthetic-open-agenda', 'synthetic-open-negotiation', 'synthetic-make-offer',
  'synthetic-respond-offer', 'synthetic-propose-legislation', 'synthetic-approve-legislation',
  'synthetic-advance-time', 'synthetic-implement', 'synthetic-publish-media',
  'synthetic-publish-poll', 'synthetic-start-election', 'synthetic-resolve-election',
])

/** Translate the finite persisted log vocabulary into worker-owned actions. */
export function persistedActionSequence(action: string): readonly AppAction[] {
  if (typeof action !== 'string') throw new Error('Uložený action log obsahuje neplatný záznam.')
  if (action.startsWith('campaign-v1:') || action.startsWith('action-v1:')) {
    const campaign = action.startsWith('campaign-v1:')
    const restored = deserializeTrustedAction(action.slice(campaign ? 12 : 10))
    if ((restored.type === 'campaign-action') !== campaign) throw new Error('Uložená akce neodpovídá verzi kampaně.')
    return [restored]
  }
  switch (action) {
    case 'briefing:open': return [createTrustedAction('synthetic-open-agenda')]
    case 'coalition:accepted': return [
      createTrustedAction('synthetic-make-offer', 'offer-budget', 'government', 'budget stability'),
      createTrustedAction('synthetic-respond-offer', 'accepted'),
    ]
    case 'legislation:enacted': return [
      createTrustedAction('synthetic-propose-legislation', 'legislation-2026-stability', 'Balíček rozpočtové stability'),
      createTrustedAction('synthetic-approve-legislation'),
    ]
    case 'implementation:scheduled': return [
      createTrustedAction('synthetic-advance-time', 7),
      createTrustedAction('synthetic-implement'),
    ]
    case 'media:published': return [
      createTrustedAction('synthetic-publish-media', 'media-2026-stability', 'Vláda získala podporu pro stabilizační balíček'),
      createTrustedAction('synthetic-publish-poll', 'poll-2026-may', 'reform', 38, 2.8),
      createTrustedAction('synthetic-start-election'),
    ]
    case 'election:resolved': return [createTrustedAction('synthetic-resolve-election', 42, 35, 23)]
    default:
      if (action.startsWith('synthetic-')) {
        if (!SUPPORTED_SYNTHETIC_ACTIONS.has(action)) throw new Error(`Uloženou syntetickou akci nelze obnovit: ${action}`)
        return [
          persistedSyntheticAction(action),
        ]
      }
      if (/^decision:[^:]+$/.test(action)) return [createTrustedAction('synthetic-open-negotiation')]
      if (/^party:[^:]+:(join|leave)$/.test(action)) return []
      throw new Error(`Uložený action log obsahuje nepodporovaný marker: ${action}`)
  }
}

function persistedSyntheticAction(action: string): AppAction {
  switch (action) {
    case 'synthetic-open-agenda': return createTrustedAction('synthetic-open-agenda')
    case 'synthetic-open-negotiation': return createTrustedAction('synthetic-open-negotiation')
    case 'synthetic-make-offer': return createTrustedAction('synthetic-make-offer', 'offer-budget', 'government', 'budget stability')
    case 'synthetic-respond-offer': return createTrustedAction('synthetic-respond-offer', 'accepted')
    case 'synthetic-propose-legislation': return createTrustedAction('synthetic-propose-legislation', 'legislation-2026-stability', 'Balíček rozpočtové stability')
    case 'synthetic-approve-legislation': return createTrustedAction('synthetic-approve-legislation')
    case 'synthetic-advance-time': return createTrustedAction('synthetic-advance-time', 7)
    case 'synthetic-implement': return createTrustedAction('synthetic-implement')
    case 'synthetic-publish-media': return createTrustedAction('synthetic-publish-media', 'media-2026-stability', 'Vláda získala podporu pro stabilizační balíček')
    case 'synthetic-publish-poll': return createTrustedAction('synthetic-publish-poll', 'poll-2026-may', 'reform', 38, 2.8)
    case 'synthetic-start-election': return createTrustedAction('synthetic-start-election')
    case 'synthetic-resolve-election': return createTrustedAction('synthetic-resolve-election', 42, 35, 23)
  }
  throw new Error(`Uloženou syntetickou akci nelze obnovit: ${action}`)
}

export function preflightImportedSave(bytes: Uint8Array): void {
  const document = decodeSave(bytes)
  const payload = document.payload as { readonly state?: { readonly actions?: unknown } }
  const actions = payload.state?.actions
  if (!Array.isArray(actions)) return
  const unsupported = actions.find((action): action is string => typeof action === 'string'
    && action.startsWith('synthetic-') && !SUPPORTED_SYNTHETIC_ACTIONS.has(action))
  if (unsupported !== undefined) throw new Error(`Importovaný save obsahuje nepodporovanou syntetickou akci: ${unsupported}`)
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
  | { readonly type: 'select-decision-pending'; readonly decisionId: string }
  | { readonly type: 'worker-commit'; readonly projection: SyntheticProjection; readonly action: string }
  | { readonly type: 'worker-error'; readonly action: string; readonly error: string }
  | { readonly type: 'campaign-commit'; readonly projection: CampaignProjection; readonly action: AppAction }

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

export interface RestartPlan {
  readonly runtimeGeneration: number
  readonly suppressHydration: true
  readonly uiState: GameState
}

/** Reset is a lifecycle transition: the next worker must not replay the old completed save. */
export function createRestartPlan(runtimeGeneration: number): RestartPlan {
  return {
    runtimeGeneration: runtimeGeneration + 1,
    suppressHydration: true,
    uiState: createInitialGameState(),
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
    case 'campaign-commit': {
      const projection = action.projection
      return withAction(state, `campaign-v1:${serializeTrustedAction(action.action)}`, {
        phase: projection.phase === 'negotiation' ? 'coalition' : projection.phase,
        selectedDecisionId: projection.policy?.id ?? null,
        selectedPartyIds: [], coalition: null, legislation: null, implementation: null, election: null,
        campaign: { schemaVersion: projection.schemaVersion, date: projection.date, checkpoint: campaignCheckpoint(projection) },
      })
    }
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
    case 'select-decision-pending':
      return { ...state, selectedDecisionId: action.decisionId, error: null, status: 'ready' }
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
    case 'worker-commit': {
      const phase: Record<SyntheticProjection['phase'], GameState['phase']> = {
        briefing: 'briefing', agenda: 'agenda', negotiation: 'coalition', legislation: 'legislation',
        implementation: 'implementation', media: 'media', election: 'election', complete: 'complete',
      }
      return withAction(state, action.action, { phase: phase[action.projection.phase] })
    }
    case 'worker-error':
      return withError(state, action.action, new Error(action.error))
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

/** Replay equality marker for the public projection; not a signature or trust boundary. */
export function campaignCheckpoint(projection: CampaignProjection): string {
  return replayMarker(260426, [JSON.stringify(projection)])
}
