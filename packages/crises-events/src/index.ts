/**
 * Pure crisis, protest, hazard, and emergent-consequence mechanics.
 *
 * The package has no clock or ambient randomness. A transition advances the
 * supplied integer tick and all stochastic choices are made through RngPort.
 */

export const CRISIS_EVENTS_SCHEMA_VERSION = 1 as const

export type EventKind = 'crisis' | 'protest' | 'hazard'
export type EventStatus = 'active' | 'mitigated'
export type EventResolution = 'resolved' | 'failed'

export interface TriggerRule {
  readonly indicator: string
  readonly atLeast: number
  readonly atMost?: number
}

export interface EventOutcomeDefinition {
  readonly low: string
  readonly high: string
}

export interface MitigationDefinition {
  readonly mitigationId: string
  readonly label: string
  readonly effort: number
  readonly severityReduction: number
}

export interface ProtestEscalationDefinition {
  readonly step: number
  readonly max: number
  /** Indicator used for subsequent escalation; any positive value escalates. */
  readonly atIndicator?: string
}

export interface ConsequenceDefinition {
  readonly consequenceId: string
  readonly targetEventId: string
  readonly chance: number
  readonly severity: number
}

export interface EventDefinition {
  readonly eventId: string
  readonly kind: EventKind
  readonly label: string
  readonly trigger: TriggerRule
  readonly severity: number
  /** Number of ticks for which the event remains active. */
  readonly duration: number
  /** Number of complete ticks blocked after resolution or expiry. */
  readonly cooldown: number
  readonly outcome: EventOutcomeDefinition
  readonly mitigations: readonly MitigationDefinition[]
  readonly consequences: readonly ConsequenceDefinition[]
  readonly escalation?: ProtestEscalationDefinition
}

export interface EventContext {
  readonly indicators: Readonly<Record<string, number>>
}

/** Port for deterministic stochastic choices. Values must be in [0, 1). */
export interface RngPort {
  readonly nextFloat: () => number
}

export interface EventInstance {
  readonly sequence: number
  readonly eventId: string
  readonly kind: EventKind
  readonly label: string
  readonly status: EventStatus
  readonly severity: number
  readonly escalation: number
  readonly outcomeId: string
  readonly startedAt: number
  /** Exclusive tick at which the event expires. */
  readonly expiresAt: number
  readonly mitigationsApplied: readonly string[]
}

export interface ConsequenceRecord {
  readonly consequenceId: string
  readonly sourceEventId: string
  readonly sourceSequence: number
  readonly targetEventId: string
  readonly severity: number
  readonly emittedAt: number
}

export interface EventState {
  readonly schemaVersion?: typeof CRISIS_EVENTS_SCHEMA_VERSION
  readonly tick: number
  readonly nextSequence: number
  readonly definitions: readonly EventDefinition[]
  readonly active: readonly EventInstance[]
  readonly cooldowns: Readonly<Record<string, number>>
  readonly consequences: readonly ConsequenceRecord[]
}

export type EventEffect =
  | {
      readonly type: 'event-triggered'
      readonly sequence: number
      readonly eventId: string
      readonly tick: number
      readonly outcomeId: string
    }
  | {
      readonly type: 'event-expired'
      readonly sequence: number
      readonly eventId: string
      readonly tick: number
    }
  | {
      readonly type: 'protest-escalated'
      readonly sequence: number
      readonly eventId: string
      readonly from: number
      readonly to: number
      readonly tick: number
    }
  | {
      readonly type: 'mitigation-applied'
      readonly eventSequence: number
      readonly mitigationId: string
      readonly from: EventStatus
      readonly to: 'mitigated'
    }
  | {
      readonly type: 'event-resolved'
      readonly sequence: number
      readonly eventId: string
      readonly resolution: EventResolution
      readonly tick: number
    }
  | {
      readonly type: 'consequence-emitted'
      readonly consequenceId: string
      readonly sourceSequence: number
      readonly targetEventId: string
      readonly tick: number
    }

export interface EventTransition {
  readonly state: EventState
  readonly effects: readonly EventEffect[]
}

export interface MitigationProposal {
  readonly eventSequence: number
  readonly eventId: string
  readonly mitigationId: string
  readonly label: string
  readonly effort: number
  readonly severityBefore: number
  readonly severityAfter: number
}

export interface MitigationInput {
  readonly eventSequence: number
  readonly mitigationId: string
}

export type CrisisEventsErrorCode =
  | 'INVALID_INPUT'
  | 'INVALID_DEFINITION'
  | 'INVALID_STATE'
  | 'INVALID_RNG'
  | 'EVENT_NOT_FOUND'
  | 'MITIGATION_UNAVAILABLE'
  | 'INVALID_TRANSITION'

export class CrisisEventsError extends Error {
  readonly code: CrisisEventsErrorCode

  constructor(code: CrisisEventsErrorCode, message: string) {
    super(message)
    this.name = 'CrisisEventsError'
    this.code = code
  }
}

const UINT32_RANGE = 0x1_0000_0000
const FNV_OFFSET_BASIS = 0x811c9dc5
const FNV_PRIME = 0x01000193
const NON_ZERO_STATE = 0x6d2b79f5

/** A small deterministic RNG useful for replay tests and callers without another RNG package. */
export class SeededRng implements RngPort {
  private state: number

  constructor(seed: number | string | bigint) {
    this.state = seedState(seed)
  }

  nextFloat(): number {
    this.state = xorshift32(this.state)
    return this.state / UINT32_RANGE
  }
}

export function createSeededRng(seed: number | string | bigint): RngPort {
  return new SeededRng(seed)
}

export function createEventState(
  definitions: readonly EventDefinition[],
  options: { readonly tick?: number } = {},
): EventState {
  const copiedDefinitions = definitions.map((definition) => validateAndCopyDefinition(definition))
  const definitionIds = new Set<string>()
  for (const definition of copiedDefinitions) {
    if (definitionIds.has(definition.eventId)) {
      throw new CrisisEventsError('INVALID_DEFINITION', `Duplicate event id ${definition.eventId}.`)
    }
    definitionIds.add(definition.eventId)
  }
  const tick = options.tick ?? 0
  if (!Number.isSafeInteger(tick) || tick < 0) {
    throw new CrisisEventsError('INVALID_INPUT', 'Initial tick must be a non-negative safe integer.')
  }
  return freezeEventState({
    schemaVersion: CRISIS_EVENTS_SCHEMA_VERSION,
    tick,
    nextSequence: 1,
    definitions: copiedDefinitions,
    active: [],
    cooldowns: {},
    consequences: [],
  })
}

function freezeEventState(state: EventState): EventState {
  return Object.freeze({
    ...state,
    definitions: Object.freeze(state.definitions.map((definition) => Object.freeze({
      ...definition,
      trigger: Object.freeze({ ...definition.trigger }),
      outcome: Object.freeze({ ...definition.outcome }),
      mitigations: Object.freeze(definition.mitigations.map((item) => Object.freeze({ ...item }))),
      consequences: Object.freeze(definition.consequences.map((item) => Object.freeze({ ...item }))),
      ...(definition.escalation === undefined ? {} : { escalation: Object.freeze({ ...definition.escalation }) }),
    }))),
    active: Object.freeze(state.active.map((event) => Object.freeze({ ...event, mitigationsApplied: Object.freeze([...event.mitigationsApplied]) }))),
    cooldowns: Object.freeze({ ...state.cooldowns }),
    consequences: Object.freeze(state.consequences.map((item) => Object.freeze({ ...item }))),
  })
}

/** Evaluate a trigger against a snapshot of indicators without consuming RNG. */
export function evaluateTrigger(rule: TriggerRule, context: EventContext): boolean {
  validateTrigger(rule)
  validateContext(context)
  const value = context.indicators[rule.indicator]
  if (value === undefined) return false
  if (rule.atMost === undefined) return value >= rule.atLeast
  return value >= rule.atLeast && value <= rule.atMost
}

/** Return currently applicable mitigation options in definition order. */
export function proposeMitigations(
  state: EventState,
  eventSequence: number,
): readonly MitigationProposal[] {
  validateState(state)
  const event = findEvent(state, eventSequence)
  if (event.status !== 'active') return []
  const definition = definitionFor(state, event.eventId)
  return definition.mitigations
    .filter((mitigation) => !event.mitigationsApplied.includes(mitigation.mitigationId))
    .map((mitigation) => ({
      eventSequence: event.sequence,
      eventId: event.eventId,
      mitigationId: mitigation.mitigationId,
      label: mitigation.label,
      effort: mitigation.effort,
      severityBefore: event.severity,
      severityAfter: Math.max(0, event.severity - mitigation.severityReduction),
    }))
}

/**
 * Advance exactly one simulation tick. Existing events expire first, then
 * active protests may escalate, and finally definitions are triggered in their
 * declaration order. This ordering is part of the replay contract.
 */
export function advanceEventState(
  state: EventState,
  context: EventContext,
  rng: RngPort,
): EventTransition {
  validateState(state)
  validateContext(context)
  validateRng(rng)

  const nextTick = state.tick + 1
  const effects: EventEffect[] = []
  const expiredEventIds = new Set<string>()
  const active: EventInstance[] = []

  for (const event of state.active) {
    const definition = definitionFor(state, event.eventId)
    if (nextTick >= event.expiresAt) {
      expiredEventIds.add(event.eventId)
      effects.push({
        type: 'event-expired',
        sequence: event.sequence,
        eventId: event.eventId,
        tick: nextTick,
      })
      continue
    }

    let updated = event
    if (definition.kind === 'protest' && definition.escalation !== undefined) {
      const escalationIndicator = definition.escalation.atIndicator ?? definition.trigger.indicator
      const indicatorValue = context.indicators[escalationIndicator] ?? 0
      if (!Number.isFinite(indicatorValue)) {
        throw new CrisisEventsError('INVALID_INPUT', `Indicator ${escalationIndicator} must be finite.`)
      }
      if (indicatorValue > 0 && event.escalation < definition.escalation.max) {
        const nextEscalation = Math.min(
          definition.escalation.max,
          event.escalation + definition.escalation.step,
        )
        if (nextEscalation !== event.escalation) {
          updated = { ...updated, escalation: nextEscalation }
          effects.push({
            type: 'protest-escalated',
            sequence: event.sequence,
            eventId: event.eventId,
            from: event.escalation,
            to: nextEscalation,
            tick: nextTick,
          })
        }
      }
    }
    active.push(updated)
  }

  const cooldowns: Record<string, number> = {}
  for (const [eventId, remaining] of Object.entries(state.cooldowns)) {
    if (!Number.isSafeInteger(remaining) || remaining < 0) {
      throw new CrisisEventsError('INVALID_STATE', `Cooldown for ${eventId} is invalid.`)
    }
    if (remaining > 0) cooldowns[eventId] = remaining - 1
  }
  for (const eventId of expiredEventIds) {
    const definition = definitionFor(state, eventId)
    if (definition.cooldown > 0) cooldowns[eventId] = definition.cooldown
  }

  let nextSequence = state.nextSequence
  for (const definition of state.definitions) {
    const wasCoolingDown = (state.cooldowns[definition.eventId] ?? 0) > 0
    const alreadyActive = active.some((event) => event.eventId === definition.eventId)
    if (wasCoolingDown || alreadyActive || expiredEventIds.has(definition.eventId)) continue
    if (!evaluateTrigger(definition.trigger, context)) continue

    const outcomeId = chooseOutcome(definition.outcome, rng)
    const escalation = definition.kind === 'protest' && definition.escalation !== undefined
      ? Math.min(definition.escalation.max, definition.escalation.step)
      : 0
    const event: EventInstance = {
      sequence: nextSequence,
      eventId: definition.eventId,
      kind: definition.kind,
      label: definition.label,
      status: 'active',
      severity: definition.severity,
      escalation,
      outcomeId,
      startedAt: nextTick,
      expiresAt: nextTick + definition.duration,
      mitigationsApplied: [],
    }
    nextSequence += 1
    active.push(event)
    effects.push({
      type: 'event-triggered',
      sequence: event.sequence,
      eventId: event.eventId,
      tick: nextTick,
      outcomeId,
    })
  }

  return {
    state: freezeEventState({
      ...state,
      tick: nextTick,
      nextSequence,
      active,
      cooldowns,
    }),
    effects,
  }
}

export function applyMitigation(state: EventState, input: MitigationInput): EventTransition {
  validateState(state)
  if (!Number.isSafeInteger(input.eventSequence) || input.eventSequence < 1) {
    throw new CrisisEventsError('INVALID_INPUT', 'Mitigation eventSequence must be a positive safe integer.')
  }
  if (typeof input.mitigationId !== 'string' || input.mitigationId.trim().length === 0) {
    throw new CrisisEventsError('INVALID_INPUT', 'Mitigation mitigationId must be non-empty.')
  }

  const eventIndex = state.active.findIndex((event) => event.sequence === input.eventSequence)
  if (eventIndex < 0) throw new CrisisEventsError('EVENT_NOT_FOUND', `Event sequence ${input.eventSequence} was not found.`)
  const event = state.active[eventIndex] as EventInstance
  if (event.status !== 'active') {
    throw new CrisisEventsError('MITIGATION_UNAVAILABLE', 'Only active events can be mitigated.')
  }
  const definition = definitionFor(state, event.eventId)
  const mitigation = definition.mitigations.find((candidate) => candidate.mitigationId === input.mitigationId)
  if (mitigation === undefined || event.mitigationsApplied.includes(input.mitigationId)) {
    throw new CrisisEventsError('MITIGATION_UNAVAILABLE', `Mitigation ${input.mitigationId} is unavailable.`)
  }

  const mitigatedEvent: EventInstance = {
    ...event,
    status: 'mitigated',
    severity: Math.max(0, event.severity - mitigation.severityReduction),
    mitigationsApplied: [...event.mitigationsApplied, mitigation.mitigationId],
  }
  const active = [...state.active]
  active[eventIndex] = mitigatedEvent
  return {
    state: freezeEventState({ ...state, active }),
    effects: [{
      type: 'mitigation-applied',
      eventSequence: event.sequence,
      mitigationId: mitigation.mitigationId,
      from: event.status,
      to: 'mitigated',
    }],
  }
}

/** Resolve one event and emit its consequence edges in declaration order. */
export function resolveEvent(
  state: EventState,
  eventSequence: number,
  resolution: EventResolution,
  rng: RngPort,
): EventTransition {
  validateState(state)
  validateRng(rng)
  if (resolution !== 'resolved' && resolution !== 'failed') {
    throw new CrisisEventsError('INVALID_INPUT', `Unknown event resolution ${String(resolution)}.`)
  }
  const eventIndex = state.active.findIndex((event) => event.sequence === eventSequence)
  if (eventIndex < 0) throw new CrisisEventsError('EVENT_NOT_FOUND', `Event sequence ${eventSequence} was not found.`)
  const event = state.active[eventIndex] as EventInstance
  const definition = definitionFor(state, event.eventId)
  const active = state.active.filter((candidate) => candidate.sequence !== eventSequence)
  const cooldowns: Record<string, number> = { ...state.cooldowns }
  if (definition.cooldown > 0) cooldowns[event.eventId] = definition.cooldown

  const effects: EventEffect[] = [{
    type: 'event-resolved',
    sequence: event.sequence,
    eventId: event.eventId,
    resolution,
    tick: state.tick,
  }]
  const consequences = [...state.consequences]
  if (resolution === 'resolved') {
    for (const edge of definition.consequences) {
      if (!edgeChancePasses(edge.chance, rng)) continue
      const consequence: ConsequenceRecord = {
        consequenceId: edge.consequenceId,
        sourceEventId: event.eventId,
        sourceSequence: event.sequence,
        targetEventId: edge.targetEventId,
        severity: edge.severity,
        emittedAt: state.tick,
      }
      consequences.push(consequence)
      effects.push({
        type: 'consequence-emitted',
        consequenceId: consequence.consequenceId,
        sourceSequence: consequence.sourceSequence,
        targetEventId: consequence.targetEventId,
        tick: state.tick,
      })
    }
  }

  return {
    state: freezeEventState({ ...state, active, cooldowns, consequences }),
    effects,
  }
}

/** Alias for callers that use command-style naming. */
export const advanceEvents = advanceEventState
export const createCrisisEventState = createEventState
export const applyEventMitigation = applyMitigation
export const resolveEventOutcome = resolveEvent

function chooseOutcome(outcome: EventOutcomeDefinition, rng: RngPort): string {
  return nextRandom(rng) < 0.5 ? outcome.low : outcome.high
}

function edgeChancePasses(chance: number, rng: RngPort): boolean {
  if (chance <= 0) return false
  if (chance >= 1) return true
  return nextRandom(rng) < chance
}

function nextRandom(rng: RngPort): number {
  let value: number
  try {
    value = rng.nextFloat()
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : 'RNG port threw an unknown error.'
    throw new CrisisEventsError('INVALID_RNG', message)
  }
  if (!Number.isFinite(value) || value < 0 || value >= 1) {
    throw new CrisisEventsError('INVALID_RNG', 'RNG nextFloat() must return a finite number in [0, 1).')
  }
  return value
}

function validateRng(rng: RngPort): void {
  if (typeof rng !== 'object' || rng === null || typeof rng.nextFloat !== 'function') {
    throw new CrisisEventsError('INVALID_RNG', 'An RNG port with nextFloat() is required.')
  }
}

function validateContext(context: EventContext): void {
  if (typeof context !== 'object' || context === null || typeof context.indicators !== 'object' || context.indicators === null) {
    throw new CrisisEventsError('INVALID_INPUT', 'Event context must contain an indicators object.')
  }
  for (const [indicator, value] of Object.entries(context.indicators)) {
    if (indicator.trim().length === 0 || !Number.isFinite(value)) {
      throw new CrisisEventsError('INVALID_INPUT', `Indicator ${indicator} must have a finite value.`)
    }
  }
}

function validateState(state: EventState): void {
  if (typeof state !== 'object' || state === null) {
    throw new CrisisEventsError('INVALID_STATE', 'Event state must be an object.')
  }
  if (state.schemaVersion !== undefined && state.schemaVersion !== CRISIS_EVENTS_SCHEMA_VERSION) {
    throw new CrisisEventsError('INVALID_STATE', 'Unsupported event state schema version.')
  }
  if (!Number.isSafeInteger(state.tick) || state.tick < 0 || !Number.isSafeInteger(state.nextSequence) || state.nextSequence < 1) {
    throw new CrisisEventsError('INVALID_STATE', 'Event tick and nextSequence must be positive safe integers.')
  }
  if (
    !Array.isArray(state.definitions)
    || !Array.isArray(state.active)
    || !Array.isArray(state.consequences)
    || typeof state.cooldowns !== 'object'
    || state.cooldowns === null
  ) {
    throw new CrisisEventsError('INVALID_STATE', 'Event state collections must be arrays.')
  }
  const ids = new Set<string>()
  for (const definition of state.definitions) {
    if (ids.has(definition.eventId)) throw new CrisisEventsError('INVALID_STATE', `Duplicate event id ${definition.eventId}.`)
    ids.add(definition.eventId)
    validateAndCopyDefinition(definition)
  }
  const sequences = new Set<number>()
  for (const event of state.active) {
    if (
      typeof event !== 'object'
      || event === null
      || typeof event.eventId !== 'string'
      || (event.kind !== 'crisis' && event.kind !== 'protest' && event.kind !== 'hazard')
      || (event.status !== 'active' && event.status !== 'mitigated')
      || !Number.isSafeInteger(event.severity)
      || event.severity < 0
      || !Number.isSafeInteger(event.escalation)
      || event.escalation < 0
      || !Array.isArray(event.mitigationsApplied)
    ) {
      throw new CrisisEventsError('INVALID_STATE', 'Active event records are invalid.')
    }
    if (sequences.has(event.sequence) || !Number.isSafeInteger(event.sequence) || event.sequence < 1) {
      throw new CrisisEventsError('INVALID_STATE', 'Active event sequences must be unique positive integers.')
    }
    sequences.add(event.sequence)
    if (!ids.has(event.eventId)) throw new CrisisEventsError('INVALID_STATE', `Unknown active event ${event.eventId}.`)
    if (!Number.isSafeInteger(event.startedAt) || !Number.isSafeInteger(event.expiresAt) || event.expiresAt <= event.startedAt) {
      throw new CrisisEventsError('INVALID_STATE', `Invalid lifetime for event sequence ${event.sequence}.`)
    }
  }
}

function findEvent(state: EventState, eventSequence: number): EventInstance {
  if (!Number.isSafeInteger(eventSequence) || eventSequence < 1) {
    throw new CrisisEventsError('INVALID_INPUT', 'Event sequence must be a positive safe integer.')
  }
  const event = state.active.find((candidate) => candidate.sequence === eventSequence)
  if (event === undefined) throw new CrisisEventsError('EVENT_NOT_FOUND', `Event sequence ${eventSequence} was not found.`)
  return event
}

function definitionFor(state: EventState, eventId: string): EventDefinition {
  const definition = state.definitions.find((candidate) => candidate.eventId === eventId)
  if (definition === undefined) throw new CrisisEventsError('INVALID_STATE', `Definition ${eventId} was not found.`)
  return definition
}

function validateAndCopyDefinition(input: EventDefinition): EventDefinition {
  if (typeof input !== 'object' || input === null) {
    throw new CrisisEventsError('INVALID_DEFINITION', 'Event definition must be an object.')
  }
  if (Object.keys(input).some((key) => !['eventId', 'kind', 'label', 'trigger', 'severity', 'duration', 'cooldown', 'outcome', 'mitigations', 'consequences', 'escalation'].includes(key))) {
    throw new CrisisEventsError('INVALID_DEFINITION', `Event ${String(input.eventId)} contains an unsupported field.`)
  }
  if (typeof input.eventId !== 'string' || input.eventId.trim().length === 0) {
    throw new CrisisEventsError('INVALID_DEFINITION', 'Event definition eventId must be non-empty.')
  }
  if (input.kind !== 'crisis' && input.kind !== 'protest' && input.kind !== 'hazard') {
    throw new CrisisEventsError('INVALID_DEFINITION', `Unknown event kind ${String(input.kind)}.`)
  }
  if (typeof input.label !== 'string' || input.label.trim().length === 0) {
    throw new CrisisEventsError('INVALID_DEFINITION', 'Event definition label must be non-empty.')
  }
  validateTrigger(input.trigger, 'INVALID_DEFINITION')
  assertPositiveInteger(input.severity, 'severity', 'INVALID_DEFINITION')
  assertPositiveInteger(input.duration, 'duration', 'INVALID_DEFINITION')
  assertNonNegativeInteger(input.cooldown, 'cooldown', 'INVALID_DEFINITION')
  if (typeof input.outcome !== 'object' || input.outcome === null || !nonEmpty(input.outcome.low) || !nonEmpty(input.outcome.high)) {
    throw new CrisisEventsError('INVALID_DEFINITION', `Event ${input.eventId} must define low and high outcomes.`)
  }
  if (!Array.isArray(input.mitigations) || !Array.isArray(input.consequences)) {
    throw new CrisisEventsError('INVALID_DEFINITION', `Event ${input.eventId} mitigations and consequences must be arrays.`)
  }
  const mitigationIds = new Set<string>()
  for (const mitigation of input.mitigations) {
    if (typeof mitigation !== 'object' || mitigation === null || !nonEmpty(mitigation.mitigationId) || !nonEmpty(mitigation.label)) {
      throw new CrisisEventsError('INVALID_DEFINITION', `Event ${input.eventId} has an invalid mitigation.`)
    }
    if (mitigationIds.has(mitigation.mitigationId)) {
      throw new CrisisEventsError('INVALID_DEFINITION', `Event ${input.eventId} repeats mitigation ${mitigation.mitigationId}.`)
    }
    mitigationIds.add(mitigation.mitigationId)
    assertPositiveInteger(mitigation.effort, 'mitigation effort', 'INVALID_DEFINITION')
    assertNonNegativeInteger(mitigation.severityReduction, 'mitigation severityReduction', 'INVALID_DEFINITION')
  }
  const consequenceIds = new Set<string>()
  for (const consequence of input.consequences) {
    if (typeof consequence !== 'object' || consequence === null || !nonEmpty(consequence.consequenceId) || !nonEmpty(consequence.targetEventId)) {
      throw new CrisisEventsError('INVALID_DEFINITION', `Event ${input.eventId} has an invalid consequence.`)
    }
    if (consequenceIds.has(consequence.consequenceId)) {
      throw new CrisisEventsError('INVALID_DEFINITION', `Event ${input.eventId} repeats consequence ${consequence.consequenceId}.`)
    }
    consequenceIds.add(consequence.consequenceId)
    if (!Number.isFinite(consequence.chance) || consequence.chance < 0 || consequence.chance > 1) {
      throw new CrisisEventsError('INVALID_DEFINITION', `Consequence ${consequence.consequenceId} chance must be in [0, 1].`)
    }
    assertPositiveInteger(consequence.severity, 'consequence severity', 'INVALID_DEFINITION')
  }
  if (input.escalation !== undefined) {
    if (input.kind !== 'protest') throw new CrisisEventsError('INVALID_DEFINITION', 'Only protests may define escalation.')
    assertPositiveInteger(input.escalation.step, 'escalation step', 'INVALID_DEFINITION')
    assertPositiveInteger(input.escalation.max, 'escalation max', 'INVALID_DEFINITION')
    if (input.escalation.step > input.escalation.max || (input.escalation.atIndicator !== undefined && !nonEmpty(input.escalation.atIndicator))) {
      throw new CrisisEventsError('INVALID_DEFINITION', `Event ${input.eventId} has invalid escalation bounds.`)
    }
  }
  if (input.kind === 'protest' && input.escalation === undefined) {
    throw new CrisisEventsError('INVALID_DEFINITION', `Protest ${input.eventId} must define escalation.`)
  }
  return {
    ...input,
    mitigations: input.mitigations.map((mitigation) => ({ ...mitigation })),
    consequences: input.consequences.map((consequence) => ({ ...consequence })),
    ...(input.escalation === undefined ? {} : { escalation: { ...input.escalation } }),
  }
}

function validateTrigger(rule: TriggerRule, code: CrisisEventsErrorCode = 'INVALID_INPUT'): void {
  if (typeof rule !== 'object' || rule === null || !nonEmpty(rule.indicator)) {
    throw new CrisisEventsError(code, 'Trigger indicator must be non-empty.')
  }
  if (!Number.isFinite(rule.atLeast)) throw new CrisisEventsError(code, 'Trigger atLeast must be finite.')
  if (rule.atMost !== undefined && (!Number.isFinite(rule.atMost) || rule.atMost < rule.atLeast)) {
    throw new CrisisEventsError(code, 'Trigger atMost must be finite and no lower than atLeast.')
  }
}

function nonEmpty(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0
}

function assertPositiveInteger(value: number, field: string, code: CrisisEventsErrorCode): void {
  if (!Number.isSafeInteger(value) || value <= 0) {
    throw new CrisisEventsError(code, `${field} must be a positive safe integer.`)
  }
}

function assertNonNegativeInteger(value: number, field: string, code: CrisisEventsErrorCode): void {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new CrisisEventsError(code, `${field} must be a non-negative safe integer.`)
  }
}

function seedState(seed: number | string | bigint): number {
  const text = typeof seed === 'string' ? seed : seed.toString(10)
  if (typeof seed === 'number' && !Number.isSafeInteger(seed)) {
    throw new CrisisEventsError('INVALID_INPUT', 'Numeric seeds must be safe integers.')
  }
  let hash = FNV_OFFSET_BASIS
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index)
    hash = Math.imul(hash, FNV_PRIME) >>> 0
  }
  return hash === 0 ? NON_ZERO_STATE : hash
}

function xorshift32(state: number): number {
  let next = state >>> 0
  next ^= next << 13
  next >>>= 0
  next ^= next >>> 17
  next >>>= 0
  next ^= next << 5
  return next >>> 0
}
