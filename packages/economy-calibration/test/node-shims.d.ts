declare module 'node:assert/strict' {
  interface StrictAssert {
    deepEqual(actual: unknown, expected: unknown, message?: string): void
    equal(actual: unknown, expected: unknown, message?: string): void
    match(actual: string, expected: RegExp, message?: string): void
    ok(value: unknown, message?: string): asserts value
    throws(
      fn: () => unknown,
      check?: ((error: unknown) => boolean) | RegExp,
      message?: string,
    ): void
  }

  const assert: StrictAssert
  export default assert
}

declare module 'node:test' {
  type TestCallback = () => void | Promise<void>
  const test: (name: string, callback: TestCallback) => void
  export default test
}
