# `@koryto/rng`

A dependency-free, deterministic PRNG for simulation and gameplay code. It has no access to `Math.random`, `Date`, the DOM, or other ambient runtime state.

## Algorithm

The package uses **xorshift32** for stream advancement:

```text
x ^= x << 13
x ^= x >>> 17
x ^= x << 5
```

Each operation is reduced to an unsigned 32-bit integer. The all-zero state is excluded because it would never change. A stream's initial state is derived from the canonical root seed and namespace using UTF-16 FNV-1a, with a NUL separator:

```text
FNV1a(`${rootSeed}\0${namespace}`)
```

The root seed is canonicalized as the original string, a base-10 safe integer, or a base-10 bigint. The same root seed and namespace always produce the same stream sequence. Different streams have independent mutable state, so advancing one stream cannot affect another.

## Usage

```ts
import { SeededRng } from '@koryto/rng'

const root = new SeededRng('match-001')
const world = root.deriveStream('world')
const combat = root.deriveStream('combat')

world.nextUint32() // deterministic uint32
combat.nextFloat() // deterministic number in [0, 1)
world.nextInt(10)  // deterministic integer in [0, 10)

const checkpoint = world.serialize()
// ...advance world...
world.restore(checkpoint)
```

`RngStream.getState()` returns a JSON-safe checkpoint containing the algorithm/version, root seed, namespace, and current state. `serialize()` and `restore()` provide a JSON replay boundary. A checkpoint for another root or namespace is rejected.
