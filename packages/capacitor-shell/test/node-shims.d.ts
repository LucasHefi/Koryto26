declare module 'node:assert/strict' {
  interface StrictAssert {
    deepEqual(actual: unknown, expected: unknown, message?: string): void
    equal(actual: unknown, expected: unknown, message?: string): void
    match(actual: string, expected: RegExp, message?: string): void
    doesNotMatch(actual: string, expected: RegExp, message?: string): void
    ok(value: unknown, message?: string): void
    rejects(callback: () => Promise<unknown>, error?: RegExp | { name?: string }): Promise<void>
    throws(callback: () => unknown, error?: RegExp | { name?: string }): void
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
  export function readFile(path: string, encoding: 'utf8'): Promise<string>
  export function stat(path: string): Promise<{ isDirectory(): boolean }>
}

declare module 'node:fs' {
  export function readFileSync(path: string, encoding: 'utf8'): string
}

declare module 'node:path' {
  export function dirname(path: string): string
  export function isAbsolute(path: string): boolean
  export function relative(from: string, to: string): string
  export function resolve(...paths: string[]): string
}

declare module 'node:url' {
  export function fileURLToPath(url: string): string
}

declare module 'node:process' {
  const process: {
    readonly argv: string[]
    readonly cwd: () => string
    exitCode: number
  }
  export default process
}
