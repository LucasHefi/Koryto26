declare module 'node:test' {
  interface TestContext {
    readonly name: string
  }

  type TestFn = (context: TestContext) => void | Promise<void>
  const test: ((name: string, fn: TestFn) => void) & { only: typeof test; skip: typeof test }
  export default test
}

declare module 'node:assert/strict' {
  interface Assert {
    equal(actual: unknown, expected: unknown, message?: string): void
    deepEqual(actual: unknown, expected: unknown, message?: string): void
    ok(value: unknown, message?: string): asserts value
    match(value: string, pattern: RegExp, message?: string): void
    throws(fn: () => unknown, predicate?: (error: unknown) => boolean): void
  }

  const assert: Assert
  export default assert
}
