import assert from 'node:assert/strict'
import test from 'node:test'

import {
  buildBalanceReviewReport,
  createSyntheticBalanceReviewFixture,
  type BalanceReviewEvaluation,
} from '../src/index.ts'

function closeSyntheticGates(input: BalanceReviewEvaluation): BalanceReviewEvaluation {
  return {
    ...input,
    expertSignOffs: input.expertSignOffs.map((signOff) => ({
      ...signOff,
      reviewerId: `placeholder:${signOff.signOffId}`,
      status: 'SIGNED',
    })),
    saveMigrationRehearsal: {
      ...input.saveMigrationRehearsal,
      overallStatus: 'PASS',
      checklist: input.saveMigrationRehearsal.checklist.map((item) => ({ ...item, status: 'PASS' })),
    },
    approvals: input.approvals.map((approval) => ({
      ...approval,
      approverId: `placeholder:${approval.approvalId}`,
      status: 'APPROVED',
    })),
  }
}

test('builds the same deterministic report regardless of fixture array order', () => {
  const fixture = createSyntheticBalanceReviewFixture()
  const reordered: BalanceReviewEvaluation = {
    ...fixture,
    scoreAxes: fixture.scoreAxes.map((axis) => ({ ...axis, evidenceRefs: [...axis.evidenceRefs].reverse() })).reverse(),
    replayFixtureRefs: [...fixture.replayFixtureRefs].reverse(),
    balanceObservations: fixture.balanceObservations.map((observation) => ({
      ...observation,
      evidenceRefs: [...observation.evidenceRefs].reverse(),
    })).reverse(),
    expertSignOffs: [...fixture.expertSignOffs].reverse(),
    approvals: [...fixture.approvals].reverse(),
    saveMigrationRehearsal: {
      ...fixture.saveMigrationRehearsal,
      checklist: [...fixture.saveMigrationRehearsal.checklist].reverse(),
    },
  }

  const first = buildBalanceReviewReport(fixture)
  const second = buildBalanceReviewReport(reordered)

  assert.deepEqual(first, second)
  assert.equal(first.status, 'OPEN')
  assert.equal(first.evidence.fixtureTrust, 'synthetic-test')
  assert.equal(first.evidence.expertReviewClaim, false)
  assert.deepEqual(first.scenario.scoreAxes.map((axis) => axis.axisId), [
    'agency',
    'challenge',
    'fairness',
    'pacing',
  ])
})

test('reports a missing reviewer as OPEN instead of treating a sign-off as complete', () => {
  const fixture = closeSyntheticGates(createSyntheticBalanceReviewFixture())
  fixture.expertSignOffs = fixture.expertSignOffs.map((signOff, index) =>
    index === 0 ? { ...signOff, reviewerId: null } : signOff,
  )

  const report = buildBalanceReviewReport(fixture)

  assert.equal(report.status, 'OPEN')
  assert.ok(report.findings.some((finding) => finding.code === 'MISSING_REVIEWER'))
  assert.equal(report.checks.find((check) => check.name === 'expert-sign-offs')?.status, 'OPEN')
})

test('reports a failed save migration rehearsal as PARTIAL with an explicit failure code', () => {
  const fixture = closeSyntheticGates(createSyntheticBalanceReviewFixture())
  fixture.saveMigrationRehearsal = {
    ...fixture.saveMigrationRehearsal,
    overallStatus: 'FAIL',
    checklist: fixture.saveMigrationRehearsal.checklist.map((item, index) =>
      index === 1 ? { ...item, status: 'FAIL', evidence: 'synthetic failure injection' } : item,
    ),
  }

  const report = buildBalanceReviewReport(fixture)

  assert.equal(report.status, 'PARTIAL')
  assert.ok(report.findings.some((finding) => finding.code === 'SAVE_MIGRATION_REHEARSAL_FAILED'))
  assert.equal(report.checks.find((check) => check.name === 'save-migration-rehearsal')?.status, 'PARTIAL')
})

test('exposes PASS, PARTIAL, and OPEN as explicit report statuses', () => {
  const openReport = buildBalanceReviewReport(createSyntheticBalanceReviewFixture())
  const passReport = buildBalanceReviewReport(closeSyntheticGates(createSyntheticBalanceReviewFixture()))
  const partialFixture = closeSyntheticGates(createSyntheticBalanceReviewFixture())
  partialFixture.saveMigrationRehearsal = {
    ...partialFixture.saveMigrationRehearsal,
    overallStatus: 'FAIL',
    checklist: partialFixture.saveMigrationRehearsal.checklist.map((item) =>
      item.itemId === 'idempotent-rerun' ? { ...item, status: 'FAIL' } : item,
    ),
  }
  const partialReport = buildBalanceReviewReport(partialFixture)

  assert.equal(openReport.status, 'OPEN')
  assert.equal(passReport.status, 'PASS')
  assert.equal(partialReport.status, 'PARTIAL')
})
