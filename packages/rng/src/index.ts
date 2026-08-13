const UINT32_RANGE = 0x1_0000_0000
const FNV_OFFSET_BASIS = 0x811c9dc5
const FNV_PRIME = 0x01000193
const NON_ZERO_STATE = 0x6d2b79f5

/** Values accepted as a root seed. Numbers must be safe integers. */
export type RngSeed = string | number | bigint

/** JSON-safe checkpoint for one mutable RNG stream. */
export interface RngStreamState {
  readonly algorithm: 'xorshift32'
  readonly version: 1
  readonly rootSeed: string
  readonly namespace: string
  readonly state: number
}

function canonicalizeSeed(seed: RngSeed): string {
  if (typeof seed === 'string') {
    return seed
  }

  if (typeof seed === 'number') {
    if (!Number.isSafeInteger(seed)) {
      throw new RangeError('Numeric root seeds must be safe integers.')
    }
    return seed.toString(10)
  }

  return seed.toString(10)
}

/** FNV-1a over UTF-16 code units, with all operations reduced to uint32. */
function fnv1aUtf16(value: string): number {
  let hash = FNV_OFFSET_BASIS

  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index)
    hash = Math.imul(hash, FNV_PRIME) >>> 0
  }

  return hash >>> 0
}

/** One xorshift32 transition. State zero is excluded because it is absorbing. */
function xorshift32(state: number): number {
  let next = state >>> 0
  next ^= next << 13
  next >>>= 0
  next ^= next >>> 17
  next >>>= 0
  next ^= next << 5
  return next >>> 0
}

function deriveInitialState(rootSeed: string, namespace: string): number {
  const derived = fnv1aUtf16(`${rootSeed}\u0000${namespace}`)
  return derived === 0 ? NON_ZERO_STATE : derived
}

function assertValidState(value: unknown): asserts value is RngStreamState {
  if (typeof value !== 'object' || value === null) {
    throw new TypeError('RNG state must be an object or serialized JSON object.')
  }

  const state = value as Record<string, unknown>
  if (state.algorithm !== 'xorshift32' || state.version !== 1) {
    throw new TypeError('Unsupported RNG state algorithm or version.')
  }
  if (typeof state.rootSeed !== 'string' || typeof state.namespace !== 'string') {
    throw new TypeError('RNG state metadata is invalid.')
  }
  if (
    typeof state.state !== 'number' ||
    !Number.isInteger(state.state) ||
    state.state <= 0 ||
    state.state >= UINT32_RANGE
  ) {
    throw new TypeError('RNG state must contain a non-zero uint32 state.')
  }
}

/**
 * A deterministic root from which independently advancing named streams are derived.
 */
export class SeededRng {
  public readonly rootSeed: string

  public constructor(rootSeed: RngSeed) {
    this.rootSeed = canonicalizeSeed(rootSeed)
  }

  /**
   * Create a fresh stream. Calling this again with the same namespace returns a
   * new stream at the same starting point; advancing one stream never advances
   * another stream.
   */
  public deriveStream(namespace: string): RngStream {
    if (typeof namespace !== 'string') {
      throw new TypeError('RNG stream namespaces must be strings.')
    }

    return new RngStream(
      this.rootSeed,
      namespace,
      deriveInitialState(this.rootSeed, namespace),
    )
  }
}

/** A mutable, serializable xorshift32 stream derived from a {@link SeededRng}. */
export class RngStream {
  public readonly rootSeed: string
  public readonly namespace: string
  private state: number

  /** @internal Streams should be created through SeededRng.deriveStream(). */
  public constructor(rootSeed: string, namespace: string, initialState: number) {
    this.rootSeed = rootSeed
    this.namespace = namespace
    this.state = initialState >>> 0

    if (this.state === 0) {
      throw new RangeError('RNG stream state must be non-zero.')
    }
  }

  /** Return the next unsigned 32-bit output and advance this stream by one step. */
  public nextUint32(): number {
    this.state = xorshift32(this.state)
    return this.state
  }

  /** Return the next value in the half-open interval [0, 1). */
  public nextFloat(): number {
    return this.nextUint32() / UINT32_RANGE
  }

  /** Return the next integer in the half-open interval [0, maxExclusive). */
  public nextInt(maxExclusive: number): number {
    if (
      !Number.isSafeInteger(maxExclusive) ||
      maxExclusive <= 0 ||
      maxExclusive > UINT32_RANGE
    ) {
      throw new RangeError(
        'maxExclusive must be an integer in the range 1..2^32.',
      )
    }

    const rejectionLimit = UINT32_RANGE - (UINT32_RANGE % maxExclusive)
    let value = this.nextUint32()
    while (value >= rejectionLimit) {
      value = this.nextUint32()
    }

    return value % maxExclusive
  }

  /** Return a JSON-safe copy of the current stream checkpoint. */
  public getState(): RngStreamState {
    return {
      algorithm: 'xorshift32',
      version: 1,
      rootSeed: this.rootSeed,
      namespace: this.namespace,
      state: this.state,
    }
  }

  /** Serialize the current stream checkpoint as JSON. */
  public serialize(): string {
    return JSON.stringify(this.getState())
  }

  /** Restore a checkpoint produced by this stream. */
  public restore(input: RngStreamState | string): void {
    let parsed: unknown = input
    if (typeof input === 'string') {
      try {
        parsed = JSON.parse(input) as unknown
      } catch {
        throw new TypeError('Serialized RNG state must be valid JSON.')
      }
    }

    assertValidState(parsed)
    if (parsed.rootSeed !== this.rootSeed || parsed.namespace !== this.namespace) {
      throw new RangeError('RNG state belongs to a different stream.')
    }

    this.state = parsed.state >>> 0
  }
}
