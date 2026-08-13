import assert from 'node:assert/strict'
import test from 'node:test'

import { SeededRng, type RngStreamState } from '../src/index.ts'

test('same root seed and namespace replay the same deterministic sequence', () => {
  const first = new SeededRng('demo-root').deriveStream('combat')
  const second = new SeededRng('demo-root').deriveStream('combat')

  assert.deepEqual(
    Array.from({ length: 8 }, () => first.nextUint32()),
    Array.from({ length: 8 }, () => second.nextUint32()),
  )
})

test('derived streams are isolated from one another', () => {
  const uninterrupted = new SeededRng(42).deriveStream('world')
  const withOtherStream = new SeededRng(42)
  const world = withOtherStream.deriveStream('world')
  const audio = withOtherStream.deriveStream('audio')

  const expected = Array.from({ length: 6 }, () => uninterrupted.nextUint32())
  const actual: number[] = []
  for (let index = 0; index < 6; index += 1) {
    actual.push(world.nextUint32())
    audio.nextUint32()
    audio.nextUint32()
  }

  assert.deepEqual(actual, expected)
  assert.notEqual(
    new SeededRng(42).deriveStream('world').getState().state,
    new SeededRng(42).deriveStream('audio').getState().state,
  )
})

test('serialized stream state restores an exact replay point', () => {
  const stream = new SeededRng('replay-root').deriveStream('loot')
  stream.nextUint32()
  stream.nextFloat()
  stream.nextInt(97)

  const state: RngStreamState = stream.getState()
  const serialized = stream.serialize()
  const expected = Array.from({ length: 10 }, () => stream.nextUint32())

  const restored = new SeededRng('replay-root').deriveStream('loot')
  restored.restore(serialized)

  assert.deepEqual(
    Array.from({ length: 10 }, () => restored.nextUint32()),
    expected,
  )
  assert.deepEqual(JSON.parse(serialized), state)
})
