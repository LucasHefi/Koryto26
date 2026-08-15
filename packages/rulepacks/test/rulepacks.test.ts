import assert from 'node:assert/strict'
import test from 'node:test'

import {
  RulePackValidationError,
  selectRulePack,
  serializeRulePackRegistry,
  loadRulePackRegistry,
  validateFictionalScenarioPack,
} from '../src/index.ts'
import { SYNTHETIC_RULE_PACK_REGISTRY } from '../src/fixture.ts'

const fixture = {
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
}

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T
}

function expectValidation(code: string, input: unknown): void {
  assert.throws(
    () => loadRulePackRegistry(input),
    (error: unknown) => error instanceof RulePackValidationError && error.code === code,
  )
}

test('selects a RulePack at inclusive start and returns OPEN at exclusive end/gap boundaries', () => {
  const registry = loadRulePackRegistry(fixture)

  const atStart = selectRulePack(registry, '2099-01-01')
  assert.equal(atStart.status, 'resolved')
  if (atStart.status === 'resolved') {
    assert.equal(atStart.rulePack.rulePackId, 'fixture:synthetic-rules')
    assert.equal(atStart.evidence, 'synthetic-test')
  }

  const atOpenStart = selectRulePack(registry, '2099-02-01')
  assert.deepEqual(atOpenStart, {
    status: 'OPEN',
    asOf: '2099-02-01',
    periodId: 'open:missing-verified-source',
    reason: 'NO_VERIFIED_SOURCE',
    message: 'No verified RulePack source covers 2099-02-01.',
  })

  const afterOpenEnd = selectRulePack(registry, '2099-03-01')
  assert.deepEqual(afterOpenEnd, {
    status: 'OPEN',
    asOf: '2099-03-01',
    periodId: null,
    reason: 'NO_COVERING_PERIOD',
    message: 'No RulePack period covers 2099-03-01.',
  })
})

test('fictional scenario validation rejects inherited and nested non-plain objects', () => {
  const inherited = Object.create({ ...SYNTHETIC_RULE_PACK_REGISTRY })
  inherited.schemaVersion = 1
  assert.throws(() => validateFictionalScenarioPack(inherited), (error: unknown) => error instanceof TypeError && error.message.includes('plain object'))
  const pack = {
    schemaVersion: 1, kind: 'fictional-scenario-pack', scenarioId: 'scenario:test', title: 'Test scenario', evidence: 'synthetic-test',
    role: { roleId: 'role:test', label: 'Test role', evidence: 'simulated' }, totalSeats: 3,
    parties: [
      { partyId: 'party:test-1', label: 'Test party 1', seats: 1, evidence: 'simulated' },
      { partyId: 'party:test-2', label: 'Test party 2', seats: 1, evidence: 'simulated' },
      { partyId: 'party:test-3', label: 'Test party 3', seats: 1, evidence: 'simulated' },
    ],
  }
  assert.throws(() => validateFictionalScenarioPack({ ...pack, parties: [Object.create(pack.parties[0]), ...pack.parties.slice(1)] }), (error: unknown) => error instanceof TypeError && error.message.includes('party 0 is invalid'))
})

test('fictional scenario validation rejects sparse fields inherited from polluted Object.prototype', () => {
  const keys = ['schemaVersion', 'kind', 'scenarioId', 'title', 'evidence', 'role', 'totalSeats', 'parties'] as const
  const previous = new Map<string, PropertyDescriptor | undefined>()
  try {
    for (const key of keys) {
      previous.set(key, Object.getOwnPropertyDescriptor(Object.prototype, key))
      Object.defineProperty(Object.prototype, key, { configurable: true, value: key === 'schemaVersion' ? 1 : key === 'kind' ? 'fictional-scenario-pack' : key === 'totalSeats' ? 3 : key === 'parties' ? [] : key === 'role' ? {} : 'inherited' })
    }
    assert.throws(() => validateFictionalScenarioPack({}), (error: unknown) => error instanceof TypeError && error.message === 'ScenarioPack is missing a required field.')
  } finally {
    for (const key of keys) {
      const descriptor = previous.get(key)
      if (descriptor === undefined) delete (Object.prototype as Record<string, unknown>)[key]
      else Object.defineProperty(Object.prototype, key, descriptor)
    }
  }
})

test('rejects duplicate period IDs and duplicate RulePack versions', () => {
  const duplicatePeriod = clone(fixture)
  duplicatePeriod.periods.push({ ...duplicatePeriod.periods[0]! })
  expectValidation('DUPLICATE_PERIOD_ID', duplicatePeriod)

  const duplicateVersion = clone(fixture)
  duplicateVersion.packs.push({ ...duplicateVersion.packs[0]! })
  expectValidation('DUPLICATE_PACK_VERSION', duplicateVersion)
})

test('rejects overlapping available and OPEN periods', () => {
  const overlapping = clone(fixture)
  overlapping.periods.push({
    schemaVersion: 1,
    kind: 'rule-pack-period',
    periodId: 'open:overlap',
    status: 'OPEN',
    validFrom: '2099-01-15',
    validTo: '2099-01-20',
    reason: 'NO_VERIFIED_SOURCE',
    note: 'Overlapping synthetic test period.',
  })
  expectValidation('OVERLAPPING_PERIODS', overlapping)
})

test('requires provenance for RulePack and rule metadata references', () => {
  const missingProvenance = clone(fixture)
  missingProvenance.packs[0]!.sourceIds = ['source:missing']
  expectValidation('MISSING_PROVENANCE', missingProvenance)
})

test('rejects invalid checksum metadata and unsupported schema versions', () => {
  const badChecksum = clone(fixture)
  badChecksum.packs[0]!.checksum.value = 'not-a-sha256'
  expectValidation('INVALID_CHECKSUM', badChecksum)

  const badVersion = clone(fixture)
  badVersion.version = ''
  expectValidation('INVALID_VERSION', badVersion)
})

test('serializes equivalent registries deterministically', () => {
  const first = serializeRulePackRegistry(fixture)
  const reordered = clone(fixture)
  reordered.provenance.reverse()
  reordered.packs[0]!.sourceIds.reverse()
  reordered.packs[0]!.constitutional.sourceIds.reverse()
  reordered.packs[0]!.procedures[0]!.sourceIds.reverse()
  reordered.periods.reverse()
  const second = serializeRulePackRegistry(reordered)

  assert.equal(first, second)
  assert.match(first, /^\{"checksum":\{"algorithm":"sha-256"/)
})

test('committed fixture is explicitly synthetic and carries constitutional/procedural metadata', () => {
  const registry = loadRulePackRegistry(SYNTHETIC_RULE_PACK_REGISTRY)
  const selection = selectRulePack(registry, '2099-01-15')

  assert.equal(selection.status, 'resolved')
  if (selection.status === 'resolved') {
    assert.equal(selection.evidence, 'synthetic-test')
    assert.equal(selection.provenance[0]?.trust, 'test-only')
    assert.equal(selection.rulePack.constitutional.kind, 'constitutional-rule-metadata')
    assert.equal(selection.rulePack.procedures[0]?.kind, 'procedural-rule-metadata')
  }
})
