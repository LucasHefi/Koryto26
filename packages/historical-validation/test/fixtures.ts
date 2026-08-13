import type { NormalizedFactsPack } from '../src/index.ts'

export const validTestPack = {
  schemaVersion: 1,
  kind: 'normalized-facts-pack',
  packId: 'pack:test-main',
  dataCutoff: '2024-01-01',
  sources: [
    {
      sourceId: 'source:test-fixture',
      label: 'Generated test fixture',
      sourceKind: 'generated-test',
      locator: 'fixture://historical-validation/main',
      trust: 'test-only',
    },
  ],
  identities: [
    {
      identityId: 'identity:test-person',
      canonicalName: 'Generated Test Person',
      confidence: 'test',
      sourceIds: ['source:test-fixture'],
    },
  ],
  facts: [],
  mandates: [
    {
      mandateId: 'mandate:test-person:1',
      identityId: 'identity:test-person',
      office: 'generated-office',
      interval: { start: '2020-01-01', end: '2021-01-01' },
      observedAt: '2020-06-01',
      confidence: 'test',
      sourceIds: ['source:test-fixture'],
    },
    {
      mandateId: 'mandate:test-person:2',
      identityId: 'identity:test-person',
      office: 'generated-office',
      interval: { start: '2022-01-01' },
      observedAt: '2022-06-01',
      confidence: 'test',
      sourceIds: ['source:test-fixture'],
    },
  ],
  mandateTotals: [
    { identityId: 'identity:test-person', total: 2 },
  ],
  declaredMandateTotal: 2,
  crossPackReferences: [],
} satisfies NormalizedFactsPack

export function cloneTestPack(): NormalizedFactsPack {
  return JSON.parse(JSON.stringify(validTestPack)) as NormalizedFactsPack
}
