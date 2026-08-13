export interface ChecksumAdapter {
  readonly algorithm: 'sha-256'
  digest(bytes: Uint8Array): string
}

const MASK = 0xffffffffn
const ROUND_CONSTANTS: readonly bigint[] = [
  0x428a2f98n, 0x71374491n, 0xb5c0fbcfn, 0xe9b5dba5n, 0x3956c25bn, 0x59f111f1n, 0x923f82a4n, 0xab1c5ed5n,
  0xd807aa98n, 0x12835b01n, 0x243185ben, 0x550c7dc3n, 0x72be5d74n, 0x80deb1fen, 0x9bdc06a7n, 0xc19bf174n,
  0xe49b69c1n, 0xefbe4786n, 0x0fc19dc6n, 0x240ca1ccn, 0x2de92c6fn, 0x4a7484aan, 0x5cb0a9dcn, 0x76f988dan,
  0x983e5152n, 0xa831c66dn, 0xb00327c8n, 0xbf597fc7n, 0xc6e00bf3n, 0xd5a79147n, 0x06ca6351n, 0x14292967n,
  0x27b70a85n, 0x2e1b2138n, 0x4d2c6dfcn, 0x53380d13n, 0x650a7354n, 0x766a0abbn, 0x81c2c92en, 0x92722c85n,
  0xa2bfe8a1n, 0xa81a664bn, 0xc24b8b70n, 0xc76c51a3n, 0xd192e819n, 0xd6990624n, 0xf40e3585n, 0x106aa070n,
  0x19a4c116n, 0x1e376c08n, 0x2748774cn, 0x34b0bcb5n, 0x391c0cb3n, 0x4ed8aa4an, 0x5b9cca4fn, 0x682e6ff3n,
  0x748f82een, 0x78a5636fn, 0x84c87814n, 0x8cc70208n, 0x90befffan, 0xa4506cebn, 0xbef9a3f7n, 0xc67178f2n,
]

const INITIAL_HASH: readonly bigint[] = [
  0x6a09e667n, 0xbb67ae85n, 0x3c6ef372n, 0xa54ff53an,
  0x510e527fn, 0x9b05688cn, 0x1f83d9abn, 0x5be0cd19n,
]

function rotateRight(value: bigint, bits: bigint): bigint {
  return ((value >> bits) | (value << (32n - bits))) & MASK
}

function readUint32(bytes: Uint8Array, offset: number): bigint {
  return (BigInt(bytes[offset]!) << 24n)
    | (BigInt(bytes[offset + 1]!) << 16n)
    | (BigInt(bytes[offset + 2]!) << 8n)
    | BigInt(bytes[offset + 3]!)
}

function hexWord(value: bigint): string {
  const hex = value.toString(16)
  return '00000000'.slice(hex.length) + hex
}

/** Synchronous, platform-neutral SHA-256 for save checksums. */
export function sha256Hex(input: Uint8Array | string): string {
  const bytes = typeof input === 'string' ? new TextEncoder().encode(input) : input
  const bitLength = BigInt(bytes.length) * 8n
  const paddedLength = ((bytes.length + 9 + 63) >> 6) << 6
  const padded = new Uint8Array(paddedLength)
  padded.set(bytes)
  padded[bytes.length] = 0x80
  for (let index = 0; index < 8; index += 1) {
    padded[padded.length - 1 - index] = Number((bitLength >> BigInt(index * 8)) & 0xffn)
  }

  const hash = [...INITIAL_HASH]
  const schedule = new Array<bigint>(64).fill(0n)
  for (let offset = 0; offset < padded.length; offset += 64) {
    for (let index = 0; index < 16; index += 1) {
      schedule[index] = readUint32(padded, offset + index * 4)
    }
    for (let index = 16; index < 64; index += 1) {
      const word = schedule[index - 15]!
      const smallSigma0 = rotateRight(word, 7n) ^ rotateRight(word, 18n) ^ (word >> 3n)
      const previous = schedule[index - 2]!
      const smallSigma1 = rotateRight(previous, 17n) ^ rotateRight(previous, 19n) ^ (previous >> 10n)
      schedule[index] = (schedule[index - 16]! + smallSigma0 + schedule[index - 7]! + smallSigma1) & MASK
    }

    let [a, b, c, d, e, f, g, h] = hash
    for (let index = 0; index < 64; index += 1) {
      const bigSigma1 = rotateRight(e, 6n) ^ rotateRight(e, 11n) ^ rotateRight(e, 25n)
      const choice = (e & f) ^ ((~e & MASK) & g)
      const temporary1 = (h + bigSigma1 + choice + ROUND_CONSTANTS[index]! + schedule[index]!) & MASK
      const bigSigma0 = rotateRight(a, 2n) ^ rotateRight(a, 13n) ^ rotateRight(a, 22n)
      const majority = (a & b) ^ (a & c) ^ (b & c)
      const temporary2 = (bigSigma0 + majority) & MASK
      h = g
      g = f
      f = e
      e = (d + temporary1) & MASK
      d = c
      c = b
      b = a
      a = (temporary1 + temporary2) & MASK
    }
    hash[0] = (hash[0]! + a) & MASK
    hash[1] = (hash[1]! + b) & MASK
    hash[2] = (hash[2]! + c) & MASK
    hash[3] = (hash[3]! + d) & MASK
    hash[4] = (hash[4]! + e) & MASK
    hash[5] = (hash[5]! + f) & MASK
    hash[6] = (hash[6]! + g) & MASK
    hash[7] = (hash[7]! + h) & MASK
  }

  return hash.map(hexWord).join('')
}

export const sha256ChecksumAdapter: ChecksumAdapter = Object.freeze({
  algorithm: 'sha-256',
  digest: sha256Hex,
})

export function createSha256ChecksumAdapter(): ChecksumAdapter {
  return sha256ChecksumAdapter
}
