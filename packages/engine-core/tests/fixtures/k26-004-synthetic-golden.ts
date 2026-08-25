import type { EngineCommand, EngineEvent, EngineViewModel } from '../../src/index'

/**
 * Stable K26-004 golden values. This is generated-test data only; the
 * fixture:// locator is provenance for a fictional replay, not a historical
 * media or election claim.
 */
type GoldenView = Pick<EngineViewModel, 'phase' | 'media' | 'polls' | 'campaign' | 'election'>

const commonCommands = [
  { type: 'open-agenda' },
  { type: 'open-media' },
  { type: 'publish-media', mediaId: 'media-1', headline: 'Synthetic bulletin', sourceLabel: 'simulated press' },
  { type: 'publish-poll', pollId: 'poll-1', subjectId: 'player', share: 49, marginOfError: 3, sampleSize: 1000, sourceLabel: 'simulated survey' },
  { type: 'start-election' },
  { type: 'resolve-election' },
] as const satisfies readonly EngineCommand[]

const provenance = {
  sourceId: 'source:k26-004-synthetic-media',
  label: 'K26-004 generated-test media fixture',
  sourceKind: 'generated-test',
  locator: 'fixture://k26-004/synthetic-media',
  trust: 'test-only',
} as const

const goldenDate = '2025-01-01' as EngineViewModel['date']

const media = [{
  mediaId: 'media-1',
  headline: 'Synthetic bulletin',
  sourceLabel: 'K26-004 generated-test media fixture (fixture://k26-004/synthetic-media) / simulated press',
  publishedOn: goldenDate,
  provenance,
}] as const

const polls = [{
  pollId: 'poll-1',
  subjectId: 'player',
  share: 49,
  marginOfError: 3,
  sampleSize: 1000,
  sourceLabel: 'K26-004 generated-test media fixture (fixture://k26-004/synthetic-media) / simulated survey',
  publishedOn: goldenDate,
  ageDays: 0,
  confidence: 0.75,
  simulatedTruth: 'simulated',
  uncertainty: 'medium',
  provenance,
}] as const

const scenario = {
  phase: 'complete',
  media,
  polls,
  campaign: { actionCount: 1, influence: 30 },
  election: {
    status: 'resolved',
    winner: 'player',
    reason: 'Synthetic rule: player campaign impact and latent preference produced the largest seat total.',
    causes: ['campaign-impact:30', 'media-count:1', 'poll-count:1', 'player-win:largest-seat-total'],
    totalVotes: 135,
    totalSeats: 100,
    seatsAllocated: 100,
    results: [
      { candidateId: 'player', label: 'River Alliance (fictional)', votes: 75, seats: 56, eligible: true },
      { candidateId: 'opponent', label: 'Harbor Forum (fictional)', votes: 39, seats: 29, eligible: true },
      { candidateId: 'coalition', label: 'Orchard League (fictional)', votes: 21, seats: 15, eligible: true },
    ],
    tieBreaks: 1,
    events: [{ type: 'seat-tie-break', index: 1, candidateIds: ['player', 'coalition'], selectedCandidateId: 'player' }],
  },
} as const satisfies GoldenView

const defeatScenario = {
  phase: 'complete',
  media,
  polls,
  campaign: { actionCount: 0, influence: 0 },
  election: {
    status: 'resolved',
    winner: 'opponent',
    reason: 'Synthetic rule: opponent or coalition preference exceeded player support under the election rule.',
    causes: ['campaign-impact:0', 'media-count:1', 'poll-count:1', 'defeat:largest-seat-total-belonged-to-another-candidate'],
    totalVotes: 112,
    totalSeats: 100,
    seatsAllocated: 100,
    results: [
      { candidateId: 'player', label: 'River Alliance (fictional)', votes: 42, seats: 38, eligible: true },
      { candidateId: 'opponent', label: 'Harbor Forum (fictional)', votes: 44, seats: 39, eligible: true },
      { candidateId: 'coalition', label: 'Orchard League (fictional)', votes: 26, seats: 23, eligible: true },
    ],
    tieBreaks: 0,
    events: [],
  },
} as const satisfies GoldenView

const winEvents = [
  { type: 'phase-transition', from: 'briefing', to: 'agenda' },
  { type: 'phase-transition', from: 'agenda', to: 'media' },
  { type: 'media-published', mediaId: 'media-1', publishedOn: goldenDate, sourceLabel: 'K26-004 generated-test media fixture (fixture://k26-004/synthetic-media) / simulated press' },
  { type: 'campaign-action-applied', actionId: 'action-1', influence: 30, sequence: 1 },
  { type: 'poll-published', pollId: 'poll-1', publishedOn: goldenDate, uncertainty: 'medium' },
  { type: 'election-started', ruleId: 'rule:synthetic-republic-largest-remainder-v1', candidateIds: ['player', 'opponent', 'coalition'] },
  { type: 'seat-tie-break', index: 1, candidateIds: ['player', 'coalition'], selectedCandidateId: 'player' },
  { type: 'election-resolved', winner: 'player', reason: 'Synthetic rule: player campaign impact and latent preference produced the largest seat total.', causes: ['campaign-impact:30', 'media-count:1', 'poll-count:1', 'player-win:largest-seat-total'], tieBreakCount: 1 },
] as const satisfies readonly EngineEvent[]

const defeatEvents = [
  { type: 'phase-transition', from: 'briefing', to: 'agenda' },
  { type: 'phase-transition', from: 'agenda', to: 'media' },
  { type: 'media-published', mediaId: 'media-1', publishedOn: goldenDate, sourceLabel: 'K26-004 generated-test media fixture (fixture://k26-004/synthetic-media) / simulated press' },
  { type: 'poll-published', pollId: 'poll-1', publishedOn: goldenDate, uncertainty: 'medium' },
  { type: 'election-started', ruleId: 'rule:synthetic-republic-largest-remainder-v1', candidateIds: ['player', 'opponent', 'coalition'] },
  { type: 'election-resolved', winner: 'opponent', reason: 'Synthetic rule: opponent or coalition preference exceeded player support under the election rule.', causes: ['campaign-impact:0', 'media-count:1', 'poll-count:1', 'defeat:largest-seat-total-belonged-to-another-candidate'], tieBreakCount: 0 },
] as const satisfies readonly EngineEvent[]

export const K26_004_SYNTHETIC_GOLDEN = {
  fixtureId: 'fixture://k26-004/synthetic-golden-replay-v1',
  initialDate: goldenDate,
  win: {
    seed: 38,
    commands: [commonCommands[0], commonCommands[1], commonCommands[2], { type: 'campaign-action', actionId: 'action-1', kind: 'rally', cost: 10, influence: 30 }, commonCommands[3], commonCommands[4], commonCommands[5]] as const satisfies readonly EngineCommand[],
    expectedHash: 'fnv1a64:9d9fb4c795b62b64',
    expectedEvents: winEvents,
    expectedView: scenario,
  },
  defeat: {
    seed: 4,
    commands: commonCommands,
    expectedHash: 'fnv1a64:acb9e032cf3852db',
    expectedEvents: defeatEvents,
    expectedView: defeatScenario,
  },
  changedSeedHash: 'fnv1a64:078e8b02ba4085fd',
  changedCommandHash: 'fnv1a64:dbc7dc2de2c343bb',
} as const
