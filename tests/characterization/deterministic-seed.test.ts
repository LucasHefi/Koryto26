import assert from 'node:assert/strict'
import test from 'node:test'

import { SeededRng, type RngStreamState } from '../../packages/rng/src/index.ts'

test('deterministic root seed and namespace produce the same sequence', () => {
  const first = new SeededRng('characterization-root').deriveStream('world')
  const second = new SeededRng('characterization-root').deriveStream('world')

  assert.deepEqual(
    Array.from({ length: 12 }, () => first.nextUint32()),
    Array.from({ length: 12 }, () => second.nextUint32()),
  )
})

test('named RNG streams are isolated from each other', () => {
  const uninterrupted = new SeededRng(0x26).deriveStream('world')
  const root = new SeededRng(0x26)
  const world = root.deriveStream('world')
  const unrelated = root.deriveStream('audio')

  const expected = Array.from({ length: 8 }, () => uninterrupted.nextUint32())
  const actual: number[] = []
  for (let index = 0; index < 8; index += 1) {
    actual.push(world.nextUint32())
    unrelated.nextUint32()
    unrelated.nextUint32()
  }

  assert.deepEqual(actual, expected)
  assert.notDeepEqual(world.getState(), unrelated.getState())
})

test('serialized RNG state restores the exact replay point', () => {
  const stream = new SeededRng('save-seed').deriveStream('loot')
  stream.nextUint32()
  stream.nextFloat()
  stream.nextInt(97)

  const checkpoint: RngStreamState = stream.getState()
  const serialized = stream.serialize()
  const expected = Array.from({ length: 10 }, () => stream.nextUint32())

  const restored = new SeededRng('save-seed').deriveStream('loot')
  restored.restore(serialized)

  assert.deepEqual(JSON.parse(serialized), checkpoint)
  assert.deepEqual(
    Array.from({ length: 10 }, () => restored.nextUint32()),
    expected,
  )
})
