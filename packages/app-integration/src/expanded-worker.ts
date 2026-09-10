import {
  applyCanonicalExpandedCommand,
  consumeCanonicalTimelineSlot,
  createCanonicalTimelineSnapshot,
  toViewModel,
  type CanonicalTimeline,
} from '../../engine-core/src/index.ts'
import { normalizeExpandedAction, toExpandedProjection } from '../../engine-core/src/expanded/index.ts'
import {
  createErrorEnvelope,
  createViewModelEnvelope,
  type EngineCommandRequest,
  type JsonObject,
  type WorkerBridgeResponse,
} from '../../worker-bridge/src/protocol.ts'
import { freezeProjectionSnapshot, projectCanonicalState, type ProjectionSnapshot } from './projection.ts'

/** The shared Worker boundary applies expanded commands to its one canonical timeline. */
export function evaluateExpandedRequest(timeline: CanonicalTimeline, request: EngineCommandRequest, previous?: ProjectionSnapshot): {
  readonly timeline: CanonicalTimeline
  readonly consumed: boolean
  readonly response: WorkerBridgeResponse
  readonly projection?: ProjectionSnapshot
} | undefined {
  if (request.command.type !== 'expanded-action') return undefined
  const payload = request.command.payload
  const command = Reflect.ownKeys(payload).length === 3 && ['schemaVersion', 'rulesId', 'action'].every((key) => Object.hasOwn(payload, key))
    ? normalizeExpandedAction({ type: request.command.type, schemaVersion: payload.schemaVersion, rulesId: payload.rulesId, action: payload.action })
    : undefined
  if (command === undefined) return {
    timeline, consumed: false,
    response: createErrorEnvelope({ requestId: request.requestId, sequence: request.sequence, error: { code: 'INVALID_COMMAND', message: 'Invalid expanded command or profile.', details: { sequenceConsumed: false } } }),
  }
  const result = applyCanonicalExpandedCommand(timeline, command, request.sequence)
  if (!result.accepted) return {
    timeline: consumeCanonicalTimelineSlot(timeline, request.sequence), consumed: true,
    response: createErrorEnvelope({ requestId: request.requestId, sequence: request.sequence, error: { code: 'COMMAND_REJECTED', message: result.errors.join('; ') } }),
  }
  if (result.timeline.expanded === undefined || result.events.length !== 1) throw new Error('Accepted expanded command has no state or exact command event.')
  const snapshot = createCanonicalTimelineSnapshot(result.timeline)
  const base = projectCanonicalState(result.timeline.legacy, request.sequence, snapshot.hash, previous)
  const { synthetic: _synthetic, campaign: _campaign, ...metadata } = base
  const projection = freezeProjectionSnapshot({
    ...metadata,
    changedDomains: ['expanded', 'finance', 'economy', 'politics', 'public'],
    events: [result.events[0]!],
    expanded: toExpandedProjection(result.timeline.expanded),
  })
  return {
    timeline: result.timeline, consumed: true, projection,
    response: createViewModelEnvelope({
      requestId: request.requestId, sequence: request.sequence, stateHash: snapshot.hash,
      viewModel: { ...toViewModel(result.timeline.legacy) } as unknown as JsonObject,
      projection: projection as unknown as JsonObject,
    }),
  }
}
