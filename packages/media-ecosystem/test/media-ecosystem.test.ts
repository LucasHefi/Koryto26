import assert from 'node:assert/strict'
import test from 'node:test'

import {
  MediaRegistryValidationError,
  loadMediaRegistry,
  projectAgendaEffects,
  selectMediaPeriod,
  getChannelAccess,
  type MediaRegistry,
} from '../src/index.ts'
import { CZECH_1993_MEDIA_REGISTRY } from '../src/czech-1993.ts'

const source = {
  sourceId: 'source:archive-radio',
  label: 'National archive catalogue',
  sourceKind: 'archive',
  locator: 'archive://radio/catalogue-1930',
  trust: 'corroborated',
} as const

const registryFixture = {
  schemaVersion: 1,
  kind: 'media-registry',
  registryId: 'fixture:media',
  dataCutoff: '1940-12-31',
  sources: [source],
  channels: [
    {
      schemaVersion: 1,
      kind: 'historical-channel',
      channelId: 'channel:radio',
      medium: 'radio',
      name: 'National radio service',
      validFrom: '1925-01-01',
      validTo: '1935-01-01',
      geography: 'national',
      accessPrerequisites: ['receiver'],
      sourceIds: ['source:archive-radio'],
    },
    {
      schemaVersion: 1,
      kind: 'historical-channel',
      channelId: 'channel:press',
      medium: 'newspaper',
      name: 'Daily newspaper press',
      validFrom: '1920-01-01',
      validTo: '1935-01-01',
      geography: 'national',
      accessPrerequisites: ['literacy', 'purchase'],
      sourceIds: ['source:archive-radio'],
    },
  ],
  reachProfiles: [
    {
      schemaVersion: 1,
      kind: 'simulated-reach',
      reachId: 'reach:press',
      channelId: 'channel:press',
      validFrom: '1920-01-01',
      validTo: '1935-01-01',
      populationShare: 0.42,
      accessRate: 0.55,
      modelId: 'model:literacy-v1',
      uncertainty: 'medium',
    },
    {
      schemaVersion: 1,
      kind: 'simulated-reach',
      reachId: 'reach:radio',
      channelId: 'channel:radio',
      validFrom: '1925-01-01',
      validTo: '1935-01-01',
      populationShare: 0.18,
      accessRate: 0.35,
      modelId: 'model:receiver-ownership-v1',
      uncertainty: 'high',
    },
  ],
  agendaEffects: [
    {
      schemaVersion: 1,
      kind: 'agenda-effect',
      effectId: 'effect:press:jobs',
      channelId: 'channel:press',
      agendaId: 'agenda:jobs',
      validFrom: '1920-01-01',
      validTo: '1935-01-01',
      direction: 'amplify',
      strength: 0.7,
      uncertainty: 'medium',
      sourceIds: ['source:archive-radio'],
    },
  ],
} satisfies MediaRegistry

test('selects the historical period and never falls back to a modern channel', () => {
  const registry = loadMediaRegistry(registryFixture)
  const selected = selectMediaPeriod(registry, '1930-06-01')

  assert.equal(selected.status, 'resolved')
  if (selected.status === 'resolved') {
    assert.deepEqual(selected.channels.map((channel) => channel.channelId), ['channel:press', 'channel:radio'])
    assert.deepEqual(selected.reach.map((profile) => profile.reachId), ['reach:press', 'reach:radio'])
  }

  const unavailable = selectMediaPeriod(registry, '1950-06-01')
  assert.equal(unavailable.status, 'unavailable')
  if (unavailable.status === 'unavailable') assert.equal(unavailable.reason, 'AFTER_DATA_CUTOFF')
})

test('rejects a verified historical channel without resolvable source provenance', () => {
  assert.throws(
    () => loadMediaRegistry({
      ...registryFixture,
      channels: [{ ...registryFixture.channels[0]!, sourceIds: [] }],
    }),
    (error: unknown) => error instanceof MediaRegistryValidationError && error.code === 'MISSING_SOURCE',
  )
  assert.throws(
    () => loadMediaRegistry({
      ...registryFixture,
      channels: [{ ...registryFixture.channels[0]!, sourceIds: ['source:missing'] }],
    }),
    (error: unknown) => error instanceof MediaRegistryValidationError && error.code === 'MISSING_SOURCE',
  )
})

test('orders channels, reach profiles, and effects deterministically', () => {
  const registry = loadMediaRegistry({
    ...registryFixture,
    channels: [...registryFixture.channels].reverse(),
    reachProfiles: [...registryFixture.reachProfiles].reverse(),
    agendaEffects: [...registryFixture.agendaEffects],
  })
  const selected = selectMediaPeriod(registry, '1930-06-01')
  assert.equal(selected.status, 'resolved')
  if (selected.status === 'resolved') {
    assert.deepEqual(selected.channels.map((channel) => channel.channelId), ['channel:press', 'channel:radio'])
    assert.deepEqual(selected.reach.map((profile) => profile.reachId), ['reach:press', 'reach:radio'])
  }
})

test('returns an unavailable result when a historical channel has no simulated reach', () => {
  const registry = loadMediaRegistry({
    ...registryFixture,
    reachProfiles: registryFixture.reachProfiles.filter((profile) => profile.channelId !== 'channel:radio'),
  })
  const selected = selectMediaPeriod(registry, '1930-06-01')
  assert.equal(selected.status, 'resolved')
  if (selected.status === 'resolved') {
    const access = getChannelAccess(selected, 'channel:radio')
    assert.deepEqual(access, {
      status: 'unavailable',
      channelId: 'channel:radio',
      reason: 'SIMULATED_REACH_UNAVAILABLE',
    })
  }
})

test('keeps verified metadata separate from simulated reach and carries agenda uncertainty', () => {
  const registry = loadMediaRegistry(registryFixture)
  const selected = selectMediaPeriod(registry, '1930-06-01')
  assert.equal(selected.status, 'resolved')
  if (selected.status === 'resolved') {
    const access = getChannelAccess(selected, 'channel:press')
    assert.equal(access.status, 'available')
    if (access.status === 'available') {
      assert.equal(access.metadata.kind, 'historical-channel')
      assert.equal(access.reach.kind, 'simulated-reach')
      assert.equal(access.reach.uncertainty, 'medium')
    }

    const effect = projectAgendaEffects(selected, 'agenda:jobs')
    assert.equal(effect.status, 'resolved')
    if (effect.status === 'resolved') {
      assert.deepEqual(effect.contributions.map((item) => item.effectId), ['effect:press:jobs'])
      assert.equal(effect.contributions[0]?.uncertainty, 'medium')
      assert.equal(effect.totalStrength, 0.7 * 0.42 * 0.55)
    }
  }
})

test('ships verified 1993 television and radio metadata with reach explicitly open', () => {
  const selected = selectMediaPeriod(CZECH_1993_MEDIA_REGISTRY, '1993-02-02')
  assert.equal(selected.status, 'resolved')
  if (selected.status === 'resolved') {
    assert.deepEqual(selected.channels.map((channel) => channel.channelId), ['channel:cro-radiozurnal', 'channel:ct1', 'channel:ct2', 'channel:ct3'])
    assert.equal(selected.reach.length, 0)
    assert.deepEqual(selected.provenance.map((source) => source.sourceId), ['src:cro:history-1993', 'src:ct:history-1993'])
  }
})
