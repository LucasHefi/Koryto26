import { canonicalStringify, type JsonValue } from './canonical-json.ts';

export interface TextEncoderLike {
  encode(input: string): Uint8Array;
}

export interface WebCryptoSubtleLike {
  digest(algorithm: string, data: Uint8Array): Promise<ArrayBuffer>;
}

export interface WebCryptoLike {
  readonly subtle: WebCryptoSubtleLike;
}

export interface NodeHashLike {
  update(data: string | Uint8Array): NodeHashLike;
  digest(encoding: 'hex'): string;
}

export interface NodeCryptoLike {
  createHash(algorithm: 'sha256'): NodeHashLike;
}

export interface StateHashAdapter {
  sha256(input: string): Promise<string>;
}

const SHA256_PREFIX = 'sha256:';

function bytesToHex(bytes: Uint8Array): string {
  let output = '';
  for (let index = 0; index < bytes.length; index += 1) {
    output += bytes[index]!.toString(16).padStart(2, '0');
  }
  return output;
}

function defaultTextEncoder(): TextEncoderLike {
  const runtime = globalThis as typeof globalThis & {
    TextEncoder?: new () => TextEncoderLike;
  };
  if (runtime.TextEncoder === undefined) {
    throw new Error('No TextEncoder is available; inject one into the Web Crypto hash adapter.');
  }
  return new runtime.TextEncoder();
}

/** Adapt browser Web Crypto (and Node's Web Crypto) to the replay hash contract. */
export function createWebCryptoHashAdapter(
  webCrypto: WebCryptoLike,
  textEncoder: TextEncoderLike = defaultTextEncoder(),
): StateHashAdapter {
  return {
    async sha256(input) {
      const digest = await webCrypto.subtle.digest('SHA-256', textEncoder.encode(input));
      return bytesToHex(new Uint8Array(digest));
    },
  };
}

/** Adapt an injected `node:crypto`-compatible module without importing Node at runtime. */
export function createNodeCryptoHashAdapter(
  nodeCrypto: NodeCryptoLike,
): StateHashAdapter {
  return {
    async sha256(input) {
      return nodeCrypto.createHash('sha256').update(input).digest('hex');
    },
  };
}

function defaultHashAdapter(): StateHashAdapter {
  const runtime = globalThis as typeof globalThis & {
    crypto?: WebCryptoLike;
  };
  if (runtime.crypto?.subtle !== undefined) {
    return createWebCryptoHashAdapter(runtime.crypto);
  }
  throw new Error(
    'No SHA-256 implementation is available; inject a Web Crypto or node:crypto hash adapter.',
  );
}

/** Hash a JSON-safe state using canonical JSON and SHA-256. */
export async function hashState(
  state: unknown,
  adapter: StateHashAdapter = defaultHashAdapter(),
): Promise<string> {
  const input = canonicalStringify(state);
  return `${SHA256_PREFIX}${await adapter.sha256(input)}`;
}

/** Include the replay seed in the digest even when a state implementation omits it. */
export async function hashReplayState(
  seed: JsonValue,
  state: unknown,
  adapter: StateHashAdapter = defaultHashAdapter(),
): Promise<string> {
  return hashState({ seed, state }, adapter);
}
