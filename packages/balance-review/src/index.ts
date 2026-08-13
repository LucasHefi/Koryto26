export const BALANCE_REVIEW_SCHEMA_VERSION = 1 as const

export type BalanceReviewStatus = 'PASS' | 'PARTIAL' | 'OPEN'
export type FixtureTrust = 'synthetic-test'
export type ScoreAxisId = 'agency' | 'challenge' | 'fairness' | 'pacing'
export type ObservationSeverity = 'info' | 'watch' | 'blocker'
export type SignOffStatus = 'SIGNED' | 'OPEN'
export type ApprovalStatus = 'APPROVED' | 'OPEN'
export type MigrationChecklistStatus = 'PASS' | 'FAIL' | 'OPEN'
export type ReviewFindingSeverity = 'warning' | 'error' | 'open'

export interface ScoreAxis {
  axisId: ScoreAxisId
  label: string
  score: number
  scaleMax: 100
  weight: number
  rationale: string
  evidenceRefs: string[]
}

export interface ReplayFixtureRef {
  fixtureId: string
  scenarioId: string
  seed: number
  commandHash: string
  locator: string
  expectedOutcome: string
  trust: FixtureTrust
}

export interface BalanceObservation {
  observationId: string
  category: 'difficulty' | 'economy' | 'pacing' | 'clarity'
  severity: ObservationSeverity
  note: string
  evidenceRefs: string[]
}

export interface ExpertSignOffRecord {
  signOffId: string
  reviewerRole: string
  reviewerId: string | null
  scope: string
  status: SignOffStatus
  statement: string
  signedAt?: string
}

export interface SaveMigrationChecklistItem {
  itemId: string
  description: string
  status: MigrationChecklistStatus
  evidence: string
}

export interface SaveMigrationRehearsal {
  rehearsalId: string
  fromSchemaVersion: number
  toSchemaVersion: number
  sourceSaveFixture: string
  checklist: SaveMigrationChecklistItem[]
  overallStatus: Exclude<MigrationChecklistStatus, 'FAIL'> | 'FAIL'
  notes: string
}

export interface ApprovalRecord {
  approvalId: string
  gate: 'balance-review' | 'save-migration' | 'release'
  approverId: string | null
  status: ApprovalStatus
  rationale: string
}

export interface BalanceReviewEvaluation {
  scenarioId: string
  scenarioTitle: string
  scoreAxes: ScoreAxis[]
  replayFixtureRefs: ReplayFixtureRef[]
  balanceObservations: BalanceObservation[]
  expertSignOffs: ExpertSignOffRecord[]
  saveMigrationRehearsal: SaveMigrationRehearsal
  approvals: ApprovalRecord[]
  evidence: {
    fixtureTrust: FixtureTrust
    sourceBoundary: 'package-local'
  }
}

export type ReviewCheckName =
  | 'score-axes'
  | 'replay-fixtures'
  | 'balance-observations'
  | 'expert-sign-offs'
  | 'save-migration-rehearsal'
  | 'approvals'

export interface ReviewCheck {
  name: ReviewCheckName
  status: BalanceReviewStatus
  findingCount: number
}

export interface ReviewFinding {
  severity: ReviewFindingSeverity
  code: string
  path: string
  message: string
  check: ReviewCheckName
}

export interface BalanceReviewReport {
  schemaVersion: typeof BALANCE_REVIEW_SCHEMA_VERSION
  kind: 'balance-review-report'
  status: BalanceReviewStatus
  scenario: {
    scenarioId: string
    title: string
    scoreAxes: ScoreAxis[]
    replayFixtureRefs: ReplayFixtureRef[]
    balanceObservations: BalanceObservation[]
  }
  expertSignOffs: ExpertSignOffRecord[]
  saveMigrationRehearsal: SaveMigrationRehearsal
  approvals: ApprovalRecord[]
  checks: ReviewCheck[]
  findings: ReviewFinding[]
  summary: {
    errors: number
    warnings: number
    open: number
  }
  evidence: {
    fixtureTrust: FixtureTrust
    sourceBoundary: 'package-local'
    expertReviewClaim: false
  }
}

const SCORE_AXIS_ORDER: readonly ScoreAxisId[] = ['agency', 'challenge', 'fairness', 'pacing']
const CHECK_ORDER: readonly ReviewCheckName[] = [
  'score-axes',
  'replay-fixtures',
  'balance-observations',
  'expert-sign-offs',
  'save-migration-rehearsal',
  'approvals',
]

function compareLexical(left: string, right: string): number {
  if (left < right) return -1
  if (left > right) return 1
  return 0
}

function stableCopy<T>(values: T[], key: keyof T): T[] {
  return [...values].sort((left, right) => compareLexical(String(left[key]), String(right[key])))
}

function stableEvidenceRefs<T extends { evidenceRefs: string[] }>(value: T): T {
  return { ...value, evidenceRefs: [...value.evidenceRefs].sort(compareLexical) }
}

function statusForFindings(findings: ReviewFinding[]): BalanceReviewStatus {
  if (findings.some((finding) => finding.severity === 'open')) return 'OPEN'
  if (findings.some((finding) => finding.severity === 'error')) return 'PARTIAL'
  return 'PASS'
}

function addFinding(
  findings: ReviewFinding[],
  check: ReviewCheckName,
  severity: ReviewFindingSeverity,
  code: string,
  path: string,
  message: string,
): void {
  findings.push({ check, severity, code, path, message })
}

export function buildBalanceReviewReport(input: BalanceReviewEvaluation): BalanceReviewReport {
  const scoreAxes = stableCopy(input.scoreAxes, 'axisId').map(stableEvidenceRefs).sort(
    (left, right) => SCORE_AXIS_ORDER.indexOf(left.axisId) - SCORE_AXIS_ORDER.indexOf(right.axisId),
  )
  const replayFixtureRefs = stableCopy(input.replayFixtureRefs, 'fixtureId')
  const balanceObservations = stableCopy(input.balanceObservations, 'observationId').map(stableEvidenceRefs)
  const expertSignOffs = stableCopy(input.expertSignOffs, 'signOffId')
  const approvals = stableCopy(input.approvals, 'approvalId')
  const saveMigrationRehearsal: SaveMigrationRehearsal = {
    ...input.saveMigrationRehearsal,
    checklist: stableCopy(input.saveMigrationRehearsal.checklist, 'itemId'),
  }
  const findings: ReviewFinding[] = []

  const scoreFindings: ReviewFinding[] = []
  if (scoreAxes.length === 0) {
    addFinding(scoreFindings, 'score-axes', 'error', 'NO_SCORE_AXES', '$.scoreAxes', 'At least one score axis is required.')
  }
  for (const [index, axis] of scoreAxes.entries()) {
    if (!Number.isFinite(axis.score) || axis.score < 0 || axis.score > axis.scaleMax) {
      addFinding(scoreFindings, 'score-axes', 'error', 'SCORE_OUT_OF_RANGE', `$.scoreAxes[${index}].score`, `Score for ${axis.axisId} must be between 0 and ${axis.scaleMax}.`)
    }
  }
  findings.push(...scoreFindings)

  const replayFindings: ReviewFinding[] = []
  if (replayFixtureRefs.length === 0) {
    addFinding(replayFindings, 'replay-fixtures', 'error', 'NO_REPLAY_FIXTURES', '$.replayFixtureRefs', 'At least one replay fixture reference is required.')
  }
  replayFixtureRefs.forEach((fixture, index) => {
    if (fixture.trust !== 'synthetic-test' || !fixture.locator.startsWith('fixture://')) {
      addFinding(replayFindings, 'replay-fixtures', 'error', 'NON_SYNTHETIC_FIXTURE', `$.replayFixtureRefs[${index}]`, 'Replay references must remain explicit synthetic fixture references.')
    }
  })
  findings.push(...replayFindings)

  const observationFindings: ReviewFinding[] = []
  balanceObservations.forEach((observation, index) => {
    if (observation.severity === 'blocker') {
      addFinding(observationFindings, 'balance-observations', 'error', 'BALANCE_BLOCKER_OBSERVED', `$.balanceObservations[${index}]`, observation.note)
    }
  })
  findings.push(...observationFindings)

  const signOffFindings: ReviewFinding[] = []
  expertSignOffs.forEach((signOff, index) => {
    if (signOff.reviewerId === null) {
      addFinding(signOffFindings, 'expert-sign-offs', 'open', 'MISSING_REVIEWER', `$.expertSignOffs[${index}].reviewerId`, `No reviewer is assigned for ${signOff.scope}.`)
    } else if (signOff.status !== 'SIGNED') {
      addFinding(signOffFindings, 'expert-sign-offs', 'open', 'SIGN_OFF_OPEN', `$.expertSignOffs[${index}].status`, `Sign-off ${signOff.signOffId} is not complete.`)
    }
  })
  findings.push(...signOffFindings)

  const migrationFindings: ReviewFinding[] = []
  saveMigrationRehearsal.checklist.forEach((item, index) => {
    if (item.status === 'FAIL') {
      addFinding(migrationFindings, 'save-migration-rehearsal', 'error', 'SAVE_MIGRATION_REHEARSAL_FAILED', `$.saveMigrationRehearsal.checklist[${index}]`, item.evidence)
    } else if (item.status === 'OPEN') {
      addFinding(migrationFindings, 'save-migration-rehearsal', 'open', 'SAVE_MIGRATION_REHEARSAL_OPEN', `$.saveMigrationRehearsal.checklist[${index}]`, item.description)
    }
  })
  if (saveMigrationRehearsal.overallStatus === 'FAIL' && migrationFindings.every((finding) => finding.code !== 'SAVE_MIGRATION_REHEARSAL_FAILED')) {
    addFinding(migrationFindings, 'save-migration-rehearsal', 'error', 'SAVE_MIGRATION_REHEARSAL_FAILED', '$.saveMigrationRehearsal.overallStatus', 'The save migration rehearsal is marked FAIL.')
  }
  findings.push(...migrationFindings)

  const approvalFindings: ReviewFinding[] = []
  approvals.forEach((approval, index) => {
    if (approval.approverId === null) {
      addFinding(approvalFindings, 'approvals', 'open', 'MISSING_APPROVER', `$.approvals[${index}].approverId`, `Approval ${approval.approvalId} has no named approver.`)
    } else if (approval.status !== 'APPROVED') {
      addFinding(approvalFindings, 'approvals', 'open', 'APPROVAL_OPEN', `$.approvals[${index}].status`, `Approval ${approval.approvalId} is OPEN.`)
    }
  })
  findings.push(...approvalFindings)

  const findingsByCheck = new Map<ReviewCheckName, ReviewFinding[]>()
  for (const check of CHECK_ORDER) findingsByCheck.set(check, [])
  for (const finding of findings) findingsByCheck.get(finding.check)?.push(finding)
  const checks = CHECK_ORDER.map((name) => {
    const checkFindings = findingsByCheck.get(name) ?? []
    return { name, status: statusForFindings(checkFindings), findingCount: checkFindings.length }
  })
  findings.sort((left, right) => {
    const checkOrder = CHECK_ORDER.indexOf(left.check) - CHECK_ORDER.indexOf(right.check)
    return checkOrder || compareLexical(left.path, right.path) || compareLexical(left.code, right.code)
  })

  const status = statusForFindings(findings)
  return {
    schemaVersion: BALANCE_REVIEW_SCHEMA_VERSION,
    kind: 'balance-review-report',
    status,
    scenario: {
      scenarioId: input.scenarioId,
      title: input.scenarioTitle,
      scoreAxes,
      replayFixtureRefs,
      balanceObservations,
    },
    expertSignOffs,
    saveMigrationRehearsal,
    approvals,
    checks,
    findings,
    summary: {
      errors: findings.filter((finding) => finding.severity === 'error').length,
      warnings: findings.filter((finding) => finding.severity === 'warning').length,
      open: findings.filter((finding) => finding.severity === 'open').length,
    },
    evidence: {
      fixtureTrust: input.evidence.fixtureTrust,
      sourceBoundary: input.evidence.sourceBoundary,
      expertReviewClaim: false,
    },
  }
}

export { createSyntheticBalanceReviewFixture } from './fixture.ts'
