import assert from 'node:assert/strict'
import test from 'node:test'

import {
  DEFAULT_MODDING_DSL_LIMITS,
  ModdingDslValidationError,
  parseModPack,
  parseModPackJson,
  serializeModPack,
  type ModPack,
} from '../src/index.ts'

const validPack = {
  content: {
    labels: [
      { id: 'label:welcome', locale: 'en', text: 'Welcome to the new scenario' },
    ],
    locations: [
      { id: 'location:capital', name: 'Capital', region: 'central', tags: ['urban', 'hub'] },
    ],
    factions: [
      { id: 'faction:reformers', name: 'Reformers', description: 'A civic coalition', tags: ['civic'] },
    ],
  },
  provenance: {
    license: 'CC-BY-4.0',
    locator: 'studio://packs/example',
    sourceId: 'source:example-pack',
    sourceKind: 'authoring',
  },
  title: 'Example pack',
  packId: 'pack:example',
  schemaVersion: 1,
  kind: 'koryto-mod-pack',
} satisfies ModPack

test('accepts a versioned data-only mod pack with provenance', () => {
  const parsed = parseModPack(validPack)

  assert.equal(parsed.kind, 'koryto-mod-pack')
  assert.equal(parsed.schemaVersion, 1)
  assert.equal(parsed.provenance.sourceId, 'source:example-pack')
  assert.equal(parsed.content.factions[0]?.name, 'Reformers')
})

test('rejects an unknown field instead of forwarding it to the runtime', () => {
  assert.throws(
    () => parseModPack({ ...validPack, unexpected: true }),
    (error: unknown) => {
      return error instanceof ModdingDslValidationError
        && error.code === 'UNKNOWN_FIELD'
        && error.path === '$.unexpected'
    },
  )
})

test('rejects executable expression-shaped fields', () => {
  assert.throws(
    () => parseModPack({
      ...validPack,
      content: {
        ...validPack.content,
        factions: [{ ...validPack.content.factions[0], expression: 'state.score + 1' }],
      },
    }),
    (error: unknown) => {
      return error instanceof ModdingDslValidationError
        && error.code === 'EXECUTABLE_FIELD'
        && error.path === '$.content.factions[0].expression'
    },
  )
})

test('rejects an oversized JSON document before loading it', () => {
  const oversizedPack = {
    ...validPack,
    title: 'x'.repeat(DEFAULT_MODDING_DSL_LIMITS.maxBytes),
  }

  assert.throws(
    () => parseModPackJson(JSON.stringify(oversizedPack)),
    (error: unknown) => error instanceof ModdingDslValidationError && error.code === 'INPUT_TOO_LARGE',
  )
})

test('rejects input deeper than the bounded DSL depth', () => {
  let deep: unknown = { value: 'leaf' }
  for (let index = 0; index < DEFAULT_MODDING_DSL_LIMITS.maxDepth + 2; index += 1) {
    deep = { child: deep }
  }

  assert.throws(
    () => parseModPack({ ...validPack, unknown: deep }),
    (error: unknown) => error instanceof ModdingDslValidationError && error.code === 'MAX_DEPTH_EXCEEDED',
  )
})

test('normalizes equivalent packs to deterministic key and record ordering', () => {
  const first = parseModPack(validPack)
  const second = parseModPack({
    kind: validPack.kind,
    packId: validPack.packId,
    title: validPack.title,
    schemaVersion: validPack.schemaVersion,
    provenance: {
      sourceKind: validPack.provenance.sourceKind,
      sourceId: validPack.provenance.sourceId,
      license: validPack.provenance.license,
      locator: validPack.provenance.locator,
    },
    content: {
      factions: [...validPack.content.factions].reverse(),
      labels: [...validPack.content.labels].reverse(),
      locations: [...validPack.content.locations].reverse(),
    },
  })

  assert.deepEqual(first, second)
  assert.equal(serializeModPack(first), serializeModPack(second))
  assert.equal(
    serializeModPack(first),
    '{"content":{"factions":[{"description":"A civic coalition","id":"faction:reformers","name":"Reformers","tags":["civic"]}],"labels":[{"id":"label:welcome","locale":"en","text":"Welcome to the new scenario"}],"locations":[{"id":"location:capital","name":"Capital","region":"central","tags":["hub","urban"]}]},"kind":"koryto-mod-pack","packId":"pack:example","provenance":{"license":"CC-BY-4.0","locator":"studio://packs/example","sourceId":"source:example-pack","sourceKind":"authoring"},"schemaVersion":1,"title":"Example pack"}',
  )
})
