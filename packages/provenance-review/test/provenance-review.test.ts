import assert from 'node:assert/strict'
import test from 'node:test'

import {
  createProvenanceReviewReport,
  syntheticProvenanceReviewFixture,
} from '../src/index.ts'

function cloneFixture(): Record<string, unknown> {
  return JSON.parse(JSON.stringify(syntheticProvenanceReviewFixture)) as Record<string, unknown>
}

function firstAsset(input: Record<string, unknown>): Record<string, unknown> {
  const assets = input.assets as Record<string, unknown>[]
  return assets[0]!
}

function findingCodes(report: ReturnType<typeof createProvenanceReviewReport>): string[] {
  return report.findings.map((finding) => finding.code)
}

test('returns PASS when the synthetic fixture has complete preparation records', () => {
  const report = createProvenanceReviewReport(syntheticProvenanceReviewFixture)

  assert.equal(report.status, 'PASS')
  assert.deepEqual(report.summary, { errors: 0, open: 0 })
  assert.equal(report.findings.length, 0)
})

test('returns PARTIAL when an asset license status is missing', () => {
  const input = cloneFixture()
  const license = firstAsset(input).license as Record<string, unknown>
  delete license.status

  const report = createProvenanceReviewReport(input)

  assert.equal(report.status, 'PARTIAL')
  assert.equal(findingCodes(report).includes('MISSING_LICENSE_STATUS'), true)
})

test('returns PARTIAL when source provenance is missing', () => {
  const input = cloneFixture()
  const asset = firstAsset(input)
  delete asset.provenance

  const report = createProvenanceReviewReport(input)

  assert.equal(report.status, 'PARTIAL')
  assert.equal(findingCodes(report).includes('MISSING_SOURCE_PROVENANCE'), true)
})

test('returns PARTIAL when privacy status is missing', () => {
  const input = cloneFixture()
  const privacy = firstAsset(input).privacy as Record<string, unknown>
  delete privacy.status

  const report = createProvenanceReviewReport(input)

  assert.equal(report.status, 'PARTIAL')
  assert.equal(findingCodes(report).includes('MISSING_PRIVACY_STATUS'), true)
})

test('returns OPEN for unresolved owner approval without treating it as a legal conclusion', () => {
  const input = cloneFixture()
  firstAsset(input).ownerApprovals = [{
    approvalId: 'approval:synthetic-owner',
    ownerRole: 'content-owner',
    status: 'pending',
  }]

  const report = createProvenanceReviewReport(input)

  assert.equal(report.status, 'OPEN')
  assert.equal(findingCodes(report).includes('OWNER_APPROVAL_OPEN'), true)
  assert.equal(report.summary.open, 1)
})

test('uses PARTIAL precedence when incomplete evidence and owner approval are both present', () => {
  const input = cloneFixture()
  const license = firstAsset(input).license as Record<string, unknown>
  delete license.status
  firstAsset(input).ownerApprovals = [{
    approvalId: 'approval:synthetic-owner',
    ownerRole: 'content-owner',
    status: 'pending',
  }]

  const report = createProvenanceReviewReport(input)

  assert.equal(report.status, 'PARTIAL')
  assert.equal(report.summary.open, 1)
  assert.equal(report.summary.errors, 1)
})
