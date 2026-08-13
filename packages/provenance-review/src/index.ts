export const PROVENANCE_REVIEW_SCHEMA_VERSION = 1 as const

export type ProvenanceReviewSchemaVersion = typeof PROVENANCE_REVIEW_SCHEMA_VERSION
export type ReviewStatus = 'PASS' | 'PARTIAL' | 'OPEN'
export type FindingSeverity = 'error' | 'open'

export type ChecklistCheckId =
  | 'asset-license'
  | 'source-provenance'
  | 'transform-provenance'
  | 'personal-data'
  | 'retention'
  | 'consent'
  | 'legal-review'
  | 'owner-approval'

export type LicenseStatus = 'documented' | 'restricted' | 'pending' | 'test-only'
export type ProvenanceSourceKind = 'provided' | 'generated-test'
export type PrivacyStatus = 'assessed' | 'pending' | 'not-applicable'
export type ConsentStatus = 'documented' | 'pending' | 'not-required-for-synthetic-fixture'
export type LegalReviewStatus = 'reviewed' | 'pending' | 'not-requested'
export type RetentionStatus = 'defined' | 'pending' | 'not-applicable'
export type OwnerApprovalStatus = 'approved' | 'pending' | 'rejected' | 'not-required'

export interface AssetLicenseRecord {
  readonly licenseId: string
  readonly status: LicenseStatus
  readonly holderLabel: string
  readonly terms: string
  readonly evidenceLocator: string
}

export interface SourceProvenanceRecord {
  readonly sourceId: string
  readonly sourceKind: ProvenanceSourceKind
  readonly label: string
  readonly locator: string
  readonly licenseNote: string
}

export interface TransformProvenanceRecord {
  readonly transformId: string
  readonly operation: 'none' | 'crop' | 'resize' | 'color-adjustment' | 'composite'
  readonly description: string
  readonly inputSourceIds: readonly string[]
}

export interface AssetProvenanceRecord {
  readonly sourceIds: readonly string[]
  readonly transforms: readonly TransformProvenanceRecord[]
}

export interface PersonalDataRecord {
  readonly status: PrivacyStatus
  readonly containsPersonalData: boolean
  readonly dataCategories: readonly string[]
  readonly dataSubjectNote: string
}

export interface RetentionRecord {
  readonly status: RetentionStatus
  readonly policyId: string
  readonly period: string
  readonly deletionTrigger: string
}

export interface ConsentRecord {
  readonly status: ConsentStatus
  readonly basisNote: string
}

export interface LegalReviewRecord {
  readonly status: LegalReviewStatus
  readonly reviewerRole: string
  readonly note: string
}

export interface OwnerApprovalRecord {
  readonly approvalId: string
  readonly ownerRole: string
  readonly status: OwnerApprovalStatus
  readonly note?: string
}

export interface PortraitAssetReviewRecord {
  readonly assetId: string
  readonly label: string
  readonly license: AssetLicenseRecord
  readonly provenance: AssetProvenanceRecord
  readonly privacy: PersonalDataRecord
  readonly retention: RetentionRecord
  readonly consent: ConsentRecord
  readonly legalReview: LegalReviewRecord
  readonly ownerApprovals: readonly OwnerApprovalRecord[]
}

export interface ProvenanceReviewChecklist {
  readonly schemaVersion: ProvenanceReviewSchemaVersion
  readonly kind: 'provenance-review-checklist'
  readonly checklistId: string
  readonly sources: readonly SourceProvenanceRecord[]
  readonly assets: readonly PortraitAssetReviewRecord[]
}

export interface ChecklistCheckResult {
  readonly id: ChecklistCheckId
  readonly status: ReviewStatus
  readonly findingCount: number
}

export interface ReviewFinding {
  readonly severity: FindingSeverity
  readonly code: string
  readonly path: string
  readonly message: string
  readonly check: ChecklistCheckId
}

export interface ProvenanceReviewReport {
  readonly schemaVersion: ProvenanceReviewSchemaVersion
  readonly kind: 'provenance-review-report'
  readonly checklistId: string | null
  readonly status: ReviewStatus
  readonly preparationBoundary: 'preparation-not-legal-advice'
  readonly checks: readonly ChecklistCheckResult[]
  readonly findings: readonly ReviewFinding[]
  readonly summary: {
    readonly errors: number
    readonly open: number
  }
}

const CHECKS: readonly ChecklistCheckId[] = [
  'asset-license',
  'source-provenance',
  'transform-provenance',
  'personal-data',
  'retention',
  'consent',
  'legal-review',
  'owner-approval',
]

/**
 * Synthetic fixture only. It demonstrates the shape of preparation records and
 * does not grant a license, establish consent, or constitute legal review.
 */
export const syntheticProvenanceReviewFixture = {
  schemaVersion: 1,
  kind: 'provenance-review-checklist',
  checklistId: 'fixture:portrait-provenance-review',
  sources: [
    {
      sourceId: 'source:synthetic-portrait',
      sourceKind: 'generated-test',
      label: 'Synthetic portrait fixture',
      locator: 'fixture://provenance-review/synthetic-portrait',
      licenseNote: 'Test-only synthetic content; no production usage permission is implied.',
    },
  ],
  assets: [
    {
      assetId: 'asset:synthetic-portrait-01',
      label: 'Synthetic portrait 01',
      license: {
        licenseId: 'license:synthetic-test-only',
        status: 'test-only',
        holderLabel: 'Synthetic fixture owner',
        terms: 'Use only in tests and review preparation.',
        evidenceLocator: 'fixture://provenance-review/license-synthetic-test-only',
      },
      provenance: {
        sourceIds: ['source:synthetic-portrait'],
        transforms: [
          {
            transformId: 'transform:synthetic-portrait-01:identity',
            operation: 'none',
            description: 'No transform; fixture is used as generated.',
            inputSourceIds: ['source:synthetic-portrait'],
          },
        ],
      },
      privacy: {
        status: 'not-applicable',
        containsPersonalData: false,
        dataCategories: [],
        dataSubjectNote: 'Synthetic fixture; no real person or personal-data subject is represented.',
      },
      retention: {
        status: 'defined',
        policyId: 'retention:synthetic-test-teardown',
        period: 'temporary test workspace only',
        deletionTrigger: 'fixture teardown or test completion',
      },
      consent: {
        status: 'not-required-for-synthetic-fixture',
        basisNote: 'Synthetic fixture only; this is not a consent determination for real people.',
      },
      legalReview: {
        status: 'not-requested',
        reviewerRole: 'human legal reviewer',
        note: 'Preparation record pending any human legal review needed for a real asset.',
      },
      ownerApprovals: [
        {
          approvalId: 'approval:synthetic-fixture-not-required',
          ownerRole: 'asset owner',
          status: 'not-required',
          note: 'Synthetic fixture only.',
        },
      ],
    },
  ],
} satisfies ProvenanceReviewChecklist

/**
 * Produces a deterministic preparation report. It records missing evidence and
 * unresolved human decisions; it does not decide whether an asset is lawful.
 */
export function createProvenanceReviewReport(input: unknown): ProvenanceReviewReport {
  const findings: ReviewFinding[] = []
  const root = asRecord(input)
  const checklistId = readOptionalText(root?.checklistId)

  if (root === null || root.schemaVersion !== PROVENANCE_REVIEW_SCHEMA_VERSION || root.kind !== 'provenance-review-checklist') {
    findings.push({
      severity: 'error',
      code: 'INVALID_CHECKLIST_SHAPE',
      path: '$',
      message: 'Expected provenance-review-checklist schema version 1.',
      check: 'asset-license',
    })
  }

  const sources = readSources(root?.sources, findings)
  const sourceIds = new Set(sources.map((source) => source.sourceId))
  const assets = readArray(root?.assets)
  if (assets.length === 0) {
    findings.push({
      severity: 'error',
      code: 'MISSING_ASSETS',
      path: '$.assets',
      message: 'At least one asset review record is required.',
      check: 'asset-license',
    })
  }

  assets.forEach((asset, index) => {
    inspectAsset(asset, `$.assets[${index}]`, sourceIds, findings)
  })

  const checks = CHECKS.map((id) => {
    const checkFindings = findings.filter((finding) => finding.check === id)
    return {
      id,
      status: statusForFindings(checkFindings),
      findingCount: checkFindings.length,
    }
  })
  const errors = findings.filter((finding) => finding.severity === 'error').length
  const open = findings.filter((finding) => finding.severity === 'open').length
  const status: ReviewStatus = errors > 0 ? 'PARTIAL' : open > 0 ? 'OPEN' : 'PASS'

  return {
    schemaVersion: PROVENANCE_REVIEW_SCHEMA_VERSION,
    kind: 'provenance-review-report',
    checklistId,
    status,
    preparationBoundary: 'preparation-not-legal-advice',
    checks,
    findings,
    summary: { errors, open },
  }
}

function inspectAsset(
  value: unknown,
  path: string,
  sourceIds: ReadonlySet<string>,
  findings: ReviewFinding[],
): void {
  const asset = asRecord(value)
  if (asset === null) {
    addError(findings, 'INVALID_ASSET_RECORD', path, 'Asset review record must be an object.', 'asset-license')
    return
  }

  inspectRequiredRecord(asset.license, `${path}.license`, 'license', findings, 'asset-license')
  const license = asRecord(asset.license)
  if (license !== null) {
    inspectStatus(license.status, `${path}.license.status`, ['documented', 'restricted', 'pending', 'test-only'], 'MISSING_LICENSE_STATUS', 'INVALID_LICENSE_STATUS', 'asset-license', findings)
    inspectRequiredText(license.licenseId, `${path}.license.licenseId`, 'MISSING_LICENSE_ID', 'asset-license', findings)
    inspectRequiredText(license.evidenceLocator, `${path}.license.evidenceLocator`, 'MISSING_LICENSE_EVIDENCE', 'asset-license', findings)
    if (license.status === 'pending') addOpen(findings, 'LICENSE_STATUS_OPEN', `${path}.license.status`, 'License evidence remains pending owner confirmation.', 'asset-license')
  }

  inspectRequiredRecord(asset.provenance, `${path}.provenance`, 'source and transform provenance', findings, 'source-provenance')
  const provenance = asRecord(asset.provenance)
  if (provenance === null) {
    addError(findings, 'MISSING_SOURCE_PROVENANCE', `${path}.provenance`, 'Source and transform provenance is required.', 'source-provenance')
  } else {
    const referencedSources = readArray(provenance.sourceIds)
    if (referencedSources.length === 0) {
      addError(findings, 'MISSING_SOURCE_PROVENANCE', `${path}.provenance.sourceIds`, 'At least one source provenance reference is required.', 'source-provenance')
    }
    referencedSources.forEach((sourceId, sourceIndex) => {
      if (typeof sourceId !== 'string' || sourceId.length === 0 || !sourceIds.has(sourceId)) {
        addError(findings, 'UNRESOLVED_SOURCE_REFERENCE', `${path}.provenance.sourceIds[${sourceIndex}]`, 'Every asset source reference must resolve to a checklist source.', 'source-provenance')
      }
    })
    if (!Array.isArray(provenance.transforms)) {
      addError(findings, 'MISSING_TRANSFORM_PROVENANCE', `${path}.provenance.transforms`, 'Transform provenance must be recorded, including an explicit no-transform record.', 'transform-provenance')
    }
  }

  inspectRequiredRecord(asset.privacy, `${path}.privacy`, 'privacy assessment', findings, 'personal-data')
  const privacy = asRecord(asset.privacy)
  if (privacy === null) {
    addError(findings, 'MISSING_PRIVACY_STATUS', `${path}.privacy`, 'Privacy status and personal-data fields are required.', 'personal-data')
  } else {
    inspectStatus(privacy.status, `${path}.privacy.status`, ['assessed', 'pending', 'not-applicable'], 'MISSING_PRIVACY_STATUS', 'INVALID_PRIVACY_STATUS', 'personal-data', findings)
    if (typeof privacy.containsPersonalData !== 'boolean') addError(findings, 'MISSING_PERSONAL_DATA_FLAG', `${path}.privacy.containsPersonalData`, 'containsPersonalData must be explicit.', 'personal-data')
    if (!Array.isArray(privacy.dataCategories)) addError(findings, 'MISSING_PERSONAL_DATA_CATEGORIES', `${path}.privacy.dataCategories`, 'Personal-data categories must be explicit.', 'personal-data')
    if (privacy.status === 'pending') addOpen(findings, 'PRIVACY_STATUS_OPEN', `${path}.privacy.status`, 'Privacy assessment remains pending human review.', 'personal-data')
  }

  inspectRequiredRecord(asset.retention, `${path}.retention`, 'retention record', findings, 'retention')
  const retention = asRecord(asset.retention)
  if (retention !== null) {
    inspectStatus(retention.status, `${path}.retention.status`, ['defined', 'pending', 'not-applicable'], 'MISSING_RETENTION_STATUS', 'INVALID_RETENTION_STATUS', 'retention', findings)
    inspectRequiredText(retention.policyId, `${path}.retention.policyId`, 'MISSING_RETENTION_POLICY', 'retention', findings)
    if (retention.status === 'pending') addOpen(findings, 'RETENTION_STATUS_OPEN', `${path}.retention.status`, 'Retention decision remains pending.', 'retention')
  }

  inspectRequiredRecord(asset.consent, `${path}.consent`, 'consent record', findings, 'consent')
  const consent = asRecord(asset.consent)
  if (consent !== null) {
    inspectStatus(consent.status, `${path}.consent.status`, ['documented', 'pending', 'not-required-for-synthetic-fixture'], 'MISSING_CONSENT_STATUS', 'INVALID_CONSENT_STATUS', 'consent', findings)
    if (consent.status === 'pending') addOpen(findings, 'CONSENT_STATUS_OPEN', `${path}.consent.status`, 'Consent status remains unresolved.', 'consent')
  }

  inspectRequiredRecord(asset.legalReview, `${path}.legalReview`, 'legal review record', findings, 'legal-review')
  const legalReview = asRecord(asset.legalReview)
  if (legalReview !== null) {
    inspectStatus(legalReview.status, `${path}.legalReview.status`, ['reviewed', 'pending', 'not-requested'], 'MISSING_LEGAL_REVIEW_STATUS', 'INVALID_LEGAL_REVIEW_STATUS', 'legal-review', findings)
    if (legalReview.status === 'pending') addOpen(findings, 'LEGAL_REVIEW_STATUS_OPEN', `${path}.legalReview.status`, 'Human legal review remains unresolved.', 'legal-review')
  }

  if (!Array.isArray(asset.ownerApprovals)) {
    addError(findings, 'MISSING_OWNER_APPROVALS', `${path}.ownerApprovals`, 'Owner approval records are required.', 'owner-approval')
  }
  const approvals = readArray(asset.ownerApprovals)
  if (approvals.length === 0) {
    addOpen(findings, 'OWNER_APPROVAL_OPEN', `${path}.ownerApprovals`, 'No owner approval resolution is recorded.', 'owner-approval')
  }
  approvals.forEach((approval, approvalIndex) => {
    const record = asRecord(approval)
    if (record === null) {
      addError(findings, 'INVALID_OWNER_APPROVAL', `${path}.ownerApprovals[${approvalIndex}]`, 'Owner approval must be an object.', 'owner-approval')
      return
    }
    inspectStatus(record.status, `${path}.ownerApprovals[${approvalIndex}].status`, ['approved', 'pending', 'rejected', 'not-required'], 'MISSING_OWNER_APPROVAL_STATUS', 'INVALID_OWNER_APPROVAL_STATUS', 'owner-approval', findings)
    if (record.status === 'pending' || record.status === 'rejected') {
      addOpen(findings, 'OWNER_APPROVAL_OPEN', `${path}.ownerApprovals[${approvalIndex}].status`, 'Owner approval is unresolved.', 'owner-approval')
    }
  })
}

function readSources(value: unknown, findings: ReviewFinding[]): SourceProvenanceRecord[] {
  const records = readArray(value)
  if (records.length === 0) {
    addError(findings, 'MISSING_SOURCE_RECORDS', '$.sources', 'At least one source provenance record is required.', 'source-provenance')
  }
  const ids = new Set<string>()
  const sources: SourceProvenanceRecord[] = []
  records.forEach((value, index) => {
    const path = `$.sources[${index}]`
    const record = asRecord(value)
    if (record === null) {
      addError(findings, 'INVALID_SOURCE_RECORD', path, 'Source provenance record must be an object.', 'source-provenance')
      return
    }
    const sourceId = readOptionalText(record.sourceId)
    if (sourceId === null) {
      addError(findings, 'MISSING_SOURCE_ID', `${path}.sourceId`, 'Source ID is required.', 'source-provenance')
      return
    }
    if (ids.has(sourceId)) addError(findings, 'DUPLICATE_SOURCE_ID', `${path}.sourceId`, 'Source IDs must be unique.', 'source-provenance')
    ids.add(sourceId)
    if (record.sourceKind !== 'provided' && record.sourceKind !== 'generated-test') {
      addError(findings, 'INVALID_SOURCE_KIND', `${path}.sourceKind`, 'Source kind must be explicit.', 'source-provenance')
    }
    if (record.sourceKind === 'generated-test' && (typeof record.locator !== 'string' || !record.locator.startsWith('fixture://'))) {
      addError(findings, 'INVALID_SYNTHETIC_SOURCE', path, 'Synthetic sources require a fixture:// locator.', 'source-provenance')
    }
    sources.push({
      sourceId,
      sourceKind: record.sourceKind === 'generated-test' ? 'generated-test' : 'provided',
      label: readOptionalText(record.label) ?? '',
      locator: readOptionalText(record.locator) ?? '',
      licenseNote: readOptionalText(record.licenseNote) ?? '',
    })
  })
  return sources
}

function inspectRequiredRecord(
  value: unknown,
  path: string,
  label: string,
  findings: ReviewFinding[],
  check: ChecklistCheckId,
): void {
  if (asRecord(value) === null) addError(findings, `MISSING_${check.toUpperCase().replaceAll('-', '_')}`, path, `${label} is required.`, check)
}

function inspectRequiredText(
  value: unknown,
  path: string,
  code: string,
  check: ChecklistCheckId,
  findings: ReviewFinding[],
): void {
  if (readOptionalText(value) === null) addError(findings, code, path, 'A non-empty text value is required.', check)
}

function inspectStatus(
  value: unknown,
  path: string,
  allowed: readonly string[],
  missingCode: string,
  invalidCode: string,
  check: ChecklistCheckId,
  findings: ReviewFinding[],
): void {
  if (value === undefined) {
    addError(findings, missingCode, path, 'A review status is required.', check)
  } else if (typeof value !== 'string' || !allowed.includes(value)) {
    addError(findings, invalidCode, path, `Expected one of: ${allowed.join(', ')}.`, check)
  }
}

function statusForFindings(findings: readonly ReviewFinding[]): ReviewStatus {
  if (findings.some((finding) => finding.severity === 'error')) return 'PARTIAL'
  if (findings.some((finding) => finding.severity === 'open')) return 'OPEN'
  return 'PASS'
}

function addError(findings: ReviewFinding[], code: string, path: string, message: string, check: ChecklistCheckId): void {
  findings.push({ severity: 'error', code, path, message, check })
}

function addOpen(findings: ReviewFinding[], code: string, path: string, message: string, check: ChecklistCheckId): void {
  findings.push({ severity: 'open', code, path, message, check })
}

function asRecord(value: unknown): Record<string, unknown> | null {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return null
  if (Object.getPrototypeOf(value) !== Object.prototype && Object.getPrototypeOf(value) !== null) return null
  return value as Record<string, unknown>
}

function readArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : []
}

function readOptionalText(value: unknown): string | null {
  return typeof value === 'string' && value.length > 0 ? value : null
}
