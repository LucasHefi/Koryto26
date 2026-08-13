declare module 'node:assert/strict' {
  const assert: {
    equal(actual: unknown, expected: unknown, message?: string): void
    deepEqual(actual: unknown, expected: unknown, message?: string): void
    match(actual: string, expected: RegExp, message?: string): void
    ok(value: unknown, message?: string): asserts value
    throws(fn: () => unknown, predicate?: (error: unknown) => boolean): void
  }
  export default assert
}

declare module 'node:test' {
  export default function test(name: string, callback: () => void): void
}
