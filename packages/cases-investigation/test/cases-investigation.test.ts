import assert from 'node:assert/strict'
import test from 'node:test'

import {
  appendEvidence,
  createCaseState,
  discloseEvidence,
  publicEvidenceAt,
  redactExpiredEvidence,
  transitionArticle,
  transitionCase,
  transitionCourt,
  transitionInvestigation,
  transitionLead,
  transitionLegalStatus,
  type CaseState,
  type EvidenceItem,
  type ProvenanceRecord,
} from '../src/index.ts'

const provenance: ProvenanceRecord = {
  provenanceId: 'source:fixture',
  sourceKind: 'generated-test',
  locator: 'fixture://cases-investigation/basic',
  label: 'Simulated fixture source',
  acquiredAt: '2026-01-01T00:00:00Z',
  trust: 'test-only',
}

const evidence: EvidenceItem = {
  evidenceId: 'evidence:lead',
  kind: 'lead',
  subject: 'SIMULATED_SUBJECT_A',
  statement: 'A simulated lead requires corroboration.',
  uncertainty: 'high',
  provenanceIds: [provenance.provenanceId],
  disclosed: false,
  expiresAt: 10,
}

function state(): CaseState {
  const result = createCaseState({ caseId: 'case:fixture', provenance: [provenance] })
  assert.equal(result.ok, true)
  if (result.ok === false) throw new Error(result.error.message)
  return result.value
}

function ok<T>(result: { readonly ok: true; readonly value: T } | { readonly ok: false; readonly error: { readonly message: string } }): T {
  if (result.ok === false) throw new Error(result.error.message)
  return result.value
}

test('rejects evidence without resolvable provenance and rejects unsupported claims', () => {
  const missingSource = appendEvidence(state(), { ...evidence, provenanceIds: ['source:missing'] })
  assert.equal(missingSource.ok, false)
  if (missingSource.ok === false) assert.equal(missingSource.error.code, 'MISSING_PROVENANCE')

  const unsupported = appendEvidence(state(), {
    ...evidence,
    evidenceId: 'evidence:unsupported',
    statement: 'SIMULATED_SUBJECT_A committed a crime.',
    uncertainty: 'none',
    disclosed: true,
  })
  assert.equal(unsupported.ok, false)
  if (unsupported.ok === false) assert.equal(unsupported.error.code, 'UNSUPPORTED_CLAIM')
})

test('rejects unknown provenance fields instead of widening the source record', () => {
  const result = createCaseState({
    caseId: 'case:unknown-provenance-field',
    provenance: [{ ...provenance, unsupported: true } as ProvenanceRecord & { readonly unsupported: boolean }],
  })
  assert.equal(result.ok, false)
  if (result.ok === false) assert.equal(result.error.code, 'INVALID_PROVENANCE')
})

test('rejects unknown evidence fields and freezes the returned case state', () => {
  const unknownField = appendEvidence(state(), {
    ...evidence,
    unsupported: true,
  } as EvidenceItem & { readonly unsupported: boolean })
  assert.equal(unknownField.ok, false)
  if (unknownField.ok === false) assert.equal(unknownField.error.code, 'INVALID_RECORD')

  const appended = appendEvidence(state(), evidence)
  assert.equal(appended.ok, true)
  if (appended.ok === false) throw new Error(appended.error.message)
  assert.equal(Object.isFrozen(appended.value.state), true)
})

test('keeps evidence provenance, uncertainty, and deterministic event order', () => {
  const first = ok(appendEvidence(state(), evidence))
  const second = ok(appendEvidence(first.state, {
    ...evidence,
    evidenceId: 'evidence:article',
    kind: 'article',
    statement: 'A simulated article reports the lead as unverified.',
    uncertainty: 'medium',
    disclosed: true,
    publishedAt: '2026-01-02T00:00:00Z',
  }))

  assert.deepEqual(second.state.evidence.map((item) => item.evidenceId), ['evidence:article', 'evidence:lead'])
  assert.deepEqual(second.state.events.map((event) => event.type), ['evidence-appended', 'evidence-appended'])
  assert.deepEqual(second.state.events.map((event) => event.sequence), [1, 2])
  assert.deepEqual(second.state.evidence[0]?.provenanceIds, ['source:fixture'])
  assert.equal(second.state.evidence[0]?.disclosed, true)
})

test('allows only declared stage transitions and rejects impossible transitions', () => {
  const lead = ok(appendEvidence(state(), evidence))
  const investigation = ok(transitionInvestigation(lead.state, {
    investigationId: 'investigation:fixture',
    from: 'lead',
    to: 'opened',
    atTick: 1,
    supportingEvidenceIds: ['evidence:lead'],
  }))
  assert.equal(investigation.state.investigations[0]?.stage, 'opened')

  const impossible = transitionInvestigation(investigation.state, {
    investigationId: 'investigation:fixture',
    from: 'opened',
    to: 'closed',
    atTick: 2,
    supportingEvidenceIds: [],
  })
  assert.equal(impossible.ok, false)
  if (impossible.ok === false) assert.equal(impossible.error.code, 'IMPOSSIBLE_TRANSITION')

  const caseOpened = ok(transitionCase(investigation.state, {
    caseId: 'case:fixture',
    from: 'intake',
    to: 'investigating',
    atTick: 3,
    supportingEvidenceIds: ['evidence:lead'],
  }))
  assert.equal(caseOpened.state.caseStage, 'investigating')
})

test('enforces expiry and redaction boundaries without silent success', () => {
  const withEvidence = ok(appendEvidence(state(), evidence))
  const beforeExpiry = redactExpiredEvidence(withEvidence.state, 9)
  assert.equal(beforeExpiry.ok, false)
  if (beforeExpiry.ok === false) assert.equal(beforeExpiry.error.code, 'NO_REDACTIONS_APPLIED')

  const atExpiry = ok(redactExpiredEvidence(withEvidence.state, 10))
  assert.equal(atExpiry.state.evidence[0]?.redacted, true)
  assert.equal(atExpiry.state.evidence[0]?.statement, '[REDACTED]')
  assert.deepEqual(atExpiry.events.map((event) => event.type), ['evidence-redacted'])

  const repeated = redactExpiredEvidence(atExpiry.state, 10)
  assert.equal(repeated.ok, false)
  if (repeated.ok === false) assert.equal(repeated.error.code, 'NO_REDACTIONS_APPLIED')
})

test('covers article and lead paths, disclosure visibility, legal status, and court transitions', () => {
  const unchargedFiling = transitionCourt(state(), {
    from: 'not-filed', to: 'filed', atTick: 1, supportingEvidenceIds: ['evidence:lead'],
  })
  assert.equal(unchargedFiling.ok, false)
  if (unchargedFiling.ok === false) assert.equal(unchargedFiling.error.code, 'COURT_STATE_CONFLICT')

  let current = ok(appendEvidence(state(), { ...evidence, expiresAt: 100 })).state
  current = ok(transitionLead(current, {
    leadId: 'lead:fixture', from: 'new', to: 'triaged', atTick: 1, supportingEvidenceIds: ['evidence:lead'],
  })).state
  current = ok(transitionLead(current, {
    leadId: 'lead:fixture', from: 'triaged', to: 'corroborating', atTick: 2, supportingEvidenceIds: ['evidence:lead'],
  })).state
  current = ok(transitionLead(current, {
    leadId: 'lead:fixture', from: 'corroborating', to: 'promoted', atTick: 3, supportingEvidenceIds: ['evidence:lead'],
  })).state

  current = ok(transitionArticle(current, {
    articleId: 'article:fixture', from: 'pitched', to: 'reported', atTick: 4, supportingEvidenceIds: ['evidence:lead'],
  })).state
  current = ok(transitionArticle(current, {
    articleId: 'article:fixture', from: 'reported', to: 'edited', atTick: 5, supportingEvidenceIds: ['evidence:lead'],
  })).state
  current = ok(transitionArticle(current, {
    articleId: 'article:fixture', from: 'edited', to: 'published', atTick: 6, supportingEvidenceIds: ['evidence:lead'],
  })).state
  const impossibleArticle = transitionArticle(current, {
    articleId: 'article:fixture', from: 'published', to: 'edited', atTick: 7, supportingEvidenceIds: ['evidence:lead'],
  })
  assert.equal(impossibleArticle.ok, false)
  if (impossibleArticle.ok === false) assert.equal(impossibleArticle.error.code, 'IMPOSSIBLE_TRANSITION')

  const hidden = current.evidence[0]
  assert.ok(hidden)
  const hiddenPublic = awaitPublicEvidence(current, 6)
  assert.deepEqual(hiddenPublic, [])
  current = ok(discloseEvidence(current, { evidenceId: 'evidence:lead', atTick: 7 })).state
  assert.deepEqual(awaitPublicEvidence(current, 7).map((item) => item.evidenceId), ['evidence:lead'])
  assert.deepEqual(awaitPublicEvidence(current, 100), [])

  current = ok(transitionLegalStatus(current, {
    from: 'unclassified', to: 'alleged', atTick: 8, supportingEvidenceIds: ['evidence:lead'],
  })).state
  current = ok(transitionLegalStatus(current, {
    from: 'alleged', to: 'under-investigation', atTick: 9, supportingEvidenceIds: ['evidence:lead'],
  })).state
  current = ok(transitionLegalStatus(current, {
    from: 'under-investigation', to: 'charged', atTick: 10, supportingEvidenceIds: ['evidence:lead'],
  })).state
  current = ok(transitionCourt(current, {
    from: 'not-filed', to: 'filed', atTick: 11, supportingEvidenceIds: ['evidence:lead'],
  })).state
  current = ok(transitionCourt(current, {
    from: 'filed', to: 'hearing', atTick: 12, supportingEvidenceIds: ['evidence:lead'],
  })).state
  current = ok(transitionCourt(current, {
    from: 'hearing', to: 'trial', atTick: 13, supportingEvidenceIds: ['evidence:lead'],
  })).state
  current = ok(transitionCourt(current, {
    from: 'trial', to: 'judgment', atTick: 14, supportingEvidenceIds: ['evidence:lead'],
  })).state
  current = ok(transitionCourt(current, {
    from: 'judgment', to: 'appealed', atTick: 15, supportingEvidenceIds: ['evidence:lead'],
  })).state
  current = ok(transitionCourt(current, {
    from: 'appealed', to: 'judgment', atTick: 16, supportingEvidenceIds: ['evidence:lead'],
  })).state
  assert.equal(current.courtState, 'judgment')
  assert.deepEqual(current.events.map((event) => event.sequence), current.events.map((event) => event.sequence).sort((a, b) => a - b))
})

function awaitPublicEvidence(stateValue: CaseState, atTick: number): readonly EvidenceItem[] {
  const result = publicEvidenceAt(stateValue, atTick)
  assert.equal(result.ok, true)
  if (result.ok === false) throw new Error(result.error.message)
  return result.value
}
