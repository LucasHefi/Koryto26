declare module 'node:assert/strict' {
  const assert: {
    equal(actual: unknown, expected: unknown, message?: string): void
    deepEqual(actual: unknown, expected: unknown, message?: string): void
    ok(value: unknown, message?: string): asserts value
  }
  export default assert
}

declare module 'node:test' {
  export default function test(name: string, callback: () => void): void
}
