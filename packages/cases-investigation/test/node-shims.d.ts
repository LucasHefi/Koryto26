declare module 'node:assert/strict' {
  interface StrictAssert {
    deepEqual(actual: unknown, expected: unknown, message?: string): void
    equal(actual: unknown, expected: unknown, message?: string): void
    ok(actual: unknown, message?: string): asserts actual
    notEqual(actual: unknown, expected: unknown, message?: string): void
  }
  const assert: StrictAssert
  export default assert
}

declare module 'node:test' {
  type TestCallback = () => void | Promise<void>
  const test: (name: string, callback: TestCallback) => void
  export default test
}
