declare module 'vitest' {
  export function describe(name: string, callback: () => void): void;
  export function it(name: string, callback: () => void): void;
  export function expect<T>(actual: T): Expectation<T>;

  interface Expectation<T> {
    toBe(expected: unknown): void;
    toEqual(expected: unknown): void;
    toContain(expected: unknown): void;
    toMatch(expected: RegExp): void;
    toBeGreaterThan(expected: number): void;
  }
}