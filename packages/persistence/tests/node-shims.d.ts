declare module 'node:assert/strict' {
  interface StrictAssert {
    deepEqual(actual: unknown, expected: unknown, message?: string): void;
    equal(actual: unknown, expected: unknown, message?: string): void;
    throws(callback: () => unknown, error?: RegExp): void;
    rejects(promise: Promise<unknown>, error?: RegExp): Promise<void>;
  }

  const assert: StrictAssert;
  export default assert;
}

declare module 'node:test' {
  type TestCallback = () => void | Promise<void>;
  const test: (name: string, callback: TestCallback) => void;
  export default test;
}
