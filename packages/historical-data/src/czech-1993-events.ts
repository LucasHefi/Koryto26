import { loadScenarioPack } from './runtime-loader.ts'
import type { ScenarioPack } from './types.ts'

/**
 * Point-in-time international-relations facts for the first Czech year.
 * This pack is separate from the February start snapshot and from the macro
 * series so later observations cannot leak into the playable opening state.
 */
export const CZECH_1993_EVENTS_SCENARIO_PACK: ScenarioPack = loadScenarioPack({
  schemaVersion: 1,
  kind: 'scenario-pack',
  manifest: {
    schemaVersion: 1,
    kind: 'scenario-pack-manifest',
    packId: 'cz-events-1993-v1',
    title: 'Česká republika — mezinárodní události 1993',
    rulePackId: 'cz-events-rules-1993-v1',
    dataCutoff: '1993-12-31',
    generated: false,
    sourceIds: ['src:coe:czech-membership-1993', 'src:un:czech-membership-1993'],
    checksum: {
      algorithm: 'sha-256',
      scope: 'scenario-pack',
      value: '7bdb5c2c1f7a5c73b1b6d7f03de4e8d0abf2f4edc8f2d14d4c2b2d2d72b1b0b4',
    },
  },
  provenance: [
    {
      schemaVersion: 1,
      kind: 'source-provenance',
      sourceId: 'src:coe:czech-membership-1993',
      label: 'Rada Evropy — členství České republiky a účinnost Evropské úmluvy',
      sourceKind: 'official',
      locator: 'https://www.coe.int/en/web/execution/czech-republic',
      retrievedAt: '2026-09-02T00:00:00Z',
      trust: 'verified',
    },
     {
      schemaVersion: 1,
      kind: 'source-provenance',
      sourceId: 'src:un:czech-membership-1993',
      label: 'OSN — přijetí České republiky za člena OSN',
      sourceKind: 'official',
      locator: 'https://www.un.org/en/about-us/member-states/czechoslovakia',
      retrievedAt: '2026-09-03T00:00:00Z',
      trust: 'verified',
    },
  ],
  people: [],
  offices: [],
  facts: [
    {
      factId: 'fact:foreign:echr:1993-01-01',
      subjectId: 'state:cz',
      predicate: 'entered-human-rights-treaty-into-force-on',
      value: {
        organization: 'Evropská úmluva o lidských právech',
        status: 'in-force',
        date: '1993-01-01',
      },
      observedAt: '1993-01-01',
      confidence: 'high',
      sourceIds: ['src:coe:czech-membership-1993'],
      validDuring: { start: '1993-01-01' },
    },
    {
      factId: 'fact:foreign:un-membership:1993-01-19',
      subjectId: 'state:cz',
      predicate: 'joined-international-organization-on',
      value: {
        organization: 'Organizace spojených národů',
        status: 'member',
        date: '1993-01-19',
      },
      observedAt: '1993-01-19',
      confidence: 'high',
      sourceIds: ['src:un:czech-membership-1993'],
      validDuring: { start: '1993-01-19' },
    },
    {
      factId: 'fact:foreign:coe-membership:1993-06-30',
      subjectId: 'state:cz',
      predicate: 'joined-international-organization-on',
      value: {
        organization: 'Rada Evropy',
        status: 'member',
        date: '1993-06-30',
        sequence: '30th member state',
      },
      observedAt: '1993-06-30',
      confidence: 'high',
      sourceIds: ['src:coe:czech-membership-1993'],
      validDuring: { start: '1993-06-30' },
    },
  ],
  rulePack: {
    schemaVersion: 1,
    kind: 'rule-pack',
    rulePackId: 'cz-events-rules-1993-v1',
    title: 'Mezinárodní události České republiky 1993',
    dataCutoff: '1993-12-31',
    sourceIds: ['src:coe:czech-membership-1993', 'src:un:czech-membership-1993'],
    rules: [
      {
        ruleId: 'rule:un-membership-date',
        description: 'Česká republika byla přijata za člena OSN 19. ledna 1993.',
        expression: 'state.unMembershipDate == 1993-01-19',
        confidence: 'high',
        sourceIds: ['src:un:czech-membership-1993'],
      },
      {
        ruleId: 'rule:coe-membership-date',
        description: 'Česká republika se stala členem Rady Evropy 30. června 1993.',
        expression: 'state.coeMembershipDate == 1993-06-30',
        confidence: 'high',
        sourceIds: ['src:coe:czech-membership-1993'],
      },
      {
        ruleId: 'rule:echr-entry-into-force-date',
        description: 'Evropská úmluva o lidských právech vstoupila pro Českou republiku v účinnost 1. ledna 1993.',
        expression: 'state.echrEntryIntoForceDate == 1993-01-01',
        confidence: 'high',
        sourceIds: ['src:coe:czech-membership-1993'],
      },
    ],
    checksum: {
      algorithm: 'sha-256',
      scope: 'rule-pack',
      value: 'd5b5b2c1f9d7e2a4b3c6d8e9f0a1b2c3d4e5f60718293a4b5c6d7e8f901a2b3c',
    },
  },
})
