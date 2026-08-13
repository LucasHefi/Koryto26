import type { DateOnly, Instant, ScenarioPack } from './types.ts'

/**
 * Synthetic/test-only first scenario. It is deliberately not a historical
 * election and must not be presented as one until owner-selected source
 * artifacts are acquired and provenance is recorded.
 */
export const FIRST_SCENARIO_PACK = {
  schemaVersion: 1,
  kind: 'scenario-pack',
  manifest: {
    schemaVersion: 1,
    kind: 'scenario-pack-manifest',
    packId: 'scenario:synthetic-first-election',
    title: 'Synthetic first election fixture',
    dataCutoff: '2099-01-01' as DateOnly,
    generated: true,
    sourceIds: ['source:synthetic-first-election'],
  },
  provenance: [
    {
      schemaVersion: 1,
      kind: 'source-provenance',
      sourceId: 'source:synthetic-first-election',
      label: 'Generated election fixture; not a historical source',
      sourceKind: 'generated-test',
      locator: 'fixture://elections-fixture/first-scenario',
      retrievedAt: '2099-01-02T00:00:00Z' as Instant,
      trust: 'test-only',
    },
  ],
  results: [
    {
      resultId: 'result:synthetic-first-election',
      electionDate: '2099-01-01' as DateOnly,
      jurisdiction: 'fixture-land',
      totalVotesCast: 1_000,
      totalValidVotes: 900,
      totalInvalidVotes: 100,
      sourceIds: ['source:synthetic-first-election'],
      contest: {
        contestId: 'contest:synthetic-council',
        office: 'fixture-council-seat',
        sourceIds: ['source:synthetic-first-election'],
        candidates: [
          { candidateId: 'candidate:alpha', label: 'Candidate Alpha', votes: 420 },
          { candidateId: 'candidate:beta', label: 'Candidate Beta', votes: 310 },
          { candidateId: 'candidate:gamma', label: 'Candidate Gamma', votes: 170 },
        ],
      },
    },
  ],
} satisfies ScenarioPack
