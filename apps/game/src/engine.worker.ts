import { applyCanonicalLegacyCommand, applyCanonicalSyntheticCommand, consumeCanonicalTimelineSlot, createCanonicalTimeline, createCanonicalTimelineSnapshot, toViewModel, type CanonicalTimeline, type EngineCommand as DomainCommand, type SyntheticCommand } from '../../../packages/engine-core/src/index.ts'
import { createErrorEnvelope, createViewModelEnvelope, parseWorkerBridgeRequest, type EngineCommandRequest, type JsonObject, type WorkerBridgeResponse } from '../../../packages/worker-bridge/src/protocol.ts'
import { freezeProjectionSnapshot, projectCanonicalState, type ProjectionSnapshot } from '../../../packages/app-integration/src/projection.ts'

export interface EngineWorkerHandler {
  readonly handle: (message: unknown) => WorkerBridgeResponse | undefined
}

function toDomain(type: string, payload: Record<string, unknown>): DomainCommand {
  if (type === 'advance') return { type: 'advance', unit: payload.unit as 'day' | 'month', amount: payload.amount as number }
  if (type === 'adjust-treasury') return { type: 'adjust-treasury', delta: payload.delta as number }
  if (type === 'set-paused') return { type: 'set-paused', paused: payload.paused as boolean }
  if (type === 'record-fiscal-period') return { type: 'record-fiscal-period', taxRevenue: payload.taxRevenue as number, spending: payload.spending as number, debtChange: payload.debtChange as number }
  return { type } as never
}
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

function toSynthetic(type: string, payload: Record<string, unknown>): SyntheticCommand | undefined {
  const exact = (keys: readonly string[]) => Reflect.ownKeys(payload).length === keys.length && Reflect.ownKeys(payload).every((key) => typeof key === 'string' && keys.includes(key))
  if ((type === 'synthetic-open-agenda' || type === 'synthetic-open-negotiation' || type === 'synthetic-approve-legislation' || type === 'synthetic-implement' || type === 'synthetic-start-election') && exact([])) return { type } as SyntheticCommand
  if (type === 'synthetic-advance-time' && exact(['days'])) return { type, days: payload.days as number }
  if (type === 'synthetic-make-offer' && exact(['offerId', 'actorId', 'subject'])) return { type, offerId: payload.offerId as string, actorId: payload.actorId as string, subject: payload.subject as string }
  if (type === 'synthetic-respond-offer' && (exact(['outcome']) || exact(['outcome', 'reason']))) return { type, outcome: payload.outcome as 'accepted' | 'rejected' | 'countered' | 'deferred', ...(payload.reason === undefined ? {} : { reason: payload.reason as string }) }
  if (type === 'synthetic-propose-legislation' && exact(['proposalId', 'title'])) return { type, proposalId: payload.proposalId as string, title: payload.title as string }
  if (type === 'synthetic-publish-media' && exact(['mediaId', 'headline'])) return { type, mediaId: payload.mediaId as string, headline: payload.headline as string }
  if (type === 'synthetic-publish-poll' && exact(['pollId', 'subjectId', 'share', 'marginOfError'])) return { type, pollId: payload.pollId as string, subjectId: payload.subjectId as string, share: payload.share as number, marginOfError: payload.marginOfError as number }
  if (type === 'synthetic-resolve-election' && exact(['votes']) && Array.isArray(payload.votes)) return { type, votes: payload.votes as [number, number, number] }
  return undefined
}

interface EngineWorkerInit {
  readonly kind: 'EngineWorkerInit'
  readonly seed: number
  readonly initialDate: string
}

function isEngineWorkerInit(message: unknown): EngineWorkerInit | undefined {
  try {
    if (typeof message !== 'object' || message === null || Array.isArray(message)) return undefined
    const record = message as Record<string, unknown>
    const prototype = Object.getPrototypeOf(record)
    if (prototype !== Object.prototype && prototype !== null) return undefined
    const keys = Reflect.ownKeys(record)
    if (keys.length !== 3 || keys.some((key) => typeof key !== 'string' || !['kind', 'seed', 'initialDate'].includes(key))) return undefined
    const descriptors = new Map(keys.map((key) => [key, Object.getOwnPropertyDescriptor(record, key)]))
    if ([...descriptors.values()].some((descriptor) => descriptor === undefined || !('value' in descriptor))) return undefined
    const kind = descriptors.get('kind')?.value
    const seed = descriptors.get('seed')?.value
    const initialDate = descriptors.get('initialDate')?.value
    if (kind !== 'EngineWorkerInit' || typeof seed !== 'number' || !Number.isSafeInteger(seed) || seed < 0 || typeof initialDate !== 'string') return undefined
    const date = new Date(`${initialDate}T00:00:00.000Z`)
    if (date.toISOString().slice(0, 10) !== initialDate) return undefined
    return { kind, seed, initialDate }
  } catch {
    return undefined
  }
}

export function createEngineWorkerHandler(seed: number, initialDate: string): EngineWorkerHandler {
  let timeline: CanonicalTimeline = createCanonicalTimeline(seed, initialDate)
  let lastSequence = 0
  let projection: ProjectionSnapshot | undefined
  const idempotencyKeys = new Set<string>()
  const resultLedger = new Map<string, { readonly fingerprint: string; readonly response: WorkerBridgeResponse }>()
  const publish = (request: EngineCommandRequest, response: WorkerBridgeResponse): WorkerBridgeResponse => {
    const immutable = deepFreeze(response)
    resultLedger.set(request.requestId, { fingerprint: stableJson(request), response: immutable })
    while (resultLedger.size > MAX_RESULT_LEDGER) resultLedger.delete(resultLedger.keys().next().value as string)
    return immutable
  }
  return {
    handle(message) {
      const parsed = parseWorkerBridgeRequest(message)
      if (parsed.ok === false) return undefined
      const request = parsed.value
      const fingerprint = stableJson(request)
      const cached = resultLedger.get(request.requestId)
      if (cached !== undefined) {
        if (cached.fingerprint === fingerprint) return cached.response
        return deepFreeze(createErrorEnvelope({ requestId: request.requestId, sequence: request.sequence, error: { code: 'DUPLICATE_REQUEST', message: 'Request identity was reused with altered content.', details: { sequenceConsumed: false } } }))
      }
      if (request.sequence !== lastSequence + 1 || request.command.expectedSequence !== lastSequence || idempotencyKeys.has(request.command.idempotencyKey)) {
         const response = createErrorEnvelope({ requestId: request.requestId, sequence: request.sequence, error: { code: 'OUT_OF_ORDER', message: 'Request sequence or idempotency key was already consumed.', details: { sequenceConsumed: false } } })
        return publish(request, response)
      }
        const isSynthetic = request.command.type.startsWith('synthetic-')
        const syntheticCommand = isSynthetic ? toSynthetic(request.command.type, request.command.payload) : undefined
         if (isSynthetic && syntheticCommand === undefined) return deepFreeze(createErrorEnvelope({ requestId: request.requestId, sequence: request.sequence, error: { code: 'INVALID_COMMAND', message: 'Malformed or unsupported synthetic command.', details: { sequenceConsumed: false } } }))
       if (syntheticCommand !== undefined) {
          const syntheticResult = applyCanonicalSyntheticCommand(timeline, syntheticCommand, request.sequence)
          if (!syntheticResult.accepted) {
            timeline = consumeCanonicalTimelineSlot(timeline, request.sequence)
            lastSequence = request.sequence
           idempotencyKeys.add(request.command.idempotencyKey)
             const response = createErrorEnvelope({ requestId: request.requestId, sequence: request.sequence, error: { code: 'COMMAND_REJECTED', message: syntheticResult.errors.join('; ') } }); return publish(request, response)
         }
          timeline = syntheticResult.timeline
         lastSequence = request.sequence
         idempotencyKeys.add(request.command.idempotencyKey)
          const snapshot = createCanonicalTimelineSnapshot(timeline)
           const baseProjection = projectCanonicalState(timeline.legacy, request.sequence, snapshot.hash, projection, syntheticResult.events[0])
            projection = freezeProjectionSnapshot({ ...baseProjection, events: Object.freeze([syntheticResult.events[0]]), synthetic: { phase: timeline.synthetic.phase, sequence: timeline.synthetic.sequence, provenance: 'synthetic-test', negotiation: timeline.synthetic.negotiation.status, legislation: timeline.synthetic.legislation.status, implementation: timeline.synthetic.implementation, mediaCount: timeline.synthetic.media.length, pollCount: timeline.synthetic.polls.length, election: timeline.synthetic.election ?? null } } as ProjectionSnapshot)
           const response = createViewModelEnvelope({ requestId: request.requestId, sequence: request.sequence, stateHash: snapshot.hash, viewModel: Object.freeze({ ...toViewModel(timeline.legacy) }) as unknown as JsonObject, projection: projection as unknown as JsonObject }); return publish(request, response)
       }
        const result = applyCanonicalLegacyCommand(timeline, toDomain(request.command.type, request.command.payload), request.sequence)
       if (!result.accepted) {
         timeline = consumeCanonicalTimelineSlot(timeline, request.sequence)
         lastSequence = request.sequence
        idempotencyKeys.add(request.command.idempotencyKey)
         const response = createErrorEnvelope({ requestId: request.requestId, sequence: request.sequence, error: { code: 'COMMAND_REJECTED', message: result.errors.join('; ') } }); return publish(request, response)
      }
       timeline = result.timeline
      lastSequence = request.sequence
      idempotencyKeys.add(request.command.idempotencyKey)
       const snapshot = createCanonicalTimelineSnapshot(timeline)
        projection = projectCanonicalState(timeline.legacy, request.sequence, snapshot.hash, projection, result.events[0])
        const response = createViewModelEnvelope({ requestId: request.requestId, sequence: request.sequence, stateHash: snapshot.hash, viewModel: Object.freeze({ ...toViewModel(timeline.legacy) }) as unknown as JsonObject, projection: projection as unknown as JsonObject }); return publish(request, response)
    },
  }
}

export function createEngineWorkerBootstrap(seed: number, initialDate: string): EngineWorkerHandler {
  let active = createEngineWorkerHandler(seed, initialDate)
  return { handle(message) {
    const init = isEngineWorkerInit(message)
    if (init !== undefined) {
      active = createEngineWorkerHandler(init.seed, init.initialDate)
      return undefined
    }
    return active.handle(message)
  } }
}

const workerGlobal = globalThis as unknown as { onmessage?: (event: { readonly data: unknown }) => void; postMessage?: (message: unknown) => void; document?: unknown }
if (typeof workerGlobal.postMessage === 'function' && typeof workerGlobal.document === 'undefined') {
  const handler = createEngineWorkerBootstrap(260426, '2026-04-01')
  workerGlobal.onmessage = (event) => {
    const response = handler.handle(event.data)
    if (response !== undefined) workerGlobal.postMessage?.(response)
  }
}
