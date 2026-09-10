import { applyCanonicalCampaignCommand, consumeCanonicalTimelineSlot, createCanonicalTimelineSnapshot, toViewModel, type CanonicalTimeline } from '../../engine-core/src/index.ts'
import { isCampaignChoice, toCampaignProjection, type CampaignIntent } from '../../engine-core/src/game-campaign.ts'
import { createErrorEnvelope, createViewModelEnvelope, type EngineCommandRequest, type JsonObject, type WorkerBridgeResponse } from '../../worker-bridge/src/protocol.ts'
import { freezeProjectionSnapshot, projectCanonicalState, type ProjectionSnapshot } from './projection.ts'

/** Shared by the browser Worker and the headless transport; never owns a second state. */
export function evaluateCampaignRequest(timeline: CanonicalTimeline, request: EngineCommandRequest, previous?: ProjectionSnapshot): {
  readonly timeline: CanonicalTimeline
  readonly consumed: boolean
  readonly response: WorkerBridgeResponse
  readonly projection?: ProjectionSnapshot
} | undefined {
  if (request.command.type !== 'campaign-action') return undefined
  const payload = request.command.payload
  if (Object.keys(payload).length !== 2 || !Object.hasOwn(payload, 'intent') || !Object.hasOwn(payload, 'choice') || !isCampaignChoice(payload.intent, payload.choice)) {
    return { timeline, consumed: false, response: createErrorEnvelope({ requestId: request.requestId, sequence: request.sequence, error: { code: 'INVALID_COMMAND', message: 'Invalid campaign intent or choice.', details: { sequenceConsumed: false } } }) }
  }
  const result = applyCanonicalCampaignCommand(timeline, { type: 'campaign-action', intent: payload.intent as CampaignIntent, choice: payload.choice as string }, request.sequence)
  if (!result.accepted) return {
    timeline: consumeCanonicalTimelineSlot(timeline, request.sequence), consumed: true,
    response: createErrorEnvelope({ requestId: request.requestId, sequence: request.sequence, error: { code: 'COMMAND_REJECTED', message: result.errors.join('; ') } }),
  }
  if (result.timeline.campaign === undefined) throw new Error('Accepted campaign command has no state.')
  const snapshot = createCanonicalTimelineSnapshot(result.timeline)
  const base = projectCanonicalState(result.timeline.legacy, request.sequence, snapshot.hash, previous, result.events[0])
  const { synthetic: _legacy, ...metadata } = base
  const projection = freezeProjectionSnapshot({ ...metadata, changedDomains: ['campaign', 'finance', 'economy', 'politics', 'public'], campaign: toCampaignProjection(result.timeline.campaign) })
  return {
    timeline: result.timeline, consumed: true, projection,
    response: createViewModelEnvelope({ requestId: request.requestId, sequence: request.sequence, stateHash: snapshot.hash, viewModel: { ...toViewModel(result.timeline.legacy) } as unknown as JsonObject, projection: projection as unknown as JsonObject }),
  }
}
