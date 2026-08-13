/** Pure information-domain contracts and deterministic briefing projections. */

export type TruthLabel =
  | 'historical_fact'
  | 'derived'
  | 'estimated'
  | 'simulated'
  | 'unknown'

export type UncertaintyLabel = 'low' | 'medium' | 'high' | 'unknown'

export type Provenance =
  | {
      readonly kind: 'source'
      readonly sourceId: string
      readonly label: string
      readonly locator: string
    }
  | {
      readonly kind: 'unknown'
      readonly reason: 'not-provided' | 'source-unavailable' | 'not-applicable'
    }

export interface EvidenceLabel {
  readonly truth: TruthLabel
  readonly uncertainty: UncertaintyLabel
  readonly provenance: Provenance
}

export interface EvidenceLabelInput {
  readonly truth: TruthLabel
  readonly uncertainty: UncertaintyLabel
  readonly provenance: Provenance
}

export function createEvidenceLabel(input: EvidenceLabelInput): EvidenceLabel {
  return Object.freeze({
    truth: input.truth,
    uncertainty: input.uncertainty,
    provenance: Object.freeze({ ...input.provenance }),
  })
}

export function createUnknownEvidence(
  reason: Extract<Provenance, { readonly kind: 'unknown' }>['reason'] = 'not-provided',
  uncertainty: UncertaintyLabel = 'high',
): EvidenceLabel {
  return createEvidenceLabel({
    truth: 'unknown',
    uncertainty,
    provenance: { kind: 'unknown', reason },
  })
}

export interface InformationItem {
  readonly kind: 'information'
  readonly itemId: string
  /** ISO-8601 instant. The value is compared lexically and must be normalized by callers. */
  readonly occurredAt: string
  readonly title: string
  readonly summary: string
  readonly evidence: EvidenceLabel
}

export interface AgendaItem {
  readonly kind: 'agenda'
  readonly itemId: string
  /** ISO-8601 instant at which action is due. */
  readonly deadlineAt: string
  readonly priority: 'high' | 'medium' | 'low'
  readonly title: string
  readonly summary: string
  readonly decisionId: string
  readonly evidence: EvidenceLabel
}

export type MediaVerification = 'verified' | 'partially-verified' | 'unverified' | 'disputed' | 'unknown'

export interface MediaItem {
  readonly kind: 'media'
  readonly itemId: string
  /** Publication instant, compared lexically and expected to be normalized by callers. */
  readonly publishedAt: string
  readonly outlet: string
  readonly headline: string
  readonly summary: string
  readonly verification: MediaVerification
  readonly evidence: EvidenceLabel
}

export interface PollResult {
  readonly subjectId: string
  /** Percentage points, not a probability. */
  readonly share: number
}

export interface PollObservation {
  readonly kind: 'poll'
  readonly pollId: string
  readonly publishedAt: string
  readonly pollster: string
  readonly fieldworkStart: string
  readonly fieldworkEnd: string
  readonly sampleSize: number
  /** Percentage points; explicitly retained to avoid presenting a poll as certainty. */
  readonly marginOfError: number
  readonly results: readonly PollResult[]
  readonly evidence: EvidenceLabel
}

/** A feed may contain editorial information, media, and poll observations. */
export type FeedItem = InformationItem | MediaItem | PollObservation

/** Backwards-compatible domain name for a single information item. */
export type InformationFeedItem = InformationItem

export interface DecisionOption {
  readonly optionId: string
  readonly title: string
  readonly summary: string
  readonly consequences: readonly string[]
  readonly evidence: EvidenceLabel
}

export interface DecisionSheet {
  readonly decisionId: string
  readonly title: string
  readonly question: string
  readonly deadlineAt?: string
  readonly options: readonly DecisionOption[]
  readonly evidence: EvidenceLabel
}

export interface InformationFeed {
  readonly items: readonly FeedItem[]
  readonly limit: number
}

export interface SortFeedOptions {
  /** Maximum number of items. Omit for an unbounded sorted copy. */
  readonly limit?: number
}

export interface BriefingProjectionInput {
  readonly currentDate: string
  readonly roleLabel: string
  readonly situation: string
  readonly information: readonly InformationItem[]
  readonly agenda: readonly AgendaItem[]
  readonly media: readonly MediaItem[]
  readonly polls: readonly PollObservation[]
  readonly decisions: readonly DecisionSheet[]
  /** Canonical state is accepted only to make the projection boundary explicit; it is never returned. */
  readonly canonicalOnly?: unknown
  readonly feedLimit?: number
}

export interface BriefingViewModel {
  readonly currentDate: string
  readonly roleLabel: string
  readonly situation: string
  readonly feed: readonly FeedItem[]
  readonly agenda: readonly AgendaItem[]
  readonly media: readonly MediaItem[]
  readonly polls: readonly PollObservation[]
  readonly decisions: readonly DecisionSheet[]
}

function compareText(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0
}

function compareDescendingText(left: string, right: string): number {
  return compareText(right, left)
}

function requireValidLimit(limit: number | undefined): number | undefined {
  if (limit === undefined) return undefined
  if (!Number.isSafeInteger(limit) || limit < 0) {
    throw new RangeError('Feed limit must be a non-negative safe integer.')
  }
  return limit
}

function feedTimestamp(item: FeedItem): string {
  return item.kind === 'information' ? item.occurredAt : item.publishedAt
}

function feedId(item: FeedItem): string {
  return item.kind === 'poll' ? item.pollId : item.itemId
}

/** Newest first; equal timestamps use kind and then stable lexical identity. */
export function sortFeedItems(items: readonly FeedItem[], options: SortFeedOptions = {}): readonly FeedItem[] {
  const limit = requireValidLimit(options.limit)
  const sorted = [...items].sort((left, right) => (
    compareDescendingText(feedTimestamp(left), feedTimestamp(right))
      || compareText(left.kind, right.kind)
      || compareText(feedId(left), feedId(right))
  ))
  return limit === undefined ? sorted : sorted.slice(0, limit)
}

/** Sort editorial information newest first, with no mutation of the input array. */
export function sortInformationFeed(
  items: readonly InformationFeedItem[],
  options: SortFeedOptions = {},
): readonly InformationFeedItem[] {
  return sortFeedItems(items, options) as readonly InformationFeedItem[]
}

export function sortMediaItems(items: readonly MediaItem[]): readonly MediaItem[] {
  return [...items].sort((left, right) => (
    compareDescendingText(left.publishedAt, right.publishedAt) || compareText(left.itemId, right.itemId)
  ))
}

export function sortPollObservations(items: readonly PollObservation[]): readonly PollObservation[] {
  return [...items].sort((left, right) => (
    compareDescendingText(left.publishedAt, right.publishedAt) || compareText(left.pollId, right.pollId)
  ))
}

const PRIORITY_ORDER: Readonly<Record<AgendaItem['priority'], number>> = Object.freeze({ high: 0, medium: 1, low: 2 })

/** Earliest deadlines first; priority and id resolve equal deadlines. */
export function sortAgenda(items: readonly AgendaItem[]): readonly AgendaItem[] {
  return [...items].sort((left, right) => (
    PRIORITY_ORDER[left.priority] - PRIORITY_ORDER[right.priority]
      || compareText(left.deadlineAt, right.deadlineAt)
      || compareText(left.itemId, right.itemId)
  ))
}

export function sortDecisionOptions(items: readonly DecisionOption[]): readonly DecisionOption[] {
  return [...items].sort((left, right) => compareText(left.optionId, right.optionId))
}

function sortDecisionSheets(items: readonly DecisionSheet[]): readonly DecisionSheet[] {
  return [...items].sort((left, right) => (
    compareText(left.deadlineAt ?? '\uffff', right.deadlineAt ?? '\uffff')
      || compareText(left.decisionId, right.decisionId)
  )).map((decision) => Object.freeze({
    ...decision,
    options: Object.freeze(sortDecisionOptions(decision.options)),
  }))
}

function cloneAndFreeze<T>(value: T): T {
  if (Array.isArray(value)) {
    return Object.freeze(value.map((item) => cloneAndFreeze(item))) as T
  }
  if (value !== null && typeof value === 'object') {
    const clone: Record<string, unknown> = {}
    for (const [key, nested] of Object.entries(value as Record<string, unknown>)) {
      clone[key] = cloneAndFreeze(nested)
    }
    return Object.freeze(clone) as T
  }
  return value
}

export function createInformationFeed(items: readonly FeedItem[], limit: number): InformationFeed {
  const validLimit = requireValidLimit(limit)
  if (validLimit === undefined) throw new RangeError('Feed limit is required.')
  return Object.freeze({ items: Object.freeze([...sortFeedItems(items, { limit: validLimit })]), limit: validLimit })
}

/**
 * Project the supplied domain collections into a UI-safe briefing. This function
 * only projects supplied values: absent/unknown provenance remains unknown and
 * no synthetic success, source, or error item is inserted.
 */
export function projectBriefingViewModel(input: BriefingProjectionInput): BriefingViewModel {
  const feedItems: FeedItem[] = [...input.information, ...input.media, ...input.polls]
  const feed = input.feedLimit === undefined
    ? sortFeedItems(feedItems)
    : sortFeedItems(feedItems, { limit: input.feedLimit })
  const result = {
    currentDate: input.currentDate,
    roleLabel: input.roleLabel,
    situation: input.situation,
    feed: Object.freeze([...feed]),
    agenda: Object.freeze([...sortAgenda(input.agenda)]),
    media: Object.freeze([...sortMediaItems(input.media)]),
    polls: Object.freeze([...sortPollObservations(input.polls)]),
    decisions: [...sortDecisionSheets(input.decisions)],
  }
  return cloneAndFreeze(result)
}

/** Alias emphasizing that this is a projection, not a canonical-state reducer. */
export const projectBriefing = projectBriefingViewModel
