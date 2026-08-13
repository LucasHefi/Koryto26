import {
  applyCommand,
  createInitialState,
  toViewModel,
  type CanonicalState,
  type EngineCommand,
} from '../../engine-core/src/index.ts'
import {
  addDays,
  createScheduler,
  type IsoDate,
} from '../../scheduler/src/index.ts'
import {
  createBudgetRulePack,
  createOrdinaryRulePack,
  runLegislationPipeline,
  type LegislationKind,
  type LegislationPipelineEvent,
  type LegislationProposal,
} from '../../legislation/src/index.ts'
import {
  projectBriefingViewModel,
  type AgendaItem,
  type BriefingViewModel,
  type DecisionSheet,
  type InformationItem,
  type MediaItem,
  type PollObservation,
} from '../../briefing-media/src/index.ts'

export const APP_INTEGRATION_SCHEMA_VERSION = 1 as const
export const IMPLEMENTATION_LAG_DAYS = 7 as const

export type AppPhase =
  | 'briefing'
  | 'agenda'
  | 'negotiation'
  | 'legislation'
  | 'implementation'
  | 'media'
  | 'election'
  | 'complete'

export type HistoricalPackInput =
  | { readonly status: 'unavailable'; readonly reason: string }
  | { readonly status: 'available'; readonly packId: string; readonly dataCutoff: string }

export type HistoricalDataProjection =
  | { readonly status: 'open'; readonly reason: string }
  | { readonly status: 'available'; readonly packId: string; readonly dataCutoff: string }

export interface AppBriefingInput {
  readonly information?: readonly InformationItem[]
  readonly agenda?: readonly AgendaItem[]
  readonly media?: readonly MediaItem[]
  readonly polls?: readonly PollObservation[]
  readonly decisions?: readonly DecisionSheet[]
  readonly feedLimit?: number
}

export interface AppOptions {
  readonly seed: number
  readonly startDate?: string
  readonly roleLabel?: string
  readonly situation?: string
  readonly historicalPack: HistoricalPackInput
  readonly briefing?: AppBriefingInput
}

interface CommandMeta {
  /** Sequence of the last accepted command; initial state is sequence zero. */
  readonly expectedSequence?: number
}

export type ElectionWinner = 'player' | 'opponent' | 'coalition'
export type NegotiationOutcome = 'accepted' | 'rejected' | 'countered' | 'deferred'

export type AppCommand =
  | ({ readonly type: 'open-agenda' } & CommandMeta)
  | ({ readonly type: 'open-negotiation' } & CommandMeta)
  | ({
      readonly type: 'make-offer'
      readonly offerId: string
      readonly actorId: string
      readonly subject: string
      readonly expiresOn: string
    } & CommandMeta)
  | ({ readonly type: 'respond-to-offer'; readonly outcome: NegotiationOutcome; readonly reason?: string } & CommandMeta)
  | ({ readonly type: 'propose-legislation'; readonly proposalId: string; readonly title: string; readonly kind: LegislationKind } & CommandMeta)
  | ({ readonly type: 'advance-legislation' } & CommandMeta)
  | ({ readonly type: 'advance-time'; readonly days: number } & CommandMeta)
  | ({ readonly type: 'publish-media'; readonly mediaId: string; readonly headline: string } & CommandMeta)
  | ({
      readonly type: 'record-poll'
      readonly pollId: string
      readonly subjectId: string
      readonly share: number
      readonly marginOfError: number
      readonly sampleSize: number
    } & CommandMeta)
  | ({ readonly type: 'start-election' } & CommandMeta)
  | ({ readonly type: 'resolve-election'; readonly winner?: ElectionWinner; readonly seats?: number } & CommandMeta)

export type AppErrorCode =
  | 'INVALID_COMMAND'
  | 'INVALID_PHASE'
  | 'INVALID_SEQUENCE'
  | 'ENGINE_REJECTED'
  | 'DOMAIN_REJECTION'
  | 'OPEN_DATA'

export class AppIntegrationError extends Error {
  readonly code: AppErrorCode
  readonly commandType?: string

  constructor(code: AppErrorCode, message: string, commandType?: string) {
    super(message)
    this.name = 'AppIntegrationError'
    this.code = code
    if (commandType !== undefined) this.commandType = commandType
  }
}

export interface OfferProjection {
  readonly offerId: string
  readonly actorId: string
  readonly subject: string
  readonly expiresOn: string
  readonly outcome?: NegotiationOutcome
  readonly reason?: string
}

export interface NegotiationProjection {
  readonly status: 'idle' | 'open' | 'offered' | NegotiationOutcome
  readonly offer?: OfferProjection
}

export interface LegislationProjection {
  readonly status: 'idle' | 'proposed' | 'enacted'
  readonly phase: 'idle' | 'draft' | 'enacted'
  readonly proposal?: Pick<LegislationProposal, 'proposalId' | 'title' | 'kind'>
  readonly events: readonly LegislationPipelineEvent[]
}

export interface ImplementationProjection {
  readonly status: 'idle' | 'planned' | 'complete'
  readonly approvedOn?: string
  readonly effectiveOn?: string
  readonly completedOn?: string
  /** OPEN means no historical or simulated implementation outcome was supplied. */
  readonly outcome: 'open' | 'not-applicable'
  readonly reason?: string
}

export interface MediaProjectionItem {
  readonly mediaId: string
  readonly headline: string
  readonly publishedOn: string
  readonly truth: 'simulated'
}

export interface PollProjectionItem {
  readonly pollId: string
  readonly subjectId: string
  readonly share: number
  readonly marginOfError: number
  readonly sampleSize: number
  readonly publishedOn: string
  readonly truth: 'simulated'
}

export interface AppProjection {
  readonly schemaVersion: typeof APP_INTEGRATION_SCHEMA_VERSION
  readonly sequence: number
  readonly phase: AppPhase
  readonly date: IsoDate
  readonly dayIndex: number
  readonly historicalData: HistoricalDataProjection
  readonly briefing: BriefingViewModel
  readonly agenda: { readonly status: 'open' | 'available'; readonly items: readonly AgendaItem[] }
  readonly negotiation: NegotiationProjection
  readonly legislation: LegislationProjection
  readonly implementation: ImplementationProjection
  readonly media: { readonly status: 'open' | 'available'; readonly items: readonly MediaProjectionItem[] }
  readonly polls: { readonly status: 'open' | 'available'; readonly items: readonly PollProjectionItem[] }
  readonly election: {
    readonly status: 'idle' | 'open' | 'resolved'
    readonly winner?: ElectionWinner
    readonly seats?: number
    readonly reason?: string
  }
}

export type AppDispatchResult =
  | { readonly ok: true; readonly sequence: number; readonly projection: AppProjection }
  | { readonly ok: false; readonly error: AppIntegrationError }

export interface ApplicationAdapter {
  readonly dispatch: (command: AppCommand) => AppDispatchResult
  readonly getProjection: () => AppProjection
}

interface InternalState {
  readonly engine: CanonicalState
  readonly phase: AppPhase
  readonly sequence: number
  readonly negotiation: NegotiationProjection
  readonly legislation: LegislationProjection
  readonly implementation: ImplementationProjection
  readonly media: readonly MediaProjectionItem[]
  readonly polls: readonly PollProjectionItem[]
  readonly election: AppProjection['election']
}

export function createApp(options: AppOptions): ApplicationAdapter {
  validateOptions(options)
  const stableOptions = deepFreeze(clone(options))
  let state: InternalState = {
    engine: createInitialState(stableOptions.seed, stableOptions.startDate ?? '2025-01-01'),
    phase: 'briefing',
    sequence: 0,
    negotiation: { status: 'idle' },
    legislation: { status: 'idle', phase: 'idle', events: [] },
    implementation: { status: 'idle', outcome: 'not-applicable' },
    media: [],
    polls: [],
    election: { status: 'idle' },
  }

  return {
    dispatch(command) {
      const commandType = commandTypeOf(command)
      try {
        validateCommand(command)
        if (command.expectedSequence !== undefined && command.expectedSequence !== state.sequence) {
          throw new AppIntegrationError(
            'INVALID_SEQUENCE',
            `Expected sequence ${state.sequence}, received ${command.expectedSequence}.`,
            commandType,
          )
        }
        const next = reduce(state, command)
        state = { ...next, sequence: state.sequence + 1 }
        return { ok: true, sequence: state.sequence, projection: project(state, stableOptions) }
      } catch (caught: unknown) {
        if (caught instanceof AppIntegrationError) return { ok: false, error: caught }
        const message = caught instanceof Error ? caught.message : 'Application command failed.'
        return { ok: false, error: new AppIntegrationError('DOMAIN_REJECTION', message, commandType) }
      }
    },
    getProjection: () => project(state, stableOptions),
  }
}

function reduce(state: InternalState, command: AppCommand): InternalState {
  switch (command.type) {
    case 'open-agenda':
      requirePhase(state, 'briefing', command.type)
      return { ...state, phase: 'agenda' }
    case 'open-negotiation':
      requirePhase(state, 'agenda', command.type)
      return { ...state, phase: 'negotiation', negotiation: { status: 'open' } }
    case 'make-offer':
      requirePhase(state, 'negotiation', command.type)
      if (!['open', 'countered', 'deferred'].includes(state.negotiation.status)) {
        throw new AppIntegrationError('INVALID_PHASE', 'Negotiation is not accepting a new offer.', command.type)
      }
      return {
        ...state,
        negotiation: {
          status: 'offered',
          offer: {
            offerId: command.offerId,
            actorId: command.actorId,
            subject: command.subject,
            expiresOn: command.expiresOn,
          },
        },
      }
    case 'respond-to-offer': {
      requirePhase(state, 'negotiation', command.type)
      if (state.negotiation.status !== 'offered' || state.negotiation.offer === undefined) {
        throw new AppIntegrationError('INVALID_PHASE', 'There is no offer to respond to.', command.type)
      }
      if (command.outcome !== 'accepted' && command.reason === undefined) {
        throw new AppIntegrationError('INVALID_COMMAND', `${command.outcome} responses need an explicit reason.`, command.type)
      }
      const offer = {
        ...state.negotiation.offer,
        outcome: command.outcome,
        ...(command.reason === undefined ? {} : { reason: command.reason }),
      }
      return {
        ...state,
        phase: command.outcome === 'accepted' || command.outcome === 'rejected' ? 'legislation' : 'negotiation',
        negotiation: { status: command.outcome, offer },
      }
    }
    case 'propose-legislation':
      requirePhase(state, 'legislation', command.type)
      if (state.negotiation.status !== 'accepted' && state.negotiation.status !== 'rejected') {
        throw new AppIntegrationError('INVALID_PHASE', 'A concluded negotiation is required first.', command.type)
      }
      return {
        ...state,
        legislation: {
          status: 'proposed',
          phase: 'draft',
          proposal: { proposalId: command.proposalId, title: command.title, kind: command.kind },
          events: [],
        },
      }
    case 'advance-legislation': {
      requirePhase(state, 'legislation', command.type)
      if (state.legislation.status !== 'proposed' || state.legislation.proposal === undefined) {
        throw new AppIntegrationError('INVALID_PHASE', 'A legislation proposal is required first.', command.type)
      }
      const rulePack = state.legislation.proposal.kind === 'budget'
        ? createBudgetRulePack()
        : createOrdinaryRulePack()
      const result = runLegislationPipeline(state.legislation.proposal, rulePack)
      const approvedOn = state.engine.date
      const effectiveOn = addDays(approvedOn, IMPLEMENTATION_LAG_DAYS)
      return {
        ...state,
        phase: 'implementation',
        legislation: {
          status: 'enacted',
          phase: 'enacted',
          proposal: state.legislation.proposal,
          events: result.events,
        },
        implementation: {
          status: 'planned',
          approvedOn,
          effectiveOn,
          outcome: 'open',
          reason: 'Implementation outcome was not supplied; OPEN.',
        },
      }
    }
    case 'advance-time': {
      requirePhase(state, 'implementation', command.type)
      const applied = applyCommand(state.engine, {
        type: 'advance',
        unit: 'day',
        amount: command.days,
      } satisfies EngineCommand)
      if (!applied.accepted) {
        throw new AppIntegrationError('ENGINE_REJECTED', applied.errors.join('; '), command.type)
      }
      const effectiveOn = state.implementation.effectiveOn
      const schedule = effectiveOn === undefined
        ? undefined
        : createScheduler([{ id: 'implementation-complete', cadence: { kind: 'scheduled', dates: [effectiveOn] } }])
      const complete = schedule !== undefined
        && schedule.batch({ from: state.engine.date, to: applied.state.date })
          .some((event) => event.systemId === 'implementation-complete')
      if (!complete) return { ...state, engine: applied.state }
      return {
        ...state,
        engine: applied.state,
        phase: 'media',
        implementation: effectiveOn === undefined
          ? { ...state.implementation, status: 'complete' }
          : { ...state.implementation, status: 'complete', completedOn: effectiveOn },
      }
    }
    case 'publish-media':
      requirePhase(state, 'media', command.type)
      return {
        ...state,
        media: [...state.media, {
          mediaId: command.mediaId,
          headline: command.headline,
          publishedOn: state.engine.date,
          truth: 'simulated',
        }],
      }
    case 'record-poll':
      requirePhase(state, 'media', command.type)
      return {
        ...state,
        polls: [...state.polls, {
          pollId: command.pollId,
          subjectId: command.subjectId,
          share: command.share,
          marginOfError: command.marginOfError,
          sampleSize: command.sampleSize,
          publishedOn: state.engine.date,
          truth: 'simulated',
        }],
      }
    case 'start-election':
      requirePhase(state, 'media', command.type)
      return { ...state, phase: 'election', election: { status: 'open' } }
    case 'resolve-election':
      requirePhase(state, 'election', command.type)
      if (command.winner === undefined || command.seats === undefined) {
        throw new AppIntegrationError('OPEN_DATA', 'Election outcome is OPEN; supply winner and seats explicitly.', command.type)
      }
      return {
        ...state,
        phase: 'complete',
        election: { status: 'resolved', winner: command.winner, seats: command.seats },
      }
  }
}

function project(state: InternalState, options: AppOptions): AppProjection {
  const engine = toViewModel(state.engine)
  const briefing = projectBriefingViewModel({
    currentDate: engine.date,
    roleLabel: options.roleLabel ?? 'OPEN: role not supplied.',
    situation: options.situation ?? 'OPEN: historical briefing data was not supplied.',
    information: options.briefing?.information ?? [],
    agenda: options.briefing?.agenda ?? [],
    media: options.briefing?.media ?? [],
    polls: options.briefing?.polls ?? [],
    decisions: options.briefing?.decisions ?? [],
    ...(options.briefing?.feedLimit === undefined ? {} : { feedLimit: options.briefing.feedLimit }),
  })
  const historicalData: HistoricalDataProjection = options.historicalPack.status === 'unavailable'
    ? { status: 'open', reason: options.historicalPack.reason }
    : { status: 'available', packId: options.historicalPack.packId, dataCutoff: options.historicalPack.dataCutoff }
  const projection: AppProjection = {
    schemaVersion: APP_INTEGRATION_SCHEMA_VERSION,
    sequence: state.sequence,
    phase: state.phase,
    date: engine.date,
    dayIndex: engine.dayIndex,
    historicalData,
    briefing,
    agenda: {
      status: options.briefing?.agenda === undefined ? 'open' : 'available',
      items: briefing.agenda,
    },
    negotiation: state.negotiation,
    legislation: state.legislation,
    implementation: state.implementation,
    media: { status: state.media.length === 0 ? 'open' : 'available', items: state.media },
    polls: { status: state.polls.length === 0 ? 'open' : 'available', items: state.polls },
    election: state.election,
  }
  return deepFreeze(clone(projection))
}

function validateOptions(options: AppOptions): void {
  if (!isRecord(options) || !Number.isSafeInteger(options.seed) || options.seed < 0) {
    throw new AppIntegrationError('INVALID_COMMAND', 'seed must be a non-negative safe integer.')
  }
  if (!isRecord(options.historicalPack)) {
    throw new AppIntegrationError('OPEN_DATA', 'Historical pack availability must be explicit.')
  }
  if (options.historicalPack.status === 'unavailable') {
    if (typeof options.historicalPack.reason !== 'string' || options.historicalPack.reason.trim() === '') {
      throw new AppIntegrationError('OPEN_DATA', 'An unavailable historical pack needs an explicit reason.')
    }
  } else if (
    options.historicalPack.status !== 'available'
    || options.historicalPack.packId.trim() === ''
    || options.historicalPack.dataCutoff.trim() === ''
  ) {
    throw new AppIntegrationError('INVALID_COMMAND', 'An available historical pack needs id and data cutoff.')
  }
}

function validateCommand(command: AppCommand): void {
  if (!isRecord(command) || typeof command.type !== 'string') {
    throw new AppIntegrationError('INVALID_COMMAND', 'Command must have a supported type.')
  }
  switch (command.type) {
    case 'open-agenda':
    case 'open-negotiation':
    case 'advance-legislation':
    case 'start-election':
      return
    case 'make-offer':
      text(command.offerId, 'offerId', command.type)
      text(command.actorId, 'actorId', command.type)
      text(command.subject, 'subject', command.type)
      isoDate(command.expiresOn, 'expiresOn', command.type)
      return
    case 'respond-to-offer':
      if (!['accepted', 'rejected', 'countered', 'deferred'].includes(command.outcome)) {
        throw new AppIntegrationError('INVALID_COMMAND', 'Unsupported negotiation outcome.', command.type)
      }
      if (command.reason !== undefined && (typeof command.reason !== 'string' || command.reason.trim() === '')) {
        throw new AppIntegrationError('INVALID_COMMAND', 'A response reason must be non-empty.', command.type)
      }
      return
    case 'propose-legislation':
      text(command.proposalId, 'proposalId', command.type)
      text(command.title, 'title', command.type)
      if (command.kind !== 'ordinary' && command.kind !== 'budget') {
        throw new AppIntegrationError('INVALID_COMMAND', 'Legislation kind must be ordinary or budget.', command.type)
      }
      return
    case 'advance-time':
      if (!Number.isSafeInteger(command.days) || command.days <= 0) {
        throw new AppIntegrationError('INVALID_COMMAND', 'days must be a positive safe integer.', command.type)
      }
      return
    case 'publish-media':
      text(command.mediaId, 'mediaId', command.type)
      text(command.headline, 'headline', command.type)
      return
    case 'record-poll':
      text(command.pollId, 'pollId', command.type)
      text(command.subjectId, 'subjectId', command.type)
      if (!Number.isFinite(command.share) || command.share < 0 || command.share > 100) {
        throw new AppIntegrationError('INVALID_COMMAND', 'share must be a percentage from 0 to 100.', command.type)
      }
      if (!Number.isFinite(command.marginOfError) || command.marginOfError < 0) {
        throw new AppIntegrationError('INVALID_COMMAND', 'marginOfError must be non-negative.', command.type)
      }
      if (!Number.isSafeInteger(command.sampleSize) || command.sampleSize <= 0) {
        throw new AppIntegrationError('INVALID_COMMAND', 'sampleSize must be a positive safe integer.', command.type)
      }
      return
    case 'resolve-election':
      if (command.winner !== undefined && !['player', 'opponent', 'coalition'].includes(command.winner)) {
        throw new AppIntegrationError('INVALID_COMMAND', 'Unsupported election winner.', command.type)
      }
      if (command.seats !== undefined && (!Number.isSafeInteger(command.seats) || command.seats < 0)) {
        throw new AppIntegrationError('INVALID_COMMAND', 'seats must be a non-negative safe integer.', command.type)
      }
      return
    default:
      throw new AppIntegrationError('INVALID_COMMAND', 'Unsupported application command.')
  }
}

function requirePhase(state: InternalState, expected: AppPhase, commandType: string): void {
  if (state.phase !== expected) {
    throw new AppIntegrationError('INVALID_PHASE', `${commandType} requires ${expected}; current phase is ${state.phase}.`, commandType)
  }
}

function text(value: unknown, field: string, commandType: string): asserts value is string {
  if (typeof value !== 'string' || value.trim() === '') {
    throw new AppIntegrationError('INVALID_COMMAND', `${field} must be a non-empty string.`, commandType)
  }
}

function isoDate(value: unknown, field: string, commandType: string): asserts value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    throw new AppIntegrationError('INVALID_COMMAND', `${field} must use YYYY-MM-DD.`, commandType)
  }
}

function commandTypeOf(value: unknown): string | undefined {
  return isRecord(value) && typeof value.type === 'string' ? value.type : undefined
}

function isRecord(value: unknown): value is Record<string, any> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function clone<T>(value: T): T {
  if (Array.isArray(value)) return value.map((item) => clone(item)) as T
  if (isRecord(value)) {
    const result: Record<string, unknown> = {}
    for (const key of Object.keys(value)) result[key] = clone(value[key])
    return result as T
  }
  return value
}

function deepFreeze<T>(value: T): T {
  if (value !== null && typeof value === 'object' && !Object.isFrozen(value)) {
    for (const child of Object.values(value as Record<string, unknown>)) deepFreeze(child)
    Object.freeze(value)
  }
  return value
}
