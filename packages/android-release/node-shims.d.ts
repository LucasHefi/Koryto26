declare module 'node:assert/strict' {
  interface StrictAssert {
    equal(actual: unknown, expected: unknown, message?: string): void
    match(actual: string, expected: RegExp, message?: string): void
    doesNotMatch(actual: string, expected: RegExp, message?: string): void
    ok(value: unknown, message?: string): asserts value
    throws(block: () => unknown, error?: RegExp): void
  }
  const assert: StrictAssert
  export default assert
}

declare module 'node:test' {
  type TestCallback = () => void | Promise<void>
  const test: (name: string, callback: TestCallback) => void
  export default test
}

declare module 'node:fs/promises' {
  interface Dirent {
    readonly name: string
    isDirectory(): boolean
    isFile(): boolean
  }
  interface FileInfo {
    isFile(): boolean
    isDirectory(): boolean
    readonly mode: number
  }
  export function chmod(path: string, mode: number): Promise<void>
  export function lstat(path: string): Promise<FileInfo>
  export function mkdir(path: string, options?: { recursive?: boolean }): Promise<void>
  export function mkdtemp(prefix: string): Promise<string>
  export function readFile(path: string): Promise<Uint8Array>
  export function readFile(path: string, encoding: 'utf8'): Promise<string>
  export function readdir(path: string, options: { withFileTypes: true }): Promise<Dirent[]>
  export function writeFile(path: string, data: string | Uint8Array): Promise<void>
}

declare module 'node:os' {
  export function homedir(): string
  export function tmpdir(): string
}

declare module 'node:path' {
  export function dirname(path: string): string
  export function isAbsolute(path: string): boolean
  export function join(...paths: string[]): string
  export function relative(from: string, to: string): string
  export function resolve(...paths: string[]): string
}

declare module 'node:crypto' {
  interface Hash {
    update(value: Uint8Array | string): Hash
    digest(encoding: 'hex'): string
  }
  export function createHash(algorithm: string): Hash
  export function generateKeyPairSync(type: 'ed25519', options: { publicKeyEncoding: { type: 'spki'; format: 'pem' }; privateKeyEncoding: { type: 'pkcs8'; format: 'pem' } }): { publicKey: string; privateKey: string }
  export function sign(algorithm: null, data: Uint8Array, key: string): { toString(encoding: 'base64'): string }
  export function verify(algorithm: null, data: Uint8Array, key: string, signature: Uint8Array): boolean
}

declare const Buffer: {
  from(value: string, encoding: 'base64'): Uint8Array
}

declare module 'node:child_process' {
  export function execFile(
    command: string,
    args: string[],
    options: Record<string, unknown>,
    callback: (error: { code?: number } | null, stdout: string, stderr: string) => void,
  ): void
}

declare module 'node:url' {
  export function fileURLToPath(url: string): string
}

declare module 'node:process' {
  const process: {
    readonly env: Record<string, string | undefined>
    exitCode: number
  }
  export default process
}

declare const process: {
  readonly env: Record<string, string | undefined>
  exitCode: number
}
