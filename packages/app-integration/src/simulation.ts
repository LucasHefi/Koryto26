import { isCampaignChoice, type CampaignIntent, type CampaignProjection } from '../../engine-core/src/game-campaign.ts'
import { createEngineWorkerTransport } from './engine-worker.ts'
import { createApplicationIntegration } from './integration.ts'
import type { ApplicationIntegration } from './ports.ts'
import { createTrustedAction } from './trusted-action.ts'

/** Bounds both untrusted plan inspection and the number of engine dispatches. */
export const MAX_SIMULATION_ACTIONS = 2048

export interface SimulationAction {
  readonly intent: CampaignIntent
  readonly choice: string
}

export interface SimulationPlan {
  readonly schemaVersion: 1
  readonly seed: number
  readonly initialDate: string
  readonly actions: readonly SimulationAction[]
}

export interface SimulationTraceEntry extends SimulationAction {
  /** Zero-based index in the supplied plan, present only for accepted commands. */
  readonly index: number
  readonly stateHash: string
  readonly date: string
}

export interface SimulationReport {
  readonly schemaVersion: 1
  readonly provenance: 'simulated'
  readonly plan: SimulationPlan
  readonly status: 'completed' | 'paused' | 'rejected'
  readonly trace: readonly SimulationTraceEntry[]
  readonly projection: CampaignProjection | undefined
  readonly failure?: { readonly index: number; readonly code: string; readonly message: string }
}

function invalid(message: string): never {
  throw new TypeError(`Invalid simulation plan: ${message}`)
}

function exactRecord(value: unknown, expectedKeys: readonly string[]): Record<string, unknown> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) invalid('expected a plain object.')
  const prototype = Object.getPrototypeOf(value)
  if (prototype !== Object.prototype && prototype !== null) invalid('expected a plain object.')
  const keys = Reflect.ownKeys(value)
  if (keys.length !== expectedKeys.length || keys.some((key) => typeof key !== 'string' || !expectedKeys.includes(key))) invalid('unexpected or missing fields.')
  const copy: Record<string, unknown> = {}
  for (const key of expectedKeys) {
    const field = Object.getOwnPropertyDescriptor(value, key)
    if (field === undefined || !('value' in field) || !field.enumerable) invalid('fields must be enumerable own data properties.')
    copy[key] = field.value
  }
  return copy
}

function parseActions(value: unknown): readonly SimulationAction[] {
  if (!Array.isArray(value) || Object.getPrototypeOf(value) !== Array.prototype) invalid('actions must be a plain array.')
  const length = Object.getOwnPropertyDescriptor(value, 'length')
  if (length === undefined || !('value' in length) || !Number.isSafeInteger(length.value) || length.value < 1 || length.value > MAX_SIMULATION_ACTIONS) invalid(`actions must contain 1 to ${MAX_SIMULATION_ACTIONS} entries.`)
  const count = length.value as number
  if (Reflect.ownKeys(value).length !== count + 1) invalid('actions must be a dense array without extra fields.')
  const actions: SimulationAction[] = []
  for (let index = 0; index < count; index += 1) {
    const entry = Object.getOwnPropertyDescriptor(value, String(index))
    if (entry === undefined || !('value' in entry) || !entry.enumerable) invalid('actions must contain only own data entries.')
    const action = exactRecord(entry.value, ['intent', 'choice'])
    if (typeof action.intent !== 'string' || action.intent.length > 64 || typeof action.choice !== 'string' || action.choice.length > 64 || !isCampaignChoice(action.intent, action.choice)) invalid('unsupported intent or choice.')
    actions.push(Object.freeze({ intent: action.intent as CampaignIntent, choice: action.choice }))
  }
  if (actions[0].intent !== 'start') invalid('the first action must start a supported game mode.')
  return Object.freeze(actions)
}

/** Validate the entire data-only plan before constructing a simulation runtime. */
export function parseSimulationPlan(input: unknown): SimulationPlan {
  try {
    const record = exactRecord(input, ['schemaVersion', 'seed', 'initialDate', 'actions'])
    if (record.schemaVersion !== 1) invalid('unsupported schema version.')
    if (typeof record.seed !== 'number' || !Number.isSafeInteger(record.seed) || record.seed < 0) invalid('seed must be a non-negative safe integer.')
    if (typeof record.initialDate !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(record.initialDate) || record.initialDate < '0001-01-01') invalid('initialDate must be a supported YYYY-MM-DD calendar date.')
    const date = new Date(`${record.initialDate}T00:00:00.000Z`)
    if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== record.initialDate) invalid('initialDate is not a calendar date.')
    const actions = parseActions(record.actions)
    const maximumDate = actions[0].choice === 'standard' ? '9998-01-01' : '9994-10-01'
    if (record.initialDate > maximumDate) invalid('initialDate exceeds the supported origin for this game mode.')
    // Accessors have already been excluded. Native structured cloning rejects
    // Proxy objects, which could otherwise impersonate plain data descriptors.
    const clone = (globalThis as unknown as { structuredClone(value: unknown): unknown }).structuredClone
    clone(input)
    return Object.freeze({ schemaVersion: 1, seed: record.seed, initialDate: record.initialDate, actions })
  } catch (error) {
    if (error instanceof TypeError && error.message.startsWith('Invalid simulation plan:')) throw error
    return invalid('input could not be inspected as safe data.')
  }
}

/** Replay explicit choices through the same trusted application/Worker boundary as the game. */
export async function runSimulation(input: unknown): Promise<SimulationReport> {
  const plan = parseSimulationPlan(input)
  const transport = createEngineWorkerTransport({ seed: plan.seed, initialDate: plan.initialDate })
  let integration: ApplicationIntegration | undefined
  let projection: CampaignProjection | undefined
  const trace: SimulationTraceEntry[] = []
  try {
    integration = createApplicationIntegration({ transport })
    for (let index = 0; index < plan.actions.length; index += 1) {
      const action = plan.actions[index]
      const result = await integration.dispatchAction(createTrustedAction('campaign-action', action.intent, action.choice))
      if (!result.ok) return Object.freeze({
        schemaVersion: 1, provenance: 'simulated', plan, status: 'rejected', trace: Object.freeze(trace), projection,
        failure: Object.freeze({ index, code: result.error.code, message: result.error.message }),
      })
      const campaign = result.value.projection.campaign
      if (campaign === undefined) throw new Error('Simulation received an accepted response without a campaign projection.')
      projection = campaign
      trace.push(Object.freeze({ index, intent: action.intent, choice: action.choice, stateHash: result.value.stateHash, date: campaign.date }))
    }
    return Object.freeze({ schemaVersion: 1, provenance: 'simulated', plan, status: projection?.phase === 'complete' ? 'completed' : 'paused', trace: Object.freeze(trace), projection })
  } finally {
    if (integration === undefined) transport.close?.()
    else integration.close()
  }
}
