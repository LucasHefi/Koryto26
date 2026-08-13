import assert from 'node:assert/strict'
import test from 'node:test'

import {
  applyDecision,
  attemptPrimeMinisterDirectRateSet,
  castVote,
  createCentralBank,
  createForecastInput,
  createMeetingSchedule,
  createRateProposal,
  decideProposal,
  getActiveBoardMembers,
  getActiveHistoricalRules,
  listMeetings,
  nextMeeting,
  recordPoliticalPressure,
  publishCommunication,
  type CentralBankConfig,
  type RateProposal,
} from '../src/index.ts'

const officialSource = {
  sourceId: 'source:cnb:act',
  kind: 'official' as const,
  locator: 'https://example.test/cnb-act',
  citation: 'Central bank act, section 1',
}

const baseConfig: CentralBankConfig = {
  centralBankId: 'cnb-cz',
  currentRateBps: 350,
  provenance: [officialSource],
  boardMandates: [
    { mandateId: 'mandate:a', memberId: 'a', role: 'governor', interval: { start: '2024-01-01', end: '2024-06-27' }, provenanceId: officialSource.sourceId },
    { mandateId: 'mandate:b', memberId: 'b', role: 'board-member', interval: { start: '2024-06-27' }, provenanceId: officialSource.sourceId },
    { mandateId: 'mandate:c', memberId: 'c', role: 'board-member', interval: { start: '2024-01-01' }, provenanceId: officialSource.sourceId },
  ],
  historicalRules: [
    { ruleId: 'rule:independence', validFrom: '1993-01-01', description: 'The board decides rates independently.', provenanceId: officialSource.sourceId },
  ],
  meetingSchedule: createMeetingSchedule(['2024-06-27', '2024-07-25']),
}

function forecast() {
  return createForecastInput({
    forecastId: 'forecast:2024-06',
    meetingDate: '2024-06-27',
    inflationBps: 230,
    outputGapBps: -40,
    gdpGrowthBps: 180,
    provenanceId: officialSource.sourceId,
  })
}

function proposal(): RateProposal {
  const bank = createCentralBank(baseConfig)
  return createRateProposal(bank, {
    proposalId: 'proposal:2024-06',
    meetingDate: '2024-06-27',
    proposerId: 'c',
    proposedRateBps: 375,
    forecast: forecast(),
  })
}

test('mandate intervals are start-inclusive and end-exclusive at the meeting boundary', () => {
  const bank = createCentralBank(baseConfig)

  assert.deepEqual(getActiveBoardMembers(bank, '2024-06-26').map((member) => member.memberId), ['a', 'c'])
  assert.deepEqual(getActiveBoardMembers(bank, '2024-06-27').map((member) => member.memberId), ['b', 'c'])
  assert.deepEqual(getActiveBoardMembers(bank, '2024-06-27').map((member) => member.memberId), ['b', 'c'])
})

test('meeting schedule returns only scheduled dates in deterministic order', () => {
  const schedule = createMeetingSchedule(['2024-07-25', '2024-06-27', '2024-09-26'])

  assert.deepEqual(listMeetings(schedule, '2024-06-27', '2024-09-01'), ['2024-06-27', '2024-07-25'])
  assert.equal(nextMeeting(schedule, '2024-06-27'), '2024-07-25')
  assert.throws(() => createMeetingSchedule(['2024-07-25', '2024-07-25']), /strictly increasing/)
})

test('independent board votes determine a decision and apply only after approval', () => {
  const bank = createCentralBank(baseConfig)
  let current = createRateProposal(bank, {
    proposalId: 'proposal:2024-06',
    meetingDate: '2024-06-27',
    proposerId: 'c',
    proposedRateBps: 375,
    forecast: forecast(),
  })

  current = castVote(bank, current, { memberId: 'b', choice: 'yes' })
  current = castVote(bank, current, { memberId: 'c', choice: 'yes' })
  const decision = decideProposal(bank, current)

  assert.equal(decision.outcome, 'approved')
  if (decision.outcome !== 'approved') throw new Error('expected approval')
  assert.equal(decision.rateBps, 375)
  assert.equal(applyDecision(bank, decision).currentRateBps, 375)
})

test('a tied independent vote rejects the proposal deterministically', () => {
  const bank = createCentralBank(baseConfig)
  let current = proposal()
  current = castVote(bank, current, { memberId: 'b', choice: 'yes' })
  current = castVote(bank, current, { memberId: 'c', choice: 'no' })

  const decision = decideProposal(bank, current)
  assert.equal(decision.outcome, 'rejected')
  if (decision.outcome !== 'rejected') throw new Error('expected rejection')
  assert.equal(decision.reason, 'tie')
  assert.equal(applyDecision(bank, decision).currentRateBps, 350)
})

test('prime minister may communicate or apply pressure but cannot directly set the policy rate', () => {
  const bank = createCentralBank(baseConfig)
  const communication = publishCommunication(bank, {
    author: 'prime-minister',
    meetingDate: '2024-06-27',
    message: 'The government supports price stability.',
  })
  const pressured = recordPoliticalPressure(bank, {
    actor: 'prime-minister',
    meetingDate: '2024-06-27',
    intensityBps: 500,
    message: 'Public request for lower rates.',
  })

  assert.equal(communication.kind, 'communication')
  assert.equal(pressured.kind, 'political-pressure')
  assert.equal(pressured.rateChanged, false)
  assert.equal(bank.currentRateBps, 350)
  assert.throws(
    () => attemptPrimeMinisterDirectRateSet(bank, 100),
    /DIRECT_RATE_SETTER_FORBIDDEN/,
  )
})

test('forecast and policy rates use bounded integer fixed-point values', () => {
  assert.equal(forecast().inflationBps, 230)
  assert.throws(() => createForecastInput({
    forecastId: 'bad',
    meetingDate: '2024-06-27',
    inflationBps: 1.5,
    outputGapBps: 0,
    gdpGrowthBps: 0,
    provenanceId: officialSource.sourceId,
  }), /bounded integer/)
})

test('selects historical rules by the same start-inclusive/end-exclusive boundary', () => {
  const bank = createCentralBank({
    ...baseConfig,
    historicalRules: [
      { ruleId: 'rule:old', validFrom: '2020-01-01', validTo: '2024-01-01', description: 'Old rule', provenanceId: officialSource.sourceId },
      { ruleId: 'rule:new', validFrom: '2024-01-01', description: 'New rule', provenanceId: officialSource.sourceId },
    ],
  })

  assert.deepEqual(getActiveHistoricalRules(bank, '2023-12-31').map((rule) => rule.ruleId), ['rule:old'])
  assert.deepEqual(getActiveHistoricalRules(bank, '2024-01-01').map((rule) => rule.ruleId), ['rule:new'])
})

test('rejects unknown fields at source and forecast boundaries', () => {
  assert.throws(
    () => createCentralBank({ ...baseConfig, provenance: [{ ...officialSource, unsupported: true }] } as unknown as CentralBankConfig),
    /UNKNOWN_FIELD/,
  )
  assert.throws(
    () => createForecastInput({
      forecastId: 'bad',
      meetingDate: '2024-06-27',
      inflationBps: 0,
      outputGapBps: 0,
      gdpGrowthBps: 0,
      provenanceId: officialSource.sourceId,
      unsupported: true,
    } as unknown as Parameters<typeof createForecastInput>[0]),
    /UNKNOWN_FIELD/,
  )
})
