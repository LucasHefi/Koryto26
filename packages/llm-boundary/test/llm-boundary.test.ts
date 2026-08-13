import assert from 'node:assert/strict'
import test from 'node:test'

import {
  DEFAULT_NARRATIVE_LIMITS,
  createNarrativeResponse,
  prepareNarrativeRequest,
  redactNarrativeError,
  type DeterministicSnapshotInput,
  type PromptProvenance,
} from '../src/index.ts'

const provenance: PromptProvenance = {
  promptId: 'briefing:narrative',
  templateId: 'briefing-template',
  templateVersion: '3',
  sources: [
    { kind: 'system', sourceId: 'rules:display', label: 'Display rules' },
    { kind: 'scenario', sourceId: 'scenario:alpha', label: 'Scenario alpha' },
  ],
}

const snapshot: DeterministicSnapshotInput = {
  schemaVersion: 'simulation-snapshot-v1',
  rulesVersion: 'rules-v4',
  tick: 12,
  date: '1938-09-30',
  state: {
    treasury: 420,
    coalition: ['party:alpha', 'party:beta'],
    rules: { taxRate: 18, confidence: 'medium' },
    privateNotes: 'do-not-send-this-secret',
  },
}

function enabledInput(overrides: Partial<Parameters<typeof prepareNarrativeRequest>[0]> = {}) {
  return {
    availability: { status: 'enabled' as const },
    requestId: 'narrative-request-1',
    snapshot,
    prompt: provenance,
    privacy: { redactKeys: ['privateNotes'] },
    ...overrides,
  }
}

test('prepares a provider-neutral request without mutating simulation rules or snapshot input', () => {
  const before = JSON.stringify(snapshot)
  const result = prepareNarrativeRequest(enabledInput())

  assert.equal(result.ok, true)
  if (result.ok === false) return

  assert.notEqual(result.value.snapshot, snapshot)
  assert.deepEqual(snapshot.state.rules, { taxRate: 18, confidence: 'medium' })
  assert.equal(JSON.stringify(snapshot), before)
  assert.deepEqual(result.value.snapshot.state.privateNotes, '[REDACTED]')
  assert.deepEqual(result.value.promptProvenance, provenance)
  assert.equal(result.value.kind, 'narrative-request')
})

test('rejects narrative preparation while the optional layer is offline-disabled', () => {
  const result = prepareNarrativeRequest(enabledInput({
    availability: { status: 'disabled', reason: 'offline' },
  }))

  assert.equal(result.ok, false)
  if (result.ok === true) return
  assert.equal(result.error.code, 'OFFLINE_DISABLED')
  assert.equal(result.error.message, 'Narrative generation is disabled while offline.')
})

test('rejects a request that exceeds snapshot and context token/privacy bounds', () => {
  const result = prepareNarrativeRequest(enabledInput({
    snapshot: {
      ...snapshot,
      state: { ...snapshot.state, publicText: 'x'.repeat(500) },
    },
    limits: { maxSnapshotBytes: 128, maxContextTokens: 32 },
  }))

  assert.equal(result.ok, false)
  if (result.ok === true) return
  assert.equal(result.error.code, 'REQUEST_TOO_LARGE')
  assert.equal(result.error.message, 'Narrative request exceeds the configured safety limits.')
})

test('builds identical deterministic context for equivalent snapshots with different key insertion order', () => {
  const first = prepareNarrativeRequest(enabledInput())
  const second = prepareNarrativeRequest(enabledInput({
    snapshot: {
      date: snapshot.date,
      state: {
        privateNotes: snapshot.state.privateNotes,
        rules: { confidence: 'medium', taxRate: 18 },
        coalition: ['party:alpha', 'party:beta'],
        treasury: 420,
      },
      tick: snapshot.tick,
      rulesVersion: snapshot.rulesVersion,
      schemaVersion: snapshot.schemaVersion,
    },
  }))

  assert.equal(first.ok, true)
  assert.equal(second.ok, true)
  if (first.ok === false || second.ok === false) return
  assert.equal(first.value.deterministicContext, second.value.deterministicContext)
  assert.equal(first.value.contextHash, second.value.contextHash)
})

test('returns a bounded provider-neutral response and rejects oversized narrative text', () => {
  const response = createNarrativeResponse({
    requestId: 'narrative-request-1',
    status: 'completed',
    text: 'A short, clearly marked briefing.',
    outputTokens: 7,
    limits: DEFAULT_NARRATIVE_LIMITS,
  })

  assert.equal(response.ok, true)
  if (response.ok === false) return
  assert.equal(response.value.kind, 'narrative-response')
  assert.equal(response.value.status, 'completed')
  assert.equal(response.value.text, 'A short, clearly marked briefing.')

  const oversized = createNarrativeResponse({
    requestId: 'narrative-request-1',
    status: 'completed',
    text: 'x'.repeat(2_000),
    outputTokens: 11,
    limits: { ...DEFAULT_NARRATIVE_LIMITS, maxOutputTokens: 10 },
  })
  assert.equal(oversized.ok, false)
  if (oversized.ok === true) return
  assert.equal(oversized.error.code, 'OUTPUT_TOO_LARGE')
})

test('redacts provider and runtime error details without leaking secrets or paths', () => {
  const safe = redactNarrativeError({
    code: 'PROVIDER_FAILURE',
    message: 'apiKey=super-secret https://provider.example/v1 /home/jolanda/private/save.json',
    stack: 'Error: apiKey=super-secret',
  })

  const serialized = JSON.stringify(safe)
  assert.equal(safe.code, 'PROVIDER_FAILURE')
  assert.equal(safe.message, 'Narrative generation failed.')
  assert.equal(serialized.includes('super-secret'), false)
  assert.equal(serialized.includes('provider.example'), false)
  assert.equal(serialized.includes('/home/jolanda'), false)
})
