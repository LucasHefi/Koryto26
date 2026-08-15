import { validateFictionalScenarioPack, type RulePackRegistry, type FictionalScenarioPack } from './index.ts'

/**
 * Synthetic test data only. It is intentionally not historical evidence and
 * must not be promoted to a verified RulePack without external provenance.
 */
export const SYNTHETIC_RULE_PACK_REGISTRY = {
  schemaVersion: 1,
  kind: 'rule-pack-registry',
  registryId: 'fixture:rulepacks',
  version: 'fixture-v1',
  dataCutoff: '2099-12-31',
  provenance: [{
    schemaVersion: 1,
    kind: 'source-provenance',
    sourceId: 'source:synthetic-rulepack',
    label: 'Synthetic RulePack fixture; not historical evidence',
    sourceKind: 'generated-test',
    locator: 'fixture://rulepacks/synthetic',
    retrievedAt: '2099-01-01T00:00:00Z',
    trust: 'test-only',
  }],
  packs: [{
    schemaVersion: 1,
    kind: 'rule-pack',
    rulePackId: 'fixture:synthetic-rules',
    version: 'fixture-rules-v1',
    title: 'Synthetic RulePack fixture',
    validFrom: '2099-01-01',
    validTo: '2099-02-01',
    evidence: 'synthetic-test',
    sourceIds: ['source:synthetic-rulepack'],
    constitutional: {
      schemaVersion: 1,
      kind: 'constitutional-rule-metadata',
      constitutionId: 'fixture:synthetic-constitution',
      title: 'Synthetic constitution',
      form: 'synthetic-parliamentary',
      legislature: 'synthetic-legislature',
      executive: 'synthetic-executive',
      sourceIds: ['source:synthetic-rulepack'],
    },
    procedures: [{
      schemaVersion: 1,
      kind: 'procedural-rule-metadata',
      procedureId: 'fixture:ordinary-procedure',
      procedureKind: 'ordinary-legislation',
      title: 'Synthetic ordinary procedure',
      phases: ['draft', 'committee', 'vote'],
      decisionRule: { kind: 'simple-majority' },
      sourceIds: ['source:synthetic-rulepack'],
    }],
    checksum: { algorithm: 'sha-256', scope: 'rule-pack', value: 'b'.repeat(64) },
  }],
  periods: [
    {
      schemaVersion: 1,
      kind: 'rule-pack-period',
      periodId: 'fixture:synthetic-period',
      status: 'synthetic-test',
      validFrom: '2099-01-01',
      validTo: '2099-02-01',
      rulePackId: 'fixture:synthetic-rules',
    },
    {
      schemaVersion: 1,
      kind: 'rule-pack-period',
      periodId: 'open:missing-verified-source',
      status: 'OPEN',
      validFrom: '2099-02-01',
      validTo: '2099-03-01',
      reason: 'NO_VERIFIED_SOURCE',
      note: 'No verified source is committed for this period.',
    },
  ],
  checksum: { algorithm: 'sha-256', scope: 'rule-pack-registry', value: 'a'.repeat(64) },
} satisfies RulePackRegistry

/** Synthetic test data only; this republic and its parties are fictional. */
export const FICTIONAL_SCENARIO_PACK: FictionalScenarioPack = validateFictionalScenarioPack({
  schemaVersion: 1,
  kind: 'fictional-scenario-pack',
  scenarioId: 'scenario:synthetic-republic',
  title: 'Synthetic Republic — negotiation test scenario',
  evidence: 'synthetic-test',
  role: { roleId: 'role:reform-mandate', label: 'Fictional reform mandate', evidence: 'simulated' },
  totalSeats: 100,
  parties: [
    { partyId: 'party:river', label: 'River Alliance (fictional)', seats: 40, evidence: 'simulated' },
    { partyId: 'party:harbor', label: 'Harbor Forum (fictional)', seats: 35, evidence: 'simulated' },
    { partyId: 'party:orchard', label: 'Orchard League (fictional)', seats: 25, evidence: 'simulated' },
  ],
})
