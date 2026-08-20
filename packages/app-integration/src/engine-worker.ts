import { createEngineCommand, createErrorEnvelope, createViewModelEnvelope, parseWorkerBridgeRequest, type EngineCommand, type EngineCommandRequest, type EngineCommandRequestInput, type JsonObject, type WorkerBridgeResponse } from '../../worker-bridge/src/protocol.ts'
import { createMessagePortTransport } from '../../worker-bridge/src/transport.ts'
import { applyCanonicalLegacyCommand, applyCanonicalSyntheticCommand, consumeCanonicalTimelineSlot, createCanonicalTimeline, createCanonicalTimelineSnapshot, toViewModel, type CanonicalState, type CanonicalTimeline, type EngineCommand as DomainCommand, type SyntheticCommand } from '../../engine-core/src/index.ts'
import type { EngineWorkerOptions, EngineWorkerTransport } from './ports.ts'
import { freezeProjectionSnapshot, projectCanonicalState } from './projection.ts'
function asJsonObject(value: Record<string, unknown>): JsonObject { return value as JsonObject }
function stableJson(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value)
  if (Array.isArray(value)) return `[${value.map(stableJson).join(',')}]`
  return `{${Object.keys(value as Record<string, unknown>).sort().map((key) => `${JSON.stringify(key)}:${stableJson((value as Record<string, unknown>)[key])}`).join(',')}}`
}
function deepFreeze<T>(value: T): T {
  if (value !== null && typeof value === 'object' && !Object.isFrozen(value)) {
    for (const key of Reflect.ownKeys(value)) deepFreeze((value as Record<string | symbol, unknown>)[key])
    Object.freeze(value)
  }
  return value
}
const MAX_RESULT_LEDGER = 64
function commandToDomain(command: EngineCommand): DomainCommand {
  switch (command.type) {
    case 'advance': return { type: 'advance', unit: command.payload.unit as 'day' | 'month', amount: command.payload.amount as number }
    case 'adjust-treasury': return { type: 'adjust-treasury', delta: command.payload.delta as number }
    case 'set-paused': return { type: 'set-paused', paused: command.payload.paused as boolean }
    case 'record-fiscal-period': return { type: 'record-fiscal-period', taxRevenue: command.payload.taxRevenue as number, spending: command.payload.spending as number, debtChange: command.payload.debtChange as number }
    default: return { type: command.type } as never
  }
}
function syntheticCommand(command: EngineCommand): SyntheticCommand | undefined {
  const p = command.payload
  const exact = (keys: readonly string[]) => Reflect.ownKeys(p).length === keys.length && Reflect.ownKeys(p).every((key) => typeof key === 'string' && keys.includes(key))
  if ((command.type === 'synthetic-open-agenda' || command.type === 'synthetic-open-negotiation' || command.type === 'synthetic-approve-legislation' || command.type === 'synthetic-implement' || command.type === 'synthetic-start-election') && exact([])) return { type: command.type } as SyntheticCommand
  if (command.type === 'synthetic-advance-time' && exact(['days'])) return { type: command.type, days: p.days as number }
  if (command.type === 'synthetic-make-offer' && exact(['offerId', 'actorId', 'subject'])) return { type: command.type, offerId: p.offerId as string, actorId: p.actorId as string, subject: p.subject as string }
  if (command.type === 'synthetic-respond-offer' && (exact(['outcome']) || exact(['outcome', 'reason']))) return { type: command.type, outcome: p.outcome as 'accepted' | 'rejected' | 'countered' | 'deferred', ...(p.reason === undefined ? {} : { reason: p.reason as string }) }
  if (command.type === 'synthetic-propose-legislation' && exact(['proposalId', 'title'])) return { type: command.type, proposalId: p.proposalId as string, title: p.title as string }
  if (command.type === 'synthetic-publish-media' && exact(['mediaId', 'headline'])) return { type: command.type, mediaId: p.mediaId as string, headline: p.headline as string }
  if (command.type === 'synthetic-publish-poll' && exact(['pollId', 'subjectId', 'share', 'marginOfError'])) return { type: command.type, pollId: p.pollId as string, subjectId: p.subjectId as string, share: p.share as number, marginOfError: p.marginOfError as number }
  if (command.type === 'synthetic-resolve-election' && exact(['votes']) && Array.isArray(p.votes)) return { type: command.type, votes: p.votes as [number, number, number] }
  return undefined
}
export function createEngineWorkerTransport(options: EngineWorkerOptions): EngineWorkerTransport {
  if (options.worker !== undefined) {
    const transport = createMessagePortTransport(options.worker)
    options.worker.postMessage({ kind: 'EngineWorkerInit', seed: options.seed, initialDate: options.initialDate ?? '2025-01-01' })
    return { ...transport, receivedRequests: () => [] }
  }
  let timeline: CanonicalTimeline = createCanonicalTimeline(options.seed, options.initialDate ?? '2025-01-01')
  const requests: EngineCommandRequest[] = []
  const listeners = new Set<(message: unknown) => void>()
  let lastSequence = 0
  const idempotencyKeys = new Set<string>()
  let projection = undefined as ReturnType<typeof projectCanonicalState> | undefined
  const resultLedger = new Map<string, { readonly fingerprint: string; readonly response: WorkerBridgeResponse }>()
  const publish = (request: EngineCommandRequest, response: WorkerBridgeResponse): void => {
    const immutable = deepFreeze(response)
    resultLedger.set(request.requestId, { fingerprint: stableJson(request), response: immutable })
    while (resultLedger.size > MAX_RESULT_LEDGER) resultLedger.delete(resultLedger.keys().next().value as string)
     for (const listener of listeners) listener(immutable)
  }
  const respond = (request: EngineCommandRequest): void => {
    const fingerprint = stableJson(request)
    const cached = resultLedger.get(request.requestId)
    if (cached !== undefined) {
      if (cached.fingerprint === fingerprint) publish(request, cached.response)
       else for (const listener of listeners) listener(deepFreeze(createErrorEnvelope({ requestId: request.requestId, sequence: request.sequence, error: { code: 'DUPLICATE_REQUEST', message: 'Request identity was reused with altered content.', details: { sequenceConsumed: false } } })))
      return
    }
    if (request.sequence !== lastSequence + 1 || request.command.expectedSequence !== lastSequence || idempotencyKeys.has(request.command.idempotencyKey)) {
       const response = createErrorEnvelope({ requestId: request.requestId, sequence: request.sequence, error: { code: 'OUT_OF_ORDER', message: 'Request sequence or idempotency key was already consumed.', details: { sequenceConsumed: false } } })
      publish(request, response)
      return
    }
    const syntheticInput = syntheticCommand(request.command)
    if (request.command.type.startsWith('synthetic-') && syntheticInput === undefined) {
       const response = createErrorEnvelope({ requestId: request.requestId, sequence: request.sequence, error: { code: 'INVALID_COMMAND', message: 'Malformed or unsupported synthetic command.', details: { sequenceConsumed: false } } })
       for (const listener of listeners) listener(deepFreeze(response))
      return
    }
    if (syntheticInput !== undefined) {
       const syntheticResult = applyCanonicalSyntheticCommand(timeline, syntheticInput, request.sequence)
      if (!syntheticResult.accepted) {
        timeline = consumeCanonicalTimelineSlot(timeline, request.sequence)
        lastSequence = request.sequence; idempotencyKeys.add(request.command.idempotencyKey)
       publish(request, createErrorEnvelope({ requestId: request.requestId, sequence: request.sequence, error: { code: 'COMMAND_REJECTED', message: syntheticResult.errors.join('; ') } }))
        return
      }
       timeline = syntheticResult.timeline; lastSequence = request.sequence; idempotencyKeys.add(request.command.idempotencyKey)
       const snapshot = createCanonicalTimelineSnapshot(timeline)
        projection = freezeProjectionSnapshot({ ...projectCanonicalState(timeline.legacy, request.sequence, snapshot.hash, projection, syntheticResult.events[0]), events: Object.freeze([syntheticResult.events[0]]), synthetic: { phase: timeline.synthetic.phase, sequence: timeline.synthetic.sequence, provenance: 'synthetic-test', negotiation: timeline.synthetic.negotiation.status, legislation: timeline.synthetic.legislation.status, implementation: timeline.synthetic.implementation, mediaCount: timeline.synthetic.media.length, pollCount: timeline.synthetic.polls.length, election: timeline.synthetic.election ?? null } })
       const response: WorkerBridgeResponse = createViewModelEnvelope({ requestId: request.requestId, sequence: request.sequence, stateHash: snapshot.hash, viewModel: { ...toViewModel(timeline.legacy) } as unknown as JsonObject, projection: projection as unknown as JsonObject })
       publish(request, response)
      return
    }
    const result = applyCanonicalLegacyCommand(timeline, commandToDomain(request.command), request.sequence)
    if (!result.accepted) {
      timeline = consumeCanonicalTimelineSlot(timeline, request.sequence)
      lastSequence = request.sequence
      idempotencyKeys.add(request.command.idempotencyKey)
      const response: WorkerBridgeResponse = { protocolVersion: 1, kind: 'ErrorEnvelope', requestId: request.requestId, sequence: request.sequence, error: { code: 'COMMAND_REJECTED', message: result.errors.join('; ') } }
       publish(request, response)
      return
    }
    timeline = result.timeline
    lastSequence = request.sequence
    idempotencyKeys.add(request.command.idempotencyKey)
    const snapshot = createCanonicalTimelineSnapshot(timeline)
    projection = projectCanonicalState(timeline.legacy, request.sequence, snapshot.hash, projection, result.events[0])
    const response: WorkerBridgeResponse = createViewModelEnvelope({ requestId: request.requestId, sequence: request.sequence, stateHash: snapshot.hash, viewModel: { ...toViewModel(timeline.legacy) } as unknown as JsonObject, projection: projection as unknown as JsonObject })
    publish(request, response)
  }
  return {
    postMessage(message) {
      const parsed = parseWorkerBridgeRequest(message)
      if (parsed.ok === false) return
      requests.push(parsed.value); respond(parsed.value)
    },
    subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener) },
    receivedRequests() { return requests.slice() },
  }
}
export function createUnavailableWorkerTransport(): EngineWorkerTransport {
  const listeners = new Set<(message: unknown) => void>()
  const requests: EngineCommandRequest[] = []
  return { postMessage(message) { requests.push(message); for (const listener of listeners) listener(createErrorEnvelope({ requestId: message.requestId, sequence: message.sequence, error: { code: 'WORKER_UNAVAILABLE', message: 'A real Worker is unavailable; no in-process simulation was started.' } })) }, subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener) }, receivedRequests: () => requests.slice() }
}
export function createCommandEnvelope(input: { readonly commandId: string; readonly idempotencyKey: string; readonly issuedAt: string; readonly expectedSequence: number; readonly type: string; readonly payload: Record<string, unknown> }): EngineCommand {
  return createEngineCommand({ commandId: input.commandId, idempotencyKey: input.idempotencyKey, issuedAt: input.issuedAt, expectedSequence: input.expectedSequence, type: input.type, payload: asJsonObject(input.payload) })
}
export function createInitialWorkerRequest(input: EngineCommandRequestInput): EngineCommandRequest { return { protocolVersion: 1, kind: 'EngineCommandRequest', ...input } }
export type { CanonicalState }
