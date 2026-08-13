import assert from 'node:assert/strict'
import test from 'node:test'

import {
  validateNormalizedFacts,
  type ValidationReport,
} from '../src/index.ts'
import { cloneTestPack } from './fixtures.ts'

function codes(report: ValidationReport): string[] {
  return report.findings.map((finding) => finding.code)
}

test('reports PASS for a complete generated/test fixture', () => {
  const report = validateNormalizedFacts(cloneTestPack())

  assert.equal(report.status, 'PASS')
  assert.deepEqual(report.summary, { errors: 0, warnings: 0, open: 0 })
  assert.ok(report.checks.some((check) => check.name === 'mandate-totals' && check.status === 'PASS'))
})

test('reports an invalid interval and does not count it as a valid mandate', () => {
  const pack = cloneTestPack()
  pack.mandates[0]!.interval = { start: '2022-01-01', end: '2021-01-01' }

  const report = validateNormalizedFacts(pack)

  assert.equal(report.status, 'PARTIAL')
  assert.ok(codes(report).includes('INVALID_INTERVAL'))
  assert.ok(codes(report).includes('MANDATE_TOTAL_MISMATCH'))
})

test('reports mandate totals that disagree with both per-identity and declared totals', () => {
  const pack = cloneTestPack()
  pack.mandateTotals[0]!.total = 1
  pack.declaredMandateTotal = 1

  const report = validateNormalizedFacts(pack)

  assert.equal(report.status, 'PARTIAL')
  assert.equal(codes(report).filter((code) => code === 'MANDATE_TOTAL_MISMATCH').length, 2)
})

test('reports missing source references and duplicate source IDs', () => {
  const pack = cloneTestPack()
  pack.sources.push({ ...pack.sources[0]!, sourceId: pack.sources[0]!.sourceId })
  pack.mandates[0]!.sourceIds = ['source:missing']

  const report = validateNormalizedFacts(pack)

  assert.equal(report.status, 'PARTIAL')
  assert.ok(codes(report).includes('DUPLICATE_SOURCE_ID'))
  assert.ok(codes(report).includes('MISSING_SOURCE_REFERENCE'))
})

test('reports confidence and trust policy violations', () => {
  const pack = cloneTestPack()
  pack.identities[0]!.confidence = 'high'
  pack.mandates[0]!.confidence = 'high'

  const report = validateNormalizedFacts(pack)

  assert.equal(report.status, 'PARTIAL')
  assert.ok(codes(report).includes('CONFIDENCE_TRUST_MISMATCH'))
})

test('reports duplicate identities by ID and normalized canonical name', () => {
  const pack = cloneTestPack()
  pack.identities.push({
    ...pack.identities[0]!,
    identityId: 'identity:test-person-copy',
    canonicalName: ' generated   test person ',
  })

  const report = validateNormalizedFacts(pack)

  assert.equal(report.status, 'PARTIAL')
  assert.ok(codes(report).includes('DUPLICATE_IDENTITY'))
})

test('reports OPEN when a cross-pack reference cannot be resolved without context', () => {
  const pack = cloneTestPack()
  pack.crossPackReferences.push({
    referenceId: 'xref:test-open',
    targetPackId: 'pack:external',
    targetIdentityId: 'identity:external-person',
    relation: 'same-person',
  })

  const report = validateNormalizedFacts(pack)

  assert.equal(report.status, 'OPEN')
  assert.ok(codes(report).includes('CROSS_PACK_REFERENCE_OPEN'))
})

test('resolves cross-pack references against supplied packs', () => {
  const pack = cloneTestPack()
  pack.crossPackReferences.push({
    referenceId: 'xref:test-resolved',
    targetPackId: 'pack:external',
    targetIdentityId: 'identity:external-person',
    relation: 'same-person',
  })
  const external = cloneTestPack()
  external.packId = 'pack:external'
  external.identities[0]!.identityId = 'identity:external-person'

  const report = validateNormalizedFacts(pack, { knownPacks: [external] })

  assert.equal(report.status, 'PASS')
  assert.equal(report.findings.length, 0)
})

test('rejects non-JSON-safe normalized facts as an input finding', () => {
  const pack = cloneTestPack() as unknown as { [key: string]: unknown }
  pack.nonJsonSafe = () => 'not JSON'

  const report = validateNormalizedFacts(pack)

  assert.equal(report.status, 'PARTIAL')
  assert.ok(codes(report).includes('NON_JSON_SAFE_INPUT'))
})
