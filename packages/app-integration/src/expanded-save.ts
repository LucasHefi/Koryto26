import {
  CURRENT_SAVE_VERSION,
  decodeSave,
  encodeSave,
  SAVE_RESOURCE_LIMITS,
  type JsonObject,
} from '../../save-io/src/index.ts'
import {
  createSaveEnvelope,
  parseSaveEnvelope,
  type JsonValue,
  type SaveCommit,
  type SaveEnvelope,
  type SaveRepository,
  type SaveSnapshot,
} from '../../persistence/src/index.ts'
import {
  EXPANDED_ENGINE_VERSION,
  EXPANDED_RULES_ID,
  expandedPublicCheckpoint,
  resolveExpandedProfile,
  type ExpandedIdentity,
  type ExpandedProjection,
} from '../../engine-core/src/expanded/index.ts'
import {
  MAX_EXPANDED_SIMULATION_ACTIONS,
  parseSimulationPlan2,
  runSimulation2,
  type ExpandedSimulationOrigin,
  type SimulationPlan2,
  type SimulationReport2,
} from './expanded-simulation.ts'

export const EXPANDED_SAVE_PAYLOAD_SCHEMA_VERSION = 3 as const
export const EXPANDED_SAVE_KIND = 'ExpandedGameState' as const

/** Save DTOs intentionally contain only the origin, identity, action log and public checkpoint. */
export interface ExpandedSavePayload {
  readonly kind: typeof EXPANDED_SAVE_KIND
  readonly schemaVersion: typeof EXPANDED_SAVE_PAYLOAD_SCHEMA_VERSION
  readonly engineVersion: typeof EXPANDED_ENGINE_VERSION
  readonly scenarioPackId: ExpandedIdentity['scenarioPackId']
  readonly scenarioPackHash: ExpandedIdentity['scenarioPackHash']
  readonly rulePackVersion: typeof EXPANDED_RULES_ID
  readonly rulePackHash: ExpandedIdentity['rulePackHash']
  readonly gameDate: string
  readonly rootSeed: string
  readonly origin: ExpandedSimulationOrigin
  readonly identity: ExpandedIdentity
  readonly actions: SimulationPlan2['actions']
  readonly checkpoint: string
  readonly phase: ExpandedProjection['phase']
  readonly operationId: string
}

export interface ExpandedSaveLoad {
  readonly payload: ExpandedSavePayload
  readonly plan: SimulationPlan2
  readonly report: SimulationReport2
  readonly envelope?: SaveEnvelope<JsonValue, JsonValue>
}

export interface ExpandedSaveSize {
  readonly actionCount: number
  readonly encodedBytes: number
  readonly maxActions: number
  readonly withinEncodedLimit: boolean
}

export interface ExpandedSaveCursor {
  readonly revision: number
  readonly checksum: string | null
}

export interface ExpandedSaveCommit extends SaveCommit<JsonValue, JsonValue> {
  readonly payload: ExpandedSavePayload
  readonly report: SimulationReport2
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

function exactPayload(value: unknown): ExpandedSavePayload {
  const record = exactRecord(value, [
    'kind', 'schemaVersion', 'engineVersion', 'scenarioPackId', 'scenarioPackHash',
    'rulePackVersion', 'rulePackHash', 'gameDate', 'rootSeed', 'origin', 'identity',
    'actions', 'checkpoint', 'phase', 'operationId',
  ])
  if (record === undefined || record.kind !== EXPANDED_SAVE_KIND || record.schemaVersion !== EXPANDED_SAVE_PAYLOAD_SCHEMA_VERSION
    || record.engineVersion !== EXPANDED_ENGINE_VERSION || record.rulePackVersion !== EXPANDED_RULES_ID
    || typeof record.scenarioPackId !== 'string' || typeof record.scenarioPackHash !== 'string'
    || typeof record.rulePackHash !== 'string' || typeof record.gameDate !== 'string'
    || typeof record.rootSeed !== 'string' || typeof record.checkpoint !== 'string'
    || typeof record.phase !== 'string' || typeof record.operationId !== 'string') {
    throw new TypeError('Invalid expanded save payload schema.')
  }

  const identity = resolveExpandedProfile(record.identity)?.identity
  if (identity === undefined || identity.engineVersion !== record.engineVersion
    || identity.scenarioPackId !== record.scenarioPackId || identity.scenarioPackHash !== record.scenarioPackHash
    || identity.rulePackVersion !== record.rulePackVersion || identity.rulePackHash !== record.rulePackHash) {
    throw new TypeError('Expanded save identity does not match a supported profile.')
  }
  const plan = parseSimulationPlan2({
    schemaVersion: 2,
    provenance: 'simulated',
    origin: record.origin,
    identity,
    actions: record.actions,
  })
  if (record.rootSeed !== String(plan.origin.seed)) throw new TypeError('Expanded save root seed does not match its origin.')

  const report = runSimulation2(plan)
  if (report.status === 'rejected' || report.projection === undefined || report.trace.length === 0) {
    throw new TypeError('Expanded save replay was rejected.')
  }
  const projection = report.projection
  const checkpoint = report.trace.at(-1)?.checkpoint
  if (checkpoint === undefined || record.checkpoint !== checkpoint || record.gameDate !== projection.date
    || record.phase !== projection.phase || record.operationId !== projection.operationId) {
    throw new TypeError('Expanded save public checkpoint does not match replay.')
  }
  if (expandedPublicCheckpoint(plan.origin.seed, projection) !== record.checkpoint) {
    throw new TypeError('Expanded save checkpoint could not be verified.')
  }
  const payload: ExpandedSavePayload = {
    kind: EXPANDED_SAVE_KIND,
    schemaVersion: EXPANDED_SAVE_PAYLOAD_SCHEMA_VERSION,
    engineVersion: identity.engineVersion,
    scenarioPackId: identity.scenarioPackId,
    scenarioPackHash: identity.scenarioPackHash,
    rulePackVersion: identity.rulePackVersion,
    rulePackHash: identity.rulePackHash,
    gameDate: projection.date,
    rootSeed: String(plan.origin.seed),
    origin: plan.origin,
    identity,
    actions: plan.actions,
    checkpoint: checkpoint,
    phase: projection.phase,
    operationId: projection.operationId,
  }
  return Object.freeze(payload)
}

function reportPayload(report: SimulationReport2): ExpandedSavePayload {
  if (report.status === 'rejected' || report.projection === undefined || report.trace.length === 0) {
    throw new TypeError('Only an accepted expanded simulation can be saved.')
  }
  return exactPayload({
    kind: EXPANDED_SAVE_KIND,
    schemaVersion: EXPANDED_SAVE_PAYLOAD_SCHEMA_VERSION,
    engineVersion: report.identity.engineVersion,
    scenarioPackId: report.identity.scenarioPackId,
    scenarioPackHash: report.identity.scenarioPackHash,
    rulePackVersion: report.identity.rulePackVersion,
    rulePackHash: report.identity.rulePackHash,
    gameDate: report.projection.date,
    rootSeed: String(report.origin.seed),
    origin: report.origin,
    identity: report.identity,
    actions: report.plan.actions,
    checkpoint: report.trace.at(-1)!.checkpoint,
    phase: report.projection.phase,
    operationId: report.projection.operationId,
  })
}

export function createExpandedSavePayload(report: SimulationReport2): ExpandedSavePayload {
  return reportPayload(report)
}

export function encodeExpandedSave(report: SimulationReport2): Uint8Array {
  const payload = reportPayload(report)
  return encodeSave({
    format: 'koryto-save',
    formatVersion: CURRENT_SAVE_VERSION,
    payload: payload as unknown as JsonObject,
  })
}

/** Decode, validate identity/schema, then replay from the actual origin before returning anything usable. */
export function decodeExpandedSave(bytes: Uint8Array): ExpandedSaveLoad {
  const document = decodeSave(bytes, { currentVersion: CURRENT_SAVE_VERSION })
  const payload = exactPayload(document.payload)
  const plan = parseSimulationPlan2({
    schemaVersion: 2,
    provenance: 'simulated',
    origin: payload.origin,
    identity: payload.identity,
    actions: payload.actions,
  })
  const report = runSimulation2(plan)
  if (report.status === 'rejected' || report.projection === undefined) throw new TypeError('Expanded save replay was rejected.')
  return Object.freeze({ payload, plan, report, envelope: document as unknown as SaveEnvelope<JsonValue, JsonValue> })
}

export function measureExpandedSave(report: SimulationReport2): ExpandedSaveSize {
  const bytes = encodeExpandedSave(report)
  return Object.freeze({
    actionCount: report.plan.actions.length,
    encodedBytes: bytes.byteLength,
    maxActions: MAX_EXPANDED_SIMULATION_ACTIONS,
    withinEncodedLimit: bytes.byteLength <= SAVE_RESOURCE_LIMITS.encodedBytes,
  })
}

function persistenceEnvelope(payload: ExpandedSavePayload): SaveEnvelope<JsonValue, JsonValue> {
  return createSaveEnvelope({
    engineVersion: payload.engineVersion,
    scenarioPackHash: payload.scenarioPackHash,
    rulePackVersion: payload.rulePackVersion,
    gameDate: payload.gameDate,
    rootSeed: payload.rootSeed,
    snapshot: payload as unknown as JsonValue,
    commands: payload.actions as unknown as readonly JsonValue[],
  })
}

function requireCasRepository(repository: SaveRepository<JsonValue, JsonValue>): asserts repository is SaveRepository<JsonValue, JsonValue> & {
  readonly readSnapshot: () => Promise<SaveSnapshot<JsonValue, JsonValue>>
  readonly commit: (envelope: SaveEnvelope<JsonValue, JsonValue>, expectedRevision: number, expectedChecksum: string | null) => Promise<SaveCommit<JsonValue, JsonValue>>
} {
  if (repository.readSnapshot === undefined || repository.commit === undefined) throw new Error('Expanded save repository does not support conditional commits.')
}

/** Persist only after the report was replay-verified; every write is a single conditional CAS. */
export async function saveExpandedReport(
  repository: SaveRepository<JsonValue, JsonValue>,
  report: SimulationReport2,
  cursor?: ExpandedSaveCursor,
): Promise<ExpandedSaveCommit> {
  requireCasRepository(repository)
  const payload = reportPayload(report)
  const envelope = persistenceEnvelope(payload)
  const snapshot = cursor === undefined ? await repository.readSnapshot() : { ...cursor, envelope: null } as SaveSnapshot<JsonValue, JsonValue>
  const committed = await repository.commit(envelope, snapshot.revision, snapshot.checksum)
  return Object.freeze({ ...committed, payload, report })
}

async function parseRepositoryRecord(record: unknown): Promise<ExpandedSaveLoad | undefined> {
  const parsed = parseSaveEnvelope<JsonValue, JsonValue>(record)
  if (parsed.ok === false) return undefined
  try {
    const payload = exactPayload(parsed.value.snapshot)
    const plan = parseSimulationPlan2({ schemaVersion: 2, provenance: 'simulated', origin: payload.origin, identity: payload.identity, actions: payload.actions })
    const report = runSimulation2(plan)
    if (report.status === 'rejected' || report.projection === undefined) return undefined
    return Object.freeze({ payload, plan, report, envelope: parsed.value })
  } catch {
    return undefined
  }
}

/** Read only checksum-valid, replay-valid expanded records; malformed records are ignored. */
export async function loadLatestExpandedSave(repository: SaveRepository<JsonValue, JsonValue>): Promise<ExpandedSaveLoad | null> {
  const records = await repository.readAll()
  let latest: { readonly loaded: ExpandedSaveLoad; readonly index: number } | undefined
  for (let index = 0; index < records.length; index += 1) {
    const loaded = await parseRepositoryRecord(records[index])
    if (loaded === undefined || loaded.envelope === undefined) continue
    if (latest === undefined || loaded.envelope.gameDate > latest.loaded.envelope!.gameDate
      || loaded.envelope.gameDate === latest.loaded.envelope!.gameDate && index > latest.index) {
      latest = { loaded, index }
    }
  }
  return latest?.loaded ?? null
}

/** Invalid or tampered input fails before repository access; a stale writer fails without replacing the old save. */
export async function importExpandedSave(
  repository: SaveRepository<JsonValue, JsonValue>,
  bytes: Uint8Array,
  cursor?: ExpandedSaveCursor,
): Promise<ExpandedSaveCommit> {
  requireCasRepository(repository)
  const loaded = decodeExpandedSave(bytes)
  const envelope = persistenceEnvelope(loaded.payload)
  const snapshot = cursor === undefined ? await repository.readSnapshot() : { ...cursor, envelope: null } as SaveSnapshot<JsonValue, JsonValue>
  const committed = await repository.commit(envelope, snapshot.revision, snapshot.checksum)
  return Object.freeze({ ...committed, payload: loaded.payload, report: loaded.report })
}
