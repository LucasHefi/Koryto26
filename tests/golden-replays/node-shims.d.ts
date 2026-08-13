declare module 'node:assert/strict' {
  interface AssertionErrorOptions {
    readonly message?: string;
  }

  interface StrictAssert {
    deepEqual(actual: unknown, expected: unknown, message?: string): void;
    equal(actual: unknown, expected: unknown, message?: string): void;
    notEqual(actual: unknown, expected: unknown, message?: string): void;
    match(actual: string, expected: RegExp, message?: string): void;
    ok(value: unknown, message?: string): asserts value;
    rejects(
      block: () => Promise<unknown>,
      error?: (error: unknown) => boolean,
    ): Promise<void>;
  }

  const assert: StrictAssert;
  export default assert;
}

declare module 'node:fs/promises' {
  export function readFile(
    path: string | URL,
    encoding: 'utf8',
  ): Promise<string>;
}

declare module 'node:test' {
  type TestCallback = () => void | Promise<void>;
  const test: (name: string, callback: TestCallback) => void;
  export default test;
}
