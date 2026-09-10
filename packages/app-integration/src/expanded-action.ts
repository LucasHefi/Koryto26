import {
  boundedUtf8Length,
  EXPANDED_COMMAND_LIMITS,
  normalizeExpandedAction,
  type ExpandedActionDTO,
} from '../../engine-core/src/expanded/command.ts'
import type { ExpandedProjection } from '../../engine-core/src/expanded/public.ts'

type ExpandedActionBrand = { readonly __trustedExpandedAction: unique symbol }
export type TrustedExpandedAction = ExpandedActionDTO & ExpandedActionBrand

// Expanded dispatch uses this separate capability; the original AppAction
// factory and serialization remain responsible only for their existing kinds.
const trustedExpanded = new WeakSet<object>()

export function isTrustedExpandedAction(input: unknown): input is TrustedExpandedAction {
  return input !== null && typeof input === 'object' && trustedExpanded.has(input)
}

export function createTrustedExpandedAction(input: unknown): TrustedExpandedAction {
  const normalized = normalizeExpandedAction(input)
  if (normalized === undefined) throw new TypeError('Invalid expanded action.')
  // The exact start/choose shape has one nested record and scalar fields only.
  Object.freeze(normalized.action)
  Object.freeze(normalized)
  trustedExpanded.add(normalized)
  return normalized as TrustedExpandedAction
}

export function serializeTrustedExpandedAction(input: TrustedExpandedAction): string {
  if (!isTrustedExpandedAction(input)) throw new TypeError('Only trusted expanded actions can be serialized.')
  return JSON.stringify(input)
}

export function deserializeTrustedExpandedAction(serialized: string): TrustedExpandedAction {
  // Bound both the allocation and scan before invoking JSON.parse. The raw wire
  // bytes (including whitespace and escapes) and normalized DTO each must fit.
  if (typeof serialized !== 'string' || serialized.length > EXPANDED_COMMAND_LIMITS.maxUtf8Bytes
    || boundedUtf8Length(serialized, EXPANDED_COMMAND_LIMITS.maxUtf8Bytes) === undefined) {
    throw new TypeError('Expanded serialized action exceeds its byte budget.')
  }
  let parsed: unknown
  try { parsed = JSON.parse(serialized) } catch { throw new TypeError('Invalid serialized expanded action.') }
  return createTrustedExpandedAction(parsed)
}

/** Exact normalized DTO correlation, including every profile and action field. */
export function matchesExpandedAction(input: unknown, expected: TrustedExpandedAction): boolean {
  const received = normalizeExpandedAction(input)
  const dispatched = normalizeExpandedAction(expected)
  return received !== undefined && dispatched !== undefined && JSON.stringify(received) === JSON.stringify(dispatched)
}

/** Validate the original response fields before an adapter narrows its view model. */
export function matchesExpandedViewModel(input: unknown, projection: ExpandedProjection): boolean {
  try {
    if (input === null || typeof input !== 'object' || Array.isArray(input)) return false
    const prototype = Object.getPrototypeOf(input)
    if (prototype !== Object.prototype && prototype !== null) return false
    const expected = { date: projection.date, dayIndex: projection.dayIndex, month: Number(projection.date.slice(5, 7)), year: Number(projection.date.slice(0, 4)), paused: false, treasury: projection.simulation.economy.treasury }
    const keys = Reflect.ownKeys(input)
    if (keys.length !== 6 || keys.some((key) => typeof key !== 'string' || !Object.hasOwn(expected, key))) return false
    return Object.entries(expected).every(([key, value]) => {
      const field = Object.getOwnPropertyDescriptor(input, key)
      return field !== undefined && field.enumerable === true && 'value' in field && field.value === value
    })
  } catch { return false }
}

type PublicProposal = Readonly<{ operationId: ExpandedProjection['operationId']; policyId: string }> | null
interface PublicObservation {
  readonly proposal: PublicProposal
  readonly budget: Readonly<{ operationId: ExpandedProjection['operationId']; kind: ExpandedProjection['monthlyHistory'][number]['budgetOriginKind'] }>
  readonly lawOperationId: ExpandedProjection['operationId'] | null
  readonly crisisOperationId: ExpandedProjection['operationId'] | null
}
type LifecycleCause = Pick<ExpandedProjection['causes'][number], 'kind' | 'originOperationId' | 'effectiveAt' | 'publicEntityIds' | 'metric' | 'breakdown'>
// A proposal command has no cause until enactment or failure. Keep its observed
// public origin, and the active public payment origins, beside the accepted
// value. No private engine state or extra fields enter the UI DTO.
const observedTransitions = new WeakMap<ExpandedProjection, PublicObservation>()
const PROCEDURAL_OUTCOMES: Readonly<Partial<Record<ExpandedProjection['stage'], readonly ExpandedProjection['stage'][]>>> = {
  'budget-vote': ['allocation', 'budget-return'],
  'budget-return': ['allocation'],
  chamber: ['senate', 'president', 'court', 'implementation'],
  senate: ['president', 'court', 'implementation'],
  president: ['court', 'implementation'],
  court: ['implementation'],
}
const samePublicValue = (left: unknown, right: unknown): boolean => JSON.stringify(left) === JSON.stringify(right)
const publicDaysAfter = (date: string, days: number): string => new Date(Date.parse(`${date}T00:00:00Z`) + days * 86400000).toISOString().slice(0, 10)
function publicMonthAfter(date: string): string {
  const next = new Date(`${date}T00:00:00Z`), day = next.getUTCDate()
  next.setUTCDate(1); next.setUTCMonth(next.getUTCMonth() + 1)
  const end = new Date(next); end.setUTCMonth(end.getUTCMonth() + 1); end.setUTCDate(0)
  next.setUTCDate(Math.min(day, end.getUTCDate()))
  return next.toISOString().slice(0, 10)
}
function lifecycleValue(cause: ExpandedProjection['causes'][number]): LifecycleCause {
  return { kind: cause.kind, originOperationId: cause.originOperationId, effectiveAt: cause.effectiveAt, publicEntityIds: cause.publicEntityIds, metric: cause.metric, breakdown: cause.breakdown }
}

/** Public transition checks, not a replay of fiscal, voting or private rules. */
function expectedLifecycle(previous: ExpandedProjection, current: ExpandedProjection, action: Extract<ExpandedActionDTO['action'], { kind: 'choose' }>, observed: PublicObservation): { readonly causes: readonly LifecycleCause[]; readonly observation: PublicObservation; readonly settles: boolean } | undefined {
  const before = previous.simulation, after = current.simulation
  const nextRound = after.round !== before.round
  const startsMonth = action.intent === 'form-government' || action.intent === 'next' && action.choice === 'continue' && before.round % 12 !== 0
  if (nextRound !== startsMonth || after.round !== before.round + (startsMonth ? 1 : 0)) return undefined
  const budgetFinished = ['budget-vote', 'budget-return'].includes(before.stage) && after.stage === 'allocation'
  const legislativeDecision = before.stage === 'chamber' && action.intent === 'vote'
    || ['senate', 'president', 'court'].includes(before.stage) && action.intent === 'institution'
  const compromise = action.intent === 'opposition' && action.choice === 'compromise'
  // These outcomes follow directly from the selected public action. Voting
  // results and changes of administration at other month boundaries remain
  // engine-owned; a response cannot turn an explicit withdrawal into approval.
  if ((action.intent === 'vote' || action.intent === 'institution') && !PROCEDURAL_OUTCOMES[before.stage]?.includes(after.stage)) return undefined
  if (budgetFinished && !['approved', 'provisional'].includes(after.fiscal.status)) return undefined
  if (legislativeDecision && after.stage === 'implementation' && !['passed', 'failed'].includes(after.legislation.status)) return undefined
  if (action.intent === 'institution' && action.choice === 'withdraw') {
    if (before.stage === 'budget-return') {
      if (after.stage !== 'allocation' || after.fiscal.status !== 'provisional') return undefined
    } else if (!['senate', 'president'].includes(before.stage) || after.stage !== 'implementation' || after.legislation.status !== 'failed' || after.legislation.effectiveOn !== null) return undefined
  }
  if (compromise && (after.stage !== 'implementation' || after.fiscal.status !== 'approved')) return undefined
  if (action.intent === 'form-government' && action.choice === 'opposition'
    && (after.career.role !== 'opposition' || after.stage !== 'opposition' || after.fiscal.status !== 'approved' || !['majority', 'tolerated-minority'].includes(after.institutions.administration))) return undefined
  if (!nextRound && (after.career.role !== before.career.role || after.institutions.government !== before.institutions.government)) return undefined
  if (!nextRound && !budgetFinished && !compromise && after.fiscal.status !== before.fiscal.status) return undefined
  const monthEnd = publicMonthAfter(previous.monthlyHistory.at(-1)?.date ?? publicDaysAfter(previous.date, -previous.dayIndex))
  if (action.intent === 'advance') {
    const target = action.choice === 'month' ? monthEnd : publicDaysAfter(previous.date, action.choice === 'week' ? 7 : 1)
    if (current.date !== (target > monthEnd ? monthEnd : target)) return undefined
  } else if (current.date !== previous.date) return undefined

  let proposal = nextRound ? null : observed.proposal
  let budget = observed.budget, lawOperationId = observed.lawOperationId, crisisOperationId = nextRound ? null : observed.crisisOperationId
  if (nextRound) {
    if (after.policy !== null || after.legislation.status !== 'idle') return undefined
  } else if (action.intent === 'policy') {
    if (after.policy?.id !== action.choice) return undefined
    proposal = action.choice === 'maintain' ? null : { operationId: current.operationId, policyId: action.choice }
  } else if (!samePublicValue(before.policy, after.policy)) return undefined

  const causes: LifecycleCause[] = []
  const add = (kind: LifecycleCause['kind'], originOperationId: ExpandedProjection['operationId'], effectiveAt: string | null, publicEntityIds: readonly string[], amount?: number): void => {
    causes.push({ kind, originOperationId, effectiveAt, publicEntityIds, metric: amount === undefined ? 'none' : 'spending', breakdown: amount === undefined ? [] : [{ componentId: 'commitment:requested-response', amount, labelKey: 'expanded.requestedResponse' }] })
  }
  if (nextRound && after.career.role === 'opposition') {
    if (after.fiscal.status === 'pending') return undefined
    budget = { operationId: current.operationId, kind: after.fiscal.status === 'approved' ? 'approved' : 'provisional' }
    if (after.fiscal.status === 'approved') add('budget-approved', current.operationId, monthEnd, ['policy:budget', `actor:${after.institutions.government}`])
  }
  const oppositionApproval = compromise && before.fiscal.status !== 'approved'
  if (budgetFinished || oppositionApproval) {
    if (budgetFinished && !(before.stage === 'budget-vote' ? action.intent === 'vote' : action.intent === 'institution')) return undefined
    if (oppositionApproval && (after.stage !== 'implementation' || after.fiscal.status !== 'approved')) return undefined
    if (after.fiscal.status === 'approved') {
      budget = { operationId: current.operationId, kind: 'approved' }
      add('budget-approved', current.operationId, monthEnd, ['policy:budget'])
    } else if (action.intent === 'institution' && action.choice === 'withdraw') {
      if (before.stage !== 'budget-return' || after.fiscal.status !== 'provisional') return undefined
      budget = { operationId: current.operationId, kind: 'provisional' }
      add('effect-cancelled', current.operationId, null, ['policy:budget'])
    }
  }
  if (!nextRound && before.legislation.status !== after.legislation.status) {
    if (!legislativeDecision || proposal === null || proposal.policyId !== after.policy?.id || after.stage !== 'implementation') return undefined
    if (after.legislation.status === 'passed') {
      if (after.legislation.effectiveOn !== publicDaysAfter(current.date, 7)) return undefined
      lawOperationId = current.operationId
      add('law-enacted', current.operationId, after.legislation.effectiveOn, [`policy:${proposal.policyId}`])
    } else if (after.legislation.status === 'failed') {
      add('effect-cancelled', proposal.operationId, null, [`policy:${proposal.policyId}`, proposal.operationId])
      proposal = null
    } else return undefined
  } else if (!nextRound && before.legislation.effectiveOn !== after.legislation.effectiveOn) return undefined

  const newResponse = after.event !== null && after.event.resolved && (before.event?.id !== after.event.id || !before.event.resolved)
  if (newResponse) {
    let choice: string
    if (action.intent === 'respond-event') {
      if (before.event === null || before.event.resolved || after.stage !== 'implementation'
        || !samePublicValue({ ...before.event, resolved: true, response: after.event!.response }, after.event)) return undefined
      choice = action.choice
    } else {
      if (action.intent !== 'opposition' || before.stage !== 'opposition' || after.stage !== 'implementation' || after.career.role !== 'opposition' || before.event !== null) return undefined
      choice = after.fiscal.status === 'provisional' || after.economy.balance < -100 ? 'targeted' : 'transparent'
    }
    const label = choice === 'transparent' ? 'Otevřená náprava' : choice === 'targeted' ? 'Cílené řešení' : 'Utajeno a odloženo'
    if (after.event!.response !== label) return undefined
    crisisOperationId = current.operationId
    add('crisis-response', current.operationId, monthEnd, ['chain:crisis', `actor:${after.institutions.government}`], choice === 'transparent' ? after.event!.cost : choice === 'targeted' ? Math.ceil(after.event!.cost / 2) : 0)
  } else if (action.intent === 'respond-event') return undefined

  const pendingLaw = previous.pendingEffects.find((cause) => cause.kind === 'law-enacted')
  const becomesEffective = pendingLaw !== undefined && pendingLaw.effectiveAt !== null && pendingLaw.effectiveAt <= current.date
  if (becomesEffective) {
    const policyId = before.policy?.id
    if (action.intent !== 'advance' || before.legislation.status !== 'passed' || after.legislation.status !== 'passed'
      || policyId === undefined || !Object.hasOwn(before.levels, policyId) || previous.date >= pendingLaw.effectiveAt!
      || before.legislation.effectiveOn !== pendingLaw.effectiveAt || after.legislation.effectiveOn !== pendingLaw.effectiveAt
      || !samePublicValue(pendingLaw.publicEntityIds, [`policy:${policyId}`])
      || !samePublicValue(after.levels, { ...before.levels, [policyId]: Math.min(3, before.levels[policyId as keyof typeof before.levels] + 1) })) return undefined
    add('law-effective', pendingLaw.originOperationId, pendingLaw.effectiveAt, [`policy:${policyId}`, pendingLaw.originOperationId])
  } else if (!nextRound && !samePublicValue(before.levels, after.levels)) return undefined
  return { causes, observation: { proposal, budget, lawOperationId, crisisOperationId }, settles: action.intent === 'advance' && current.date === monthEnd }
}

/**
 * Compare successive already-validated public values, not raw response objects.
 * The private adapter baseline records what this client actually accepted.
 * This preserves observed history; it is not proof of an arbitrary replay.
 */
export function matchesExpandedContinuity(previous: ExpandedProjection | undefined, current: ExpandedProjection, action: TrustedExpandedAction): boolean {
  try {
    if (!isTrustedExpandedAction(action) || action.rulesId !== current.identity.rulePackVersion) return false
    const same = samePublicValue
    const ordinal = (id: string): number => Number(id.slice(id.indexOf(':') + 1))
    if (previous === undefined) {
      const valid = action.action.kind === 'start' && action.action.mode === current.simulation.mode && action.action.scenarioId === current.identity.scenarioPackId
        && current.operationId === 'op:0001' && current.dayIndex === 0 && current.simulation.round === 1
        && current.phase === 'agenda' && current.stage === 'budget'
        && current.causeCount === 0 && current.causes.length === 0 && current.pendingEffects.length === 0 && current.monthlyHistory.length === 0
      if (valid) observedTransitions.set(current, { proposal: null, budget: { operationId: current.operationId, kind: 'scenario' }, lawOperationId: null, crisisOperationId: null })
      return valid
    }
    const observed = observedTransitions.get(previous)
    if (action.action.kind !== 'choose') return false
    const chosen = action.action
    if (!same(previous.identity, current.identity)
      || observed === undefined || !previous.simulation.actions.some((candidate) => candidate.intent === chosen.intent && candidate.choice === chosen.choice)
      || ordinal(current.operationId) !== ordinal(previous.operationId) + 1
      || current.date < previous.date || current.dayIndex < previous.dayIndex) return false
    const elapsedDays = (Date.parse(`${current.date}T00:00:00Z`) - Date.parse(`${previous.date}T00:00:00Z`)) / 86400000
    if (current.dayIndex - previous.dayIndex !== elapsedDays) return false

    const addedCount = current.causeCount - previous.causeCount
    if (!Number.isSafeInteger(addedCount) || addedCount < 0 || addedCount > 8) return false
    const newCauses = current.causes.filter((cause) => ordinal(cause.causeId) > previous.causeCount)
    if (newCauses.length !== addedCount || newCauses.some((cause) => cause.triggerOperationId !== current.operationId || cause.observedAt !== current.date)) return false
    const retained = previous.causes.filter((cause) => ordinal(cause.causeId) > current.causeCount - current.causes.length)
    if (!same(retained, current.causes.slice(0, current.causes.length - addedCount))) return false

    const addedPeriods = current.monthlyHistory.length - previous.monthlyHistory.length
    if (addedPeriods < 0 || addedPeriods > 1 || !same(previous.monthlyHistory, current.monthlyHistory.slice(0, previous.monthlyHistory.length))) return false
    const ledgerViews = [['payment', 'revenue'], ['payment', 'spending'], ['payment', 'balance'], ['metric-change', 'public-debt'], ['metric-change', 'treasury']] as const
    if (addedPeriods === 1) {
      const period = current.monthlyHistory.at(-1)!
      if (period.operationId !== current.operationId || period.date !== current.date
        || period.treasuryOpening !== previous.simulation.economy.treasury || period.publicDebtOpening !== previous.simulation.economy.publicDebt) return false
      if (ledgerViews.some(([kind, metric]) => newCauses.filter((cause) => cause.kind === kind && cause.metric === metric).length !== 1)) return false
    } else if (ledgerViews.some(([kind, metric]) => newCauses.some((cause) => cause.kind === kind && cause.metric === metric))) return false
    for (const metric of ['services', 'approval'] as const) {
      const delta = (current.simulation.society[metric] - previous.simulation.society[metric]) * 100
      const changes = newCauses.filter((cause) => cause.kind === 'metric-change' && cause.metric === metric)
      if (changes.length !== (addedPeriods === 1 || delta !== 0 ? 1 : 0)
        || changes.some((cause) => cause.originOperationId !== current.operationId || cause.effectiveAt !== current.date || cause.publicEntityIds.length !== 0 || cause.breakdown[0]?.amount !== delta)) return false
    }

    const lifecycle = expectedLifecycle(previous, current, action.action, observed)
    const receivedLifecycle = newCauses.filter((cause) => cause.kind !== 'payment' && cause.kind !== 'metric-change').map(lifecycleValue)
    if (lifecycle === undefined || addedPeriods !== Number(lifecycle.settles) || !same(lifecycle.causes, receivedLifecycle)) return false
    const expectedOrder = [
      ...lifecycle.causes.map((cause) => [cause.kind, cause.metric]),
      ...(lifecycle.settles ? ledgerViews : []),
      ...(['services', 'approval'] as const).filter((metric) => lifecycle.settles || current.simulation.society[metric] !== previous.simulation.society[metric]).map((metric) => ['metric-change', metric]),
    ]
    if (!same(newCauses.map((cause) => [cause.kind, cause.metric]), expectedOrder)) return false
    if (addedPeriods === 1) {
      const { budget, lawOperationId, crisisOperationId } = lifecycle.observation
      const refs = [...new Set([budget.operationId, ...(lawOperationId === null ? [] : [lawOperationId]), ...(crisisOperationId === null ? [] : [crisisOperationId])])]
      const period = current.monthlyHistory.at(-1)!
      if (period.originalBudgetOperationId !== budget.operationId || period.budgetOriginKind !== budget.kind || !same(period.relatedOperationIds, refs)
        || newCauses.filter((cause) => ledgerViews.some(([kind, metric]) => cause.kind === kind && cause.metric === metric))
          .some((cause) => cause.originOperationId !== budget.operationId || !same(cause.publicEntityIds, refs))) return false
    }

    const closed = (pending: ExpandedProjection['pendingEffects'][number]): boolean => newCauses.some((cause) => {
      if (cause.kind === 'effect-cancelled' && cause.originOperationId === pending.originOperationId) return true
      if (pending.kind === 'law-enacted') return cause.kind === 'law-effective' && cause.originOperationId === pending.originOperationId && cause.effectiveAt === pending.effectiveAt
      if (cause.kind !== 'payment' || cause.metric !== 'spending' || cause.effectiveAt !== pending.effectiveAt) return false
      return pending.kind === 'budget-approved' ? cause.originOperationId === pending.originOperationId
        : pending.kind === 'crisis-response' && cause.publicEntityIds.includes(pending.originOperationId)
    })
    for (const pending of previous.pendingEffects) {
      const retainedPending = current.pendingEffects.find((cause) => cause.causeId === pending.causeId)
      if (retainedPending === undefined ? !closed(pending) : !same(retainedPending, pending)) return false
    }
    for (const pending of current.pendingEffects) {
      if (!previous.pendingEffects.some((cause) => cause.causeId === pending.causeId)
        && !newCauses.some((cause) => same(cause, pending))) return false
    }
    // A newly observed promise is either still pending or explicitly closed.
    // This includes an autonomous crisis response accompanying opposition work.
    for (const cause of newCauses) {
      if (cause.status === 'planned' && !current.pendingEffects.some((pending) => same(pending, cause)) && !closed(cause)) return false
    }
    observedTransitions.set(current, lifecycle.observation)
    return true
  } catch { return false }
}
