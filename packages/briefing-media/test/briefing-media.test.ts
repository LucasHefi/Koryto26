import assert from 'node:assert/strict'
import test from 'node:test'

import {
  createEvidenceLabel,
  projectBriefingViewModel,
  sortAgenda,
  sortInformationFeed,
  sortMediaItems,
  sortPollObservations,
  type AgendaItem,
  type DecisionOption,
  type InformationFeedItem,
  type MediaItem,
  type PollObservation,
  type EvidenceLabel,
} from '../src/index.ts'

const knownEvidence: EvidenceLabel = createEvidenceLabel({
  truth: 'historical_fact',
  uncertainty: 'low',
  provenance: {
    kind: 'source',
    sourceId: 'source:parliament',
    label: 'Parliament register',
    locator: 'https://example.test/register',
  },
})

const unknownEvidence: EvidenceLabel = createEvidenceLabel({
  truth: 'unknown',
  uncertainty: 'high',
  provenance: { kind: 'unknown', reason: 'not-provided' },
})

function information(itemId: string, occurredAt: string, evidence = knownEvidence): InformationFeedItem {
  return {
    kind: 'information',
    itemId,
    occurredAt,
    title: `Update ${itemId}`,
    summary: `Summary ${itemId}`,
    evidence,
  }
}

function media(itemId: string, publishedAt: string): MediaItem {
  return {
    kind: 'media',
    itemId,
    publishedAt,
    outlet: 'Daily Ledger',
    headline: `Headline ${itemId}`,
    summary: `Summary ${itemId}`,
    verification: 'unverified',
    evidence: knownEvidence,
  }
}

function poll(pollId: string, publishedAt: string): PollObservation {
  return {
    kind: 'poll',
    pollId,
    publishedAt,
    pollster: 'Example Polling',
    fieldworkStart: '2026-08-01',
    fieldworkEnd: '2026-08-03',
    sampleSize: 1_000,
    marginOfError: 3.1,
    results: [{ subjectId: 'party:alpha', share: 42.5 }],
    evidence: knownEvidence,
  }
}

function agenda(itemId: string, deadlineAt: string, priority: AgendaItem['priority']): AgendaItem {
  return {
    kind: 'agenda',
    itemId,
    deadlineAt,
    priority,
    title: `Agenda ${itemId}`,
    summary: `Summary ${itemId}`,
    decisionId: `decision:${itemId}`,
    evidence: knownEvidence,
  }
}

function option(optionId: string): DecisionOption {
  return {
    optionId,
    title: `Option ${optionId}`,
    summary: `Summary ${optionId}`,
    consequences: [`Consequence ${optionId}`],
    evidence: unknownEvidence,
  }
}

test('sorts information chronologically, resolves ties by id, and bounds the feed', () => {
  const items = [
    information('item:c', '2026-08-13T09:00:00Z'),
    information('item:a', '2026-08-14T09:00:00Z'),
    information('item:b', '2026-08-14T09:00:00Z'),
    information('item:d', '2026-08-12T09:00:00Z'),
  ]

  const result = sortInformationFeed(items, { limit: 3 })

  assert.deepEqual(result.map((item) => item.itemId), ['item:a', 'item:b', 'item:c'])
  assert.notEqual(result, items)
})

test('keeps an unknown source explicitly unknown instead of inventing provenance', () => {
  const [item] = sortInformationFeed([information('item:unknown', '2026-08-14T09:00:00Z', unknownEvidence)])

  assert.ok(item)
  assert.deepEqual(item.evidence.provenance, { kind: 'unknown', reason: 'not-provided' })
  assert.equal(item.evidence.truth, 'unknown')
  assert.equal(item.evidence.uncertainty, 'high')
})

test('sorts agendas by priority, deadline, and id deterministically', () => {
  const result = sortAgenda([
    agenda('item:z', '2026-08-15T09:00:00Z', 'medium'),
    agenda('item:b', '2026-08-16T09:00:00Z', 'high'),
    agenda('item:a', '2026-08-16T09:00:00Z', 'high'),
    agenda('item:c', '2026-08-14T09:00:00Z', 'low'),
  ])

  assert.deepEqual(result.map((item) => item.itemId), ['item:a', 'item:b', 'item:z', 'item:c'])
})

test('sorts media and polls newest first with stable id tie-breakers', () => {
  assert.deepEqual(sortMediaItems([
    media('media:b', '2026-08-14T10:00:00Z'),
    media('media:a', '2026-08-14T10:00:00Z'),
  ]).map((item) => item.itemId), ['media:a', 'media:b'])

  assert.deepEqual(sortPollObservations([
    poll('poll:b', '2026-08-14T10:00:00Z'),
    poll('poll:a', '2026-08-14T10:00:00Z'),
  ]).map((item) => item.pollId), ['poll:a', 'poll:b'])
})

test('projects a bounded briefing without leaking canonical-only data', () => {
  const result = projectBriefingViewModel({
    currentDate: '2026-08-14',
    roleLabel: 'Prime minister',
    situation: 'Coalition talks are open.',
    information: [information('item:b', '2026-08-14T09:00:00Z'), information('item:a', '2026-08-14T10:00:00Z')],
    agenda: [agenda('item:1', '2026-08-15T09:00:00Z', 'high')],
    media: [media('media:1', '2026-08-14T08:00:00Z')],
    polls: [poll('poll:1', '2026-08-13T08:00:00Z')],
    decisions: [{
      decisionId: 'decision:1',
      title: 'Choose a coalition offer',
      question: 'Which offer should be sent?',
      deadlineAt: '2026-08-15T09:00:00Z',
      options: [option('option:b'), option('option:a')],
      evidence: knownEvidence,
    }],
    canonicalOnly: { hiddenActorAssessment: 'secret' },
    feedLimit: 1,
  })

  assert.deepEqual(Object.keys(result).sort(), ['agenda', 'currentDate', 'decisions', 'feed', 'media', 'polls', 'roleLabel', 'situation'])
  assert.deepEqual(result.feed.map((item) => item.kind === 'poll' ? item.pollId : item.itemId), ['item:a'])
  assert.deepEqual(result.decisions[0]?.options.map((item) => item.optionId), ['option:a', 'option:b'])
  assert.equal('canonicalOnly' in result, false)
})

test('deeply isolates projected briefing data from caller-owned nested values', () => {
  const consequences = ['Initial consequence']
  const sourceMedia = media('media:isolation', '2026-08-14T11:00:00Z')
  const result = projectBriefingViewModel({
    currentDate: '2026-08-14',
    roleLabel: 'Prime minister',
    situation: 'Coalition talks are open.',
    information: [],
    agenda: [],
    media: [sourceMedia],
    polls: [],
    decisions: [{
      decisionId: 'decision:isolation',
      title: 'Isolation',
      question: 'Can the projection be mutated?',
      options: [{ ...option('option:isolation'), consequences }],
      evidence: knownEvidence,
    }],
  })

  ;(sourceMedia as { headline: string }).headline = 'Changed after projection'
  ;(consequences as string[])[0] = 'Changed after projection'

  assert.equal(result.media[0]?.headline, 'Headline media:isolation')
  assert.deepEqual(result.decisions[0]?.options[0]?.consequences, ['Initial consequence'])
  assert.equal(Object.isFrozen(result.decisions[0]?.options[0]?.consequences), true)
  assert.throws(() => {
    ;(result.decisions[0]!.options[0]!.consequences as string[])[0] = 'attempted mutation'
  }, { name: 'TypeError' })
})
