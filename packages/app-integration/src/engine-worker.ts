import { createErrorEnvelope, parseWorkerBridgeRequest, type EngineCommand, type EngineCommandInput, type EngineCommandRequest, type EngineCommandRequestInput, type WorkerBridgeResponse } from '../../worker-bridge/src/protocol.ts'
import { applyCommand, createInitialState, createSnapshot, toViewModel, type CanonicalState, type EngineCommand as DomainCommand, type EngineViewModel } from '../../engine-core/src/index.ts'
import type { LegislationPipelineEvent } from '../../legislation/src/index.ts'
import type { ApplicationLegislationEvent, ApplicationViewModel, EngineWorkerOptions, EngineWorkerTransport } from './ports.ts'

type SafeOwnDataProperty =
  | { readonly safe: false }
  | { readonly safe: true; readonly present: false }
  | { readonly safe: true; readonly present: true; readonly value: unknown }

function readSafeOwnDataProperty(value: object, key: string): SafeOwnDataProperty {
  try {
    const descriptor = Object.getOwnPropertyDescriptor(value, key)
    if (descriptor === undefined) return { safe: true, present: false }
    if (!Object.prototype.hasOwnProperty.call(descriptor, 'value')) return { safe: false }
    return { safe: true, present: true, value: descriptor.value }
  } catch {
    return { safe: false }
  }
}

function fallbackRequestMetadata(message: unknown): { requestId: string; sequence: number } {
  const fallback = { requestId: 'invalid-request', sequence: 1 }
  if (typeof message !== 'object' || message === null) return fallback

  const requestId = readSafeOwnDataProperty(message, 'requestId')
  if (requestId.safe && requestId.present && typeof requestId.value === 'string' && requestId.value.length > 0) {
    fallback.requestId = requestId.value
  }

  const sequence = readSafeOwnDataProperty(message, 'sequence')
  if (sequence.safe && sequence.present && typeof sequence.value === 'number' && Number.isSafeInteger(sequence.value) && sequence.value > 0) {
    fallback.sequence = sequence.value
  }

  return fallback
}

function commandToDomain(command: EngineCommand): DomainCommand | undefined {
  switch (command.type) {
    case 'advance':
      return (command.payload.unit === 'day' || command.payload.unit === 'month')
        && typeof command.payload.amount === 'number'
        && Number.isSafeInteger(command.payload.amount)
        ? { type: 'advance', unit: command.payload.unit, amount: command.payload.amount }
        : undefined
    case 'adjust-treasury':
      return typeof command.payload.delta === 'number' && Number.isSafeInteger(command.payload.delta)
        ? { type: 'adjust-treasury', delta: command.payload.delta }
        : undefined
    case 'set-paused':
      return typeof command.payload.paused === 'boolean'
        ? { type: 'set-paused', paused: command.payload.paused }
        : undefined
    case 'open-agenda': return { type: 'open-agenda' }
    case 'open-negotiation': return { type: 'open-negotiation' }
    case 'make-offer':
      return typeof command.payload.offerId === 'string' && typeof command.payload.actorId === 'string' && typeof command.payload.subject === 'string' && typeof command.payload.expiresOn === 'string'
        ? { type: 'make-offer', offerId: command.payload.offerId, actorId: command.payload.actorId, subject: command.payload.subject, expiresOn: command.payload.expiresOn }
        : undefined
    case 'respond-to-offer':
      return typeof command.payload.offerId === 'string' ? { type: 'respond-to-offer', offerId: command.payload.offerId } : undefined
    case 'propose-legislation':
      return typeof command.payload.proposalId === 'string'
        && typeof command.payload.title === 'string'
        && (command.payload.kind === 'ordinary' || command.payload.kind === 'budget')
        && typeof command.payload.institution === 'string'
        && Number.isSafeInteger(command.payload.resources)
        && Number.isSafeInteger(command.payload.implementationLagDays)
        ? {
          type: 'propose-legislation',
          proposalId: command.payload.proposalId,
          title: command.payload.title,
          kind: command.payload.kind,
          institution: command.payload.institution,
          resources: command.payload.resources,
          implementationLagDays: command.payload.implementationLagDays,
        }
        : undefined
    case 'open-media': return { type: 'open-media' }
    case 'publish-media':
      return typeof command.payload.mediaId === 'string' && typeof command.payload.headline === 'string' && typeof command.payload.sourceLabel === 'string'
        ? { type: 'publish-media', mediaId: command.payload.mediaId, headline: command.payload.headline, sourceLabel: command.payload.sourceLabel }
        : undefined
    case 'campaign-action':
      return typeof command.payload.actionId === 'string' && typeof command.payload.kind === 'string' && Number.isSafeInteger(command.payload.cost) && Number.isSafeInteger(command.payload.influence)
        ? { type: 'campaign-action', actionId: command.payload.actionId, kind: command.payload.kind, cost: command.payload.cost, influence: command.payload.influence }
        : undefined
    case 'publish-poll':
      return typeof command.payload.pollId === 'string' && typeof command.payload.subjectId === 'string' && typeof command.payload.sourceLabel === 'string'
        ? { type: 'publish-poll', pollId: command.payload.pollId, subjectId: command.payload.subjectId, share: command.payload.share, marginOfError: command.payload.marginOfError, sampleSize: command.payload.sampleSize, sourceLabel: command.payload.sourceLabel }
        : undefined
    case 'start-election': return { type: 'start-election' }
    case 'resolve-election': return { type: 'resolve-election' }
    default: return undefined
  }
}
export function createEngineWorkerTransport(options: EngineWorkerOptions): EngineWorkerTransport {
  let state = createInitialState(options.seed, options.initialDate ?? '2025-01-01')
  const requests: EngineCommandRequest[] = []
  const listeners = new Set<(message: unknown) => void>()
  // Ledger invariant: nextTransportSequence is the only admissible request
  // sequence, nextCommandExpectedSequence is the expectedSequence on that
  // request, and identity sets contain every accepted request (including
  // domain-rejected requests, which consume their transport sequence).
  let nextTransportSequence = 1
  let nextCommandExpectedSequence = 0
  const requestIds = new Set<string>()
  const commandIds = new Set<string>()
  const idempotencyKeys = new Set<string>()
  const emit = (response: WorkerBridgeResponse): void => {
    for (const listener of listeners) listener(response)
  }
  const respond = (request: EngineCommandRequest): void => {
    const domainCommand = commandToDomain(request.command)
    const result = domainCommand === undefined
      ? { accepted: false, state, errors: ['INVALID_COMMAND: unsupported or malformed command payload'] }
      : applyCommand(state, domainCommand)
    if (!result.accepted) {
      emit(createErrorEnvelope({ requestId: request.requestId, sequence: request.sequence, error: { code: 'COMMAND_REJECTED', message: result.errors.join('; ') } }))
      return
    }
    state = result.state
    const response: WorkerBridgeResponse = { protocolVersion: 1, kind: 'ViewModelEnvelope', requestId: request.requestId, sequence: request.sequence, stateHash: createSnapshot(state).hash, viewModel: projectApplicationView(toViewModel(state)) }
    emit(response)
  }
  return {
    postMessage(message) {
      const parsed = parseWorkerBridgeRequest(message)
      if (parsed.ok === false) {
        const metadata = fallbackRequestMetadata(message)
        emit(createErrorEnvelope({ requestId: metadata.requestId, sequence: metadata.sequence, error: { code: parsed.error.code, message: parsed.error.message } }))
        return
      }
      const request = parsed.value
      const duplicate = requestIds.has(request.requestId)
        || request.command.commandId !== '' && commandIds.has(request.command.commandId)
        || idempotencyKeys.has(request.command.idempotencyKey)
        || requests.some((candidate) => candidate.sequence === request.sequence)
      if (duplicate) {
        emit(createErrorEnvelope({
          requestId: request.requestId,
          sequence: request.sequence,
          error: { code: 'DUPLICATE_REQUEST', message: 'The worker already received this request identity.' },
        }))
        return
      }
      if (request.sequence !== nextTransportSequence) {
        emit(createErrorEnvelope({
          requestId: request.requestId,
          sequence: request.sequence,
          error: { code: 'OUT_OF_ORDER', message: `Expected transport sequence ${nextTransportSequence}, received ${request.sequence}.` },
        }))
        return
      }
      if (request.command.expectedSequence !== nextCommandExpectedSequence) {
        emit(createErrorEnvelope({
          requestId: request.requestId,
          sequence: request.sequence,
          error: { code: 'OUT_OF_ORDER', message: `Expected command expectedSequence ${nextCommandExpectedSequence}, received ${request.command.expectedSequence}.` },
        }))
        return
      }
      requestIds.add(request.requestId)
      commandIds.add(request.command.commandId)
      idempotencyKeys.add(request.command.idempotencyKey)
      requests.push(request)
      nextTransportSequence += 1
      nextCommandExpectedSequence += 1
      respond(request)
    },
    subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener) },
    receivedRequests() { return requests.slice() },
  }
}
export function createCommandEnvelope(input: EngineCommandInput): EngineCommand {
  return { schemaVersion: 1, kind: 'EngineCommand', ...input } as EngineCommand
}
export function createInitialWorkerRequest(input: EngineCommandRequestInput): EngineCommandRequest { return { protocolVersion: 1, kind: 'EngineCommandRequest', ...input } }
export type { CanonicalState }

function projectApplicationView(view: EngineViewModel): ApplicationViewModel {
  return recursivelyFreeze({
    date: view.date,
    dayIndex: view.dayIndex,
    month: view.month,
    year: view.year,
    paused: view.paused,
    treasury: view.treasury,
    phase: view.phase,
    ...(view.scenario === undefined ? {} : {
      scenario: {
        scenarioId: view.scenario.scenarioId,
        title: view.scenario.title,
        role: view.scenario.role,
        totalSeats: view.scenario.totalSeats,
        parties: view.scenario.parties.map((party) => ({ partyId: party.partyId, label: party.label, seats: party.seats })),
      },
    }),
    ...(view.negotiation === undefined ? {} : {
      negotiation: {
        status: view.negotiation.status,
        ...(view.negotiation.offer === undefined ? {} : { offer: { ...view.negotiation.offer } }),
        ...(view.negotiation.resolution === undefined ? {} : { resolution: { ...view.negotiation.resolution } }),
      },
    }),
    ...(view.legislation === undefined ? {} : {
      legislation: {
        proposalId: view.legislation.proposalId,
        title: view.legislation.title,
        kind: view.legislation.kind,
        events: view.legislation.events.map(projectApplicationEvent),
        implementation: {
          institution: view.legislation.implementation.institution,
          resources: view.legislation.implementation.resources,
          approvedOn: view.legislation.implementation.approvedOn,
          dueDate: view.legislation.implementation.dueDate,
          lagDays: view.legislation.implementation.lagDays,
          status: view.legislation.implementation.status,
          ...(view.legislation.implementation.effectiveOn === undefined ? {} : { effectiveOn: view.legislation.implementation.effectiveOn }),
          ...(view.legislation.implementation.reason === undefined ? {} : { reason: view.legislation.implementation.reason }),
          ...(view.legislation.implementation.uncertainty === undefined ? {} : { uncertainty: { ...view.legislation.implementation.uncertainty } }),
        },
      },
    }),
    ...(view.media === undefined ? {} : { media: view.media.map((item) => ({ ...item })) }),
    ...(view.polls === undefined ? {} : { polls: view.polls.map((item) => ({ ...item })) }),
    ...(view.campaign === undefined ? {} : { campaign: { ...view.campaign } }),
    ...(view.election === undefined ? {} : {
      election: {
        status: view.election.status,
        ...(view.election.winner === undefined ? {} : { winner: view.election.winner }),
        ...(view.election.reason === undefined ? {} : { reason: view.election.reason }),
        ...(view.election.causes === undefined ? {} : { causes: [...view.election.causes] }),
        ...(view.election.totalVotes === undefined ? {} : { totalVotes: view.election.totalVotes }),
        ...(view.election.totalSeats === undefined ? {} : { totalSeats: view.election.totalSeats }),
        ...(view.election.seatsAllocated === undefined ? {} : { seatsAllocated: view.election.seatsAllocated }),
        ...(view.election.results === undefined ? {} : { results: view.election.results.map((result) => ({ ...result })) }),
        ...(view.election.tieBreaks === undefined ? {} : { tieBreaks: view.election.tieBreaks }),
        ...(view.election.events === undefined ? {} : { events: view.election.events.map((event) => ({ ...event, candidateIds: [...event.candidateIds] })) }),
      },
    }),
  })
}

function recursivelyFreeze<T>(value: T): T {
  if (value === null || typeof value !== 'object') return value
  for (const nested of Object.values(value as Record<string, unknown>)) recursivelyFreeze(nested)
  return Object.isFrozen(value) ? value : Object.freeze(value) as T
}

function projectApplicationEvent(event: LegislationPipelineEvent): ApplicationLegislationEvent {
  return 'majority' in event
    ? {
      sequence: event.sequence,
      type: event.type,
      proposalId: event.proposalId,
      title: event.title,
      kind: event.kind,
      phase: event.phase,
      majority: event.majority,
      rulePackId: event.rulePackId,
    }
    : {
      sequence: event.sequence,
      type: event.type,
      proposalId: event.proposalId,
      title: event.title,
      kind: event.kind,
      phase: event.phase,
      rulePackId: event.rulePackId,
    }
}
