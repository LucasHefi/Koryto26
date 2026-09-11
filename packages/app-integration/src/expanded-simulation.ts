import {
  EXPANDED_RULES_ID,
  expandedPublicCheckpoint,
  normalizeExpandedAction,
  resolveExpandedProfile,
  type ExpandedActionDTO,
  type ExpandedIdentity,
  type ExpandedMode,
  type ExpandedProjection,
  type ExpandedScenarioId,
} from '../../engine-core/src/expanded/index.ts'
import { createCommandEnvelope, createInitialWorkerRequest } from './engine-worker.ts'
import { createEngineWorkerHandler } from './engine-worker-handler.ts'
import { parseProjectionSnapshot } from './projection.ts'

/** Keep the v3 plan bounded independently from the legacy v1 simulation API. */
export const MAX_EXPANDED_SIMULATION_ACTIONS = 2048 as const

export interface ExpandedSimulationOrigin {
  readonly seed: number
  readonly initialDate: string
  readonly mode: ExpandedMode
}

/** Public, replayable v3 input. It is not a save format. */
export interface SimulationPlan2 {
  readonly schemaVersion: 2
  readonly provenance: 'simulated'
  readonly origin: ExpandedSimulationOrigin
  readonly identity: ExpandedIdentity
  readonly actions: readonly ExpandedActionDTO[]
}

export interface SimulationTraceEntry2 {
  readonly index: number
  readonly action: ExpandedActionDTO
  readonly operationId: string
  readonly date: string
  readonly stateHash: string
  readonly checkpoint: string
}

export interface SimulationReport2 {
  readonly schemaVersion: 2
  readonly provenance: 'simulated'
  readonly source: 'unavailable'
  readonly origin: ExpandedSimulationOrigin
  readonly identity: ExpandedIdentity
  readonly plan: SimulationPlan2
  readonly status: 'completed' | 'paused' | 'rejected'
  readonly trace: readonly SimulationTraceEntry2[]
  readonly projection?: ExpandedProjection
  readonly failure?: { readonly index: number; readonly code: string; readonly message: string }
}

function invalid(message: string): never {
  throw new TypeError(`Invalid expanded simulation plan: ${message}`)
}

function exactRecord(value: unknown, expectedKeys: readonly string[]): Record<string, unknown> | undefined {
  try {
    if (value === null || typeof value !== 'object' || Array.isArray(value)) return undefined
    const prototype = Object.getPrototypeOf(value)
    if (prototype !== Object.prototype && prototype !== null) return undefined
    const keys = Reflect.ownKeys(value)
    if (keys.length !== expectedKeys.length || keys.some((key) => typeof key !== 'string' || !expectedKeys.includes(key))) return undefined
    const result: Record<string, unknown> = {}
    for (const key of expectedKeys) {
      const descriptor = Object.getOwnPropertyDescriptor(value, key)
      if (descriptor === undefined || !descriptor.enumerable || !('value' in descriptor)) return undefined
      result[key] = descriptor.value
    }
    return result
  } catch {
    return undefined
  }
}

function calendarDate(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  const parsed = new Date(`${value}T00:00:00.000Z`)
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value
}

function exactActions(value: unknown): readonly ExpandedActionDTO[] {
  if (!Array.isArray(value) || Object.getPrototypeOf(value) !== Array.prototype) invalid('actions must be a dense array.')
  const length = Object.getOwnPropertyDescriptor(value, 'length')
  if (length === undefined || !('value' in length) || !Number.isSafeInteger(length.value)
    || length.value < 1 || length.value > MAX_EXPANDED_SIMULATION_ACTIONS) {
    invalid(`actions must contain 1 to ${MAX_EXPANDED_SIMULATION_ACTIONS} entries.`)
  }
  const count = length.value as number
  const keys = Reflect.ownKeys(value)
  if (keys.length !== count + 1 || keys.some((key) => key !== 'length' && (typeof key !== 'string' || !/^(0|[1-9]\d*)$/.test(key) || Number(key) >= count))) invalid('actions must contain only dense indexed entries.')
  const actions: ExpandedActionDTO[] = []
  for (let index = 0; index < count; index += 1) {
    const descriptor = Object.getOwnPropertyDescriptor(value, String(index))
    if (descriptor === undefined || !descriptor.enumerable || !('value' in descriptor)) invalid('actions must contain own data entries.')
    const action = normalizeExpandedAction(descriptor.value)
    if (action === undefined) invalid(`action ${index} is not a supported expanded action.`)
    actions.push(action)
  }
  if (actions[0]?.action.kind !== 'start') invalid('the first action must start an expanded profile.')
  if (actions.slice(1).some((action) => action.action.kind !== 'choose')) invalid('only choose actions may follow start.')
  return Object.freeze(actions)
}

function normalizeOrigin(value: unknown, identity: ExpandedIdentity): ExpandedSimulationOrigin {
  const origin = exactRecord(value, ['seed', 'initialDate', 'mode'])
  if (origin === undefined || typeof origin.seed !== 'number' || !Number.isSafeInteger(origin.seed) || origin.seed < 0
    || !calendarDate(origin.initialDate) || origin.mode !== identity.scenarioPackId.slice('fictional-expanded-3.0.0-'.length)) {
    invalid('origin is not a valid identity-bound seed, date and mode.')
  }
  const profile = resolveExpandedProfile(identity)
  if (profile === undefined || origin.initialDate < profile.rulePack.content.origin.minimumDate || origin.initialDate > profile.rulePack.content.origin.maximumDate) invalid('origin is outside the supported profile range.')
  const normalized = { seed: origin.seed, initialDate: origin.initialDate, mode: origin.mode as ExpandedMode }
  const clone = (globalThis as typeof globalThis & { structuredClone?: (input: unknown) => unknown }).structuredClone
  if (typeof clone !== 'function') invalid('structured clone validation is unavailable.')
  try { clone(normalized) } catch { invalid('origin is not structured-cloneable.') }
  return Object.freeze(normalized)
}

/** Validate the complete v3 plan before creating a Worker runtime. */
export function parseSimulationPlan2(input: unknown): SimulationPlan2 {
  const record = exactRecord(input, ['schemaVersion', 'provenance', 'origin', 'identity', 'actions'])
  if (record === undefined || record.schemaVersion !== 2 || record.provenance !== 'simulated') invalid('schemaVersion, provenance or fields are invalid.')
  const profile = resolveExpandedProfile(record.identity)
  if (profile === undefined) invalid('identity is not a complete known expanded profile.')
  const identity = profile.identity
  const origin = normalizeOrigin(record.origin, identity)
  const actions = exactActions(record.actions)
  const first = actions[0]!
  if (first.rulesId !== EXPANDED_RULES_ID || first.action.kind !== 'start' || first.action.mode !== origin.mode
    || first.action.scenarioId !== identity.scenarioPackId) invalid('start action does not match the origin and identity.')
  if (actions.some((action) => action.rulesId !== identity.rulePackVersion)) invalid('an action uses a different rule pack.')
  return Object.freeze({ schemaVersion: 2, provenance: 'simulated', origin, identity, actions })
}

function rejectedReport(plan: SimulationPlan2, index: number, code: string, message: string, trace: readonly SimulationTraceEntry2[], projection?: ExpandedProjection): SimulationReport2 {
  return Object.freeze({ schemaVersion: 2, provenance: 'simulated', source: 'unavailable', origin: plan.origin, identity: plan.identity, plan, status: 'rejected', trace: Object.freeze(trace), ...(projection === undefined ? {} : { projection }), failure: Object.freeze({ index, code, message }) })
}

/** Replay a complete v3 plan through the same Worker handler used by the app. */
export function runSimulation2(input: unknown): SimulationReport2 {
  const plan = parseSimulationPlan2(input)
  const handler = createEngineWorkerHandler(plan.origin.seed, plan.origin.initialDate)
  const trace: SimulationTraceEntry2[] = []
  let projection: ExpandedProjection | undefined
  for (let index = 0; index < plan.actions.length; index += 1) {
    const action = plan.actions[index]!
    const request = createInitialWorkerRequest({
      requestId: `expanded-simulation-${index + 1}`,
      sequence: index + 1,
      command: createCommandEnvelope({
        commandId: `expanded-simulation-${index + 1}`,
        idempotencyKey: `expanded-simulation-${index + 1}`,
        issuedAt: '2026-09-11T00:00:00.000Z',
        expectedSequence: index,
        type: 'expanded-action',
        payload: { schemaVersion: action.schemaVersion, rulesId: action.rulesId, action: action.action },
      }),
    })
    const response = handler.handle(request)
    if (response === undefined) return rejectedReport(plan, index, 'INVALID_RESPONSE', 'Worker did not return a response.', trace, projection)
    if (response.kind === 'ErrorEnvelope') return rejectedReport(plan, index, response.error.code, response.error.message, trace, projection)
    const parsed = parseProjectionSnapshot(response.projection)
    if (!parsed.ok || parsed.value.expanded === undefined || response.sequence !== index + 1 || response.stateHash.length === 0) return rejectedReport(plan, index, 'INVALID_RESPONSE', 'Worker response did not contain a valid expanded public projection.', trace, projection)
    const next = parsed.value.expanded
    const expectedOperationId = `op:${String(index + 1).padStart(4, '0')}`
    if (next.identity.scenarioPackId !== plan.identity.scenarioPackId
      || next.identity.scenarioPackHash !== plan.identity.scenarioPackHash
      || next.identity.rulePackVersion !== plan.identity.rulePackVersion
      || next.identity.rulePackHash !== plan.identity.rulePackHash
      || next.operationId !== expectedOperationId) {
      return rejectedReport(plan, index, 'INVALID_RESPONSE', 'Worker response changed the declared identity or operation sequence.', trace, projection)
    }
    const checkpoint = expandedPublicCheckpoint(plan.origin.seed, next)
    if (checkpoint === undefined) return rejectedReport(plan, index, 'INVALID_RESPONSE', 'Expanded public checkpoint could not be calculated.', trace, projection)
    projection = next
    trace.push(Object.freeze({ index, action, operationId: next.operationId, date: next.date, stateHash: response.stateHash, checkpoint }))
  }
  return Object.freeze({ schemaVersion: 2, provenance: 'simulated', source: 'unavailable', origin: plan.origin, identity: plan.identity, plan, status: projection?.phase === 'complete' ? 'completed' : 'paused', trace: Object.freeze(trace), ...(projection === undefined ? {} : { projection }) })
}

export type { ExpandedScenarioId }
