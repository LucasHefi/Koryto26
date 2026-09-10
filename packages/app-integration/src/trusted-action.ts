import type { AppAction, AppActionType } from './ports.ts'
import { isCampaignChoice, type CampaignIntent } from '../../engine-core/src/game-campaign.ts'

// This capability never crosses the module boundary.  In particular, action
// validation below only examines the scalar arguments supplied to the factory.
const trusted = new WeakSet<object>()

function make<T extends object>(value: T): AppAction {
  Object.freeze(value)
  trusted.add(value)
  return value as AppAction
}

export function isTrustedAction(value: unknown): value is AppAction {
  return value !== null && typeof value === 'object' && trusted.has(value)
}

export function createTrustedAction(type: 'campaign-action', intent: CampaignIntent, choice: string): AppAction
export function createTrustedAction(type: 'advance-requested', unit: 'day' | 'month', amount: number): AppAction
export function createTrustedAction(type: 'treasury-adjustment-requested', delta: number): AppAction
export function createTrustedAction(type: 'pause-requested', paused: boolean): AppAction
export function createTrustedAction(type: 'synthetic-open-agenda' | 'synthetic-open-negotiation' | 'synthetic-approve-legislation' | 'synthetic-implement' | 'synthetic-start-election'): AppAction
export function createTrustedAction(type: 'synthetic-make-offer', offerId: string, actorId: string, subject: string): AppAction
export function createTrustedAction(type: 'synthetic-respond-offer', outcome: 'accepted' | 'rejected' | 'countered' | 'deferred', reason?: string): AppAction
export function createTrustedAction(type: 'synthetic-propose-legislation', proposalId: string, title: string): AppAction
export function createTrustedAction(type: 'synthetic-advance-time', days: number): AppAction
export function createTrustedAction(type: 'synthetic-publish-media', mediaId: string, headline: string): AppAction
export function createTrustedAction(type: 'synthetic-publish-poll', pollId: string, subjectId: string, share: number, marginOfError: number): AppAction
export function createTrustedAction(type: 'synthetic-resolve-election', first: number, second: number, third: number): AppAction
export function createTrustedAction(type: AppActionType, ...values: unknown[]): AppAction {
  const expected = expectedArgumentCount(type, values)
  if (expected === undefined || values.length !== expected) throw new TypeError('Invalid trusted action arity.')

  switch (type) {
    case 'campaign-action':
      if (!isCampaignChoice(values[0], values[1])) throw new TypeError('Invalid campaign intent or choice.')
      return make({ type, intent: values[0] as CampaignIntent, choice: values[1] as string })
    case 'advance-requested':
      if ((values[0] !== 'day' && values[0] !== 'month') || !positiveSafeInteger(values[1])) throw new TypeError('Invalid trusted action fields.')
      return make({ type, unit: values[0], amount: values[1] as number })
    case 'treasury-adjustment-requested':
      if (!Number.isSafeInteger(values[0])) throw new TypeError('Invalid trusted action fields.')
      return make({ type, delta: values[0] as number })
    case 'pause-requested':
      if (typeof values[0] !== 'boolean') throw new TypeError('Invalid trusted action fields.')
      return make({ type, paused: values[0] })
    case 'synthetic-open-agenda': case 'synthetic-open-negotiation': case 'synthetic-approve-legislation': case 'synthetic-implement': case 'synthetic-start-election':
      return make({ type })
    case 'synthetic-make-offer':
      if (!nonEmptyString(values[0]) || !nonEmptyString(values[1]) || !nonEmptyString(values[2])) throw new TypeError('Invalid trusted action fields.')
      return make({ type, offerId: values[0], actorId: values[1], subject: values[2] })
    case 'synthetic-respond-offer':
      if (!['accepted', 'rejected', 'countered', 'deferred'].includes(values[0] as string)) throw new TypeError('Invalid trusted action fields.')
      if (values[0] === 'accepted') return make({ type, outcome: 'accepted' })
      if (!nonEmptyString(values[1]) || values[1].trim().length === 0) throw new TypeError('Invalid trusted action fields.')
      return make({ type, outcome: values[0] as 'rejected' | 'countered' | 'deferred', reason: values[1] })
    case 'synthetic-propose-legislation':
      if (!nonEmptyString(values[0]) || !nonEmptyString(values[1])) throw new TypeError('Invalid trusted action fields.')
      return make({ type, proposalId: values[0], title: values[1] })
    case 'synthetic-advance-time':
      if (!positiveSafeInteger(values[0])) throw new TypeError('Invalid trusted action fields.')
      return make({ type, days: values[0] })
    case 'synthetic-publish-media':
      if (!nonEmptyString(values[0]) || !nonEmptyString(values[1])) throw new TypeError('Invalid trusted action fields.')
      return make({ type, mediaId: values[0], headline: values[1] })
    case 'synthetic-publish-poll':
      if (!nonEmptyString(values[0]) || !nonEmptyString(values[1]) || !validShare(values[2]) || !validMargin(values[3])) throw new TypeError('Invalid trusted action fields.')
      return make({ type, pollId: values[0], subjectId: values[1], share: values[2], marginOfError: values[3] })
    case 'synthetic-resolve-election':
      if (!validVotes(values)) throw new TypeError('Invalid trusted action fields.')
      return make({ type, votes: Object.freeze([values[0], values[1], values[2]]) as unknown as readonly [number, number, number] })
  }
}

function expectedArgumentCount(type: AppActionType, values: readonly unknown[]): number | undefined {
  if (type === 'campaign-action') return 2
  if (type === 'synthetic-respond-offer') return values[0] === 'accepted' ? 1 : 2
  if (type === 'advance-requested' || type === 'synthetic-publish-poll' || type === 'synthetic-resolve-election') return type === 'advance-requested' ? 2 : type === 'synthetic-publish-poll' ? 4 : 3
  if (type === 'treasury-adjustment-requested' || type === 'pause-requested' || type === 'synthetic-advance-time') return 1
  if (type === 'synthetic-make-offer') return 3
  if (type === 'synthetic-propose-legislation' || type === 'synthetic-publish-media') return 2
  if (type === 'synthetic-open-agenda' || type === 'synthetic-open-negotiation' || type === 'synthetic-approve-legislation' || type === 'synthetic-implement' || type === 'synthetic-start-election') return 0
  return undefined
}

function nonEmptyString(value: unknown): value is string { return typeof value === 'string' && value.length > 0 }
function positiveSafeInteger(value: unknown): value is number { return Number.isSafeInteger(value) && (value as number) > 0 }
function validShare(value: unknown): value is number { return typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 100 }
function validMargin(value: unknown): value is number { return typeof value === 'number' && Number.isFinite(value) && value >= 0 }
function validVotes(values: readonly unknown[]): values is readonly [number, number, number] {
  return values.length === 3 && values.every((value) => Number.isSafeInteger(value) && (value as number) >= 0) && values.reduce<number>((sum, value) => sum + (value as number), 0) === 100
}

const actionKeys: Readonly<Record<AppActionType, readonly string[]>> = {
  'campaign-action': ['type', 'intent', 'choice'],
  'advance-requested': ['type', 'unit', 'amount'], 'treasury-adjustment-requested': ['type', 'delta'], 'pause-requested': ['type', 'paused'],
  'synthetic-open-agenda': ['type'], 'synthetic-open-negotiation': ['type'], 'synthetic-make-offer': ['type', 'offerId', 'actorId', 'subject'],
  'synthetic-respond-offer': ['type', 'outcome', 'reason'], 'synthetic-propose-legislation': ['type', 'proposalId', 'title'], 'synthetic-approve-legislation': ['type'],
  'synthetic-advance-time': ['type', 'days'], 'synthetic-implement': ['type'], 'synthetic-publish-media': ['type', 'mediaId', 'headline'],
  'synthetic-publish-poll': ['type', 'pollId', 'subjectId', 'share', 'marginOfError'], 'synthetic-start-election': ['type'], 'synthetic-resolve-election': ['type', 'votes'],
}

function exactKeys(value: Record<string, unknown>, keys: readonly string[]): boolean {
  const own = Object.keys(value)
  return own.length === keys.length && own.every((key) => keys.includes(key))
}

export function serializeTrustedAction(action: AppAction): string {
  if (!isTrustedAction(action)) throw new TypeError('Only trusted actions can cross the serialization boundary.')
  return JSON.stringify(action)
}

export function deserializeTrustedAction(serialized: string): AppAction {
  let value: unknown
  try { value = JSON.parse(serialized) } catch { throw new TypeError('Invalid serialized action.') }
  if (value === null || typeof value !== 'object' || Array.isArray(value)) throw new TypeError('Invalid serialized action.')
  const record = value as Record<string, unknown>
  const type = record.type
  if (typeof type !== 'string' || !Object.prototype.hasOwnProperty.call(actionKeys, type)) throw new TypeError('Invalid serialized action.')
  const keys = type === 'synthetic-respond-offer' && record.outcome === 'accepted' ? ['type', 'outcome'] : actionKeys[type as AppActionType]
  if (!exactKeys(record, keys)) throw new TypeError('Invalid serialized action.')
  const actionType = type as AppActionType
  switch (actionType) {
    case 'campaign-action': return createTrustedAction(actionType, record.intent as CampaignIntent, record.choice as string)
    case 'advance-requested': return createTrustedAction(actionType, record.unit as 'day' | 'month', record.amount as number)
    case 'treasury-adjustment-requested': return createTrustedAction(actionType, record.delta as number)
    case 'pause-requested': return createTrustedAction(actionType, record.paused as boolean)
    case 'synthetic-open-agenda': case 'synthetic-open-negotiation': case 'synthetic-approve-legislation': case 'synthetic-implement': case 'synthetic-start-election': return createTrustedAction(actionType)
    case 'synthetic-make-offer': return createTrustedAction(actionType, record.offerId as string, record.actorId as string, record.subject as string)
    case 'synthetic-respond-offer': return record.outcome === 'accepted' ? createTrustedAction(actionType, 'accepted') : createTrustedAction(actionType, record.outcome as 'rejected' | 'countered' | 'deferred', record.reason as string)
    case 'synthetic-propose-legislation': return createTrustedAction(actionType, record.proposalId as string, record.title as string)
    case 'synthetic-advance-time': return createTrustedAction(actionType, record.days as number)
    case 'synthetic-publish-media': return createTrustedAction(actionType, record.mediaId as string, record.headline as string)
    case 'synthetic-publish-poll': return createTrustedAction(actionType, record.pollId as string, record.subjectId as string, record.share as number, record.marginOfError as number)
    case 'synthetic-resolve-election': {
      const votes = record.votes
      if (!Array.isArray(votes) || Object.keys(votes).length !== 3 || votes.length !== 3 || !Object.keys(votes).every((key, index) => key === String(index))) throw new TypeError('Invalid serialized action.')
      return createTrustedAction(actionType, votes[0] as number, votes[1] as number, votes[2] as number)
    }
  }
}
