import assert from 'node:assert/strict'
import test from 'node:test'

import {
  countVotes,
  countParliamentVote,
  resolveElectionRule,
  runElection,
  type Chamber,
  type ElectionRule,
  type Parliament,
  type Vote,
} from '../src/index.ts'

const members = (count: number, prefix: string): readonly string[] =>
  Array.from({ length: count }, (_, index) => `${prefix}-${index + 1}`)

const parliament: Parliament = {
  parliamentId: 'fixture-parliament',
  chambers: [
    {
      chamberId: 'lower',
      name: 'Lower chamber',
      seats: 5,
      members: members(5, 'lower'),
    },
    {
      chamberId: 'upper',
      name: 'Upper chamber',
      seats: 3,
      members: members(3, 'upper'),
    },
  ],
}

const rule = (overrides: Partial<ElectionRule> = {}): ElectionRule => ({
  ruleId: 'fixture-rule',
  validFrom: '1900-01-01',
  validTo: '1900-12-31',
  majority: { kind: 'ordinary' },
  quorum: { kind: 'present', minimum: 0 },
  seatsToAllocate: 4,
  status: 'simulation',
  ...overrides,
})

const vote = (memberId: string, choice: Vote['choice'], chamberId = 'lower'): Vote => ({
  memberId,
  chamberId,
  choice,
})

test('counts an ordinary majority over votes cast and excludes abstentions', () => {
  const result = countVotes({
    chamber: parliament.chambers[0] as Chamber,
    votes: [vote('lower-1', 'yes'), vote('lower-2', 'yes'), vote('lower-3', 'no'), vote('lower-4', 'abstain')],
    majority: { kind: 'ordinary' },
  })

  assert.deepEqual(result.tally, { yes: 2, no: 1, abstain: 1, absent: 1, present: 4 })
  assert.equal(result.passed, true)
  assert.equal(result.requiredYes, 2)
})

test('requires quorum before evaluating a majority', () => {
  const result = countVotes({
    chamber: parliament.chambers[1] as Chamber,
    votes: [vote('upper-1', 'yes', 'upper')],
    majority: { kind: 'ordinary' },
    quorum: { kind: 'present', minimum: 2 },
  })

  assert.equal(result.quorumMet, false)
  assert.equal(result.passed, false)
  assert.equal(result.reason, 'quorum-not-met')
})

test('budget path can require an absolute majority of all chamber seats', () => {
  const result = countVotes({
    chamber: parliament.chambers[0] as Chamber,
    votes: [vote('lower-1', 'yes'), vote('lower-2', 'yes'), vote('lower-3', 'yes'), vote('lower-4', 'no')],
    majority: { kind: 'absolute-seats' },
    quorum: { kind: 'present', minimum: 4 },
    procedure: 'budget',
  })

  assert.equal(result.passed, true)
  assert.equal(result.requiredYes, 3)
  assert.equal(result.procedure, 'budget')
})

test('counts selected chambers independently and requires every chamber to pass', () => {
  const result = countParliamentVote({
    parliament,
    votes: [
      vote('lower-1', 'yes'),
      vote('lower-2', 'yes'),
      vote('lower-3', 'no'),
      vote('upper-1', 'yes', 'upper'),
      vote('upper-2', 'no', 'upper'),
    ],
    majority: { kind: 'ordinary' },
  })

  assert.equal(result.chambers.length, 2)
  assert.equal(result.chambers[0]?.tally.yes, 2)
  assert.equal(result.chambers[1]?.tally.no, 1)
  assert.equal(result.passed, false)
  assert.equal(result.reason, 'chamber-not-passed')
})

test('selects the rule active at the election date and rejects unproven historical rules', () => {
  const early = rule({ ruleId: 'early', validFrom: '1900-01-01', validTo: '1900-06-30', seatsToAllocate: 2 })
  const late = rule({ ruleId: 'late', validFrom: '1900-07-01', validTo: '1900-12-31', seatsToAllocate: 3 })

  assert.equal(resolveElectionRule('1900-08-01', [early, late]).ruleId, 'late')
  assert.throws(
    () => runElection({
      electionId: 'historical-without-source',
      date: '1900-08-01',
      rule: { ...late, status: 'historical' },
      candidates: [{ candidateId: 'a', label: 'Alpha', votes: 1 }],
      rng: { nextInt: () => 0 },
    }),
    /requires provenance/,
  )
})

test('election totals preserve vote and seat invariants with a temporal rule', () => {
  const candidates = [
    { candidateId: 'a', label: 'Alpha', votes: 55 },
    { candidateId: 'b', label: 'Beta', votes: 30 },
    { candidateId: 'c', label: 'Gamma', votes: 15 },
  ]
  const first = runElection({
    electionId: 'fixture-election',
    date: '1900-06-01',
    rule: rule({ seatsToAllocate: 5, allocation: { kind: 'largest-remainder' } }),
    candidates,
    rng: { nextInt: () => 1 },
  })

  assert.deepEqual(first.results.map((result) => result.seats), [3, 1, 1])
  assert.equal(first.totalVotes, 100)
  assert.equal(first.totalSeats, 5)
  assert.equal(first.results.reduce((sum, result) => sum + result.votes, 0), first.totalVotes)
  assert.equal(first.results.reduce((sum, result) => sum + result.seats, 0), first.totalSeats)
})

test('same injected RNG outputs make election tie handling reproducible', () => {
  const input = {
    electionId: 'tie-election',
    date: '1900-06-01',
    rule: rule({ seatsToAllocate: 1, allocation: { kind: 'largest-remainder' } }),
    candidates: [
      { candidateId: 'a', label: 'Alpha', votes: 10 },
      { candidateId: 'b', label: 'Beta', votes: 10 },
    ],
  }
  const first = runElection({ ...input, rng: { nextInt: (max: number) => max - 1 } })
  const second = runElection({ ...input, rng: { nextInt: (max: number) => max - 1 } })

  assert.deepEqual(second, first)
  assert.equal(first.results.find((result) => result.candidateId === 'b')?.seats, 1)
})
