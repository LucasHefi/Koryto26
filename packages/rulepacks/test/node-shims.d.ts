declare module 'node:assert/strict' {
  const assert: {
    equal(actual: unknown, expected: unknown, message?: string): void
    deepEqual(actual: unknown, expected: unknown, message?: string): void
    match(value: string, pattern: RegExp, message?: string): void
    throws(fn: () => unknown, validator?: (error: unknown) => boolean): void
  }
  export default assert
}

declare module 'node:test' {
  const test: (name: string, fn: () => void) => void
  export default test
}
