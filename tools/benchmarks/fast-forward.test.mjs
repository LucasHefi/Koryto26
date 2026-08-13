import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

import {
  FAST_FORWARD_SCHEMA_VERSION,
  collectFastForward,
  validateFastForwardOutput,
} from './fast-forward.mjs';

const schemaPath = new URL('./fast-forward.schema.json', import.meta.url);

async function readSchema() {
  return JSON.parse(await readFile(schemaPath, 'utf8'));
}

function validHostOutput() {
  return {
    schemaVersion: FAST_FORWARD_SCHEMA_VERSION,
    benchmark: 'fast-forward',
    status: 'PASS',
    runtime: {
      kind: 'host',
      node: 'v22.23.1',
      platform: 'linux',
      arch: 'x64',
      android: {
        status: 'OPEN',
        reason: 'Android target is unavailable in this checkout',
        metrics: null,
      },
    },
    target: {
      adapter: 'engine-core',
      packageName: '@koryto26/engine-core',
      packageVersion: '0.0.0',
      modulePath: 'packages/engine-core/src/index.ts',
      sourceSha256: 'a'.repeat(64),
      buildId: 'source:a'.repeat(8),
    },
    config: {
      seed: 38,
      iterations: 2,
      stepsPerIteration: 3,
      warmupIterations: 1,
      startDate: '2025-01-01',
    },
    measurement: {
      iterations: 2,
      stepsPerIteration: 3,
      totalSteps: 6,
      elapsedMs: 1.25,
      stepsPerSecond: 4800,
      finalStateIdentity: 'fnv1a64:0123456789abcdef',
      deterministic: true,
    },
    memory: {
      available: true,
      heapUsedBeforeBytes: 1,
      heapUsedAfterBytes: 2,
      heapDeltaBytes: 1,
      rssBeforeBytes: 3,
      rssAfterBytes: 4,
      maxRssKb: 5,
    },
    android: {
      status: 'OPEN',
      reason: 'Android target is unavailable in this checkout',
      metrics: null,
    },
  };
}

test('runner measures the available engine and keeps Android explicitly open', () => {
  const output = collectFastForward({
    root: new URL('../..', import.meta.url).pathname,
    packageName: 'engine-core',
    iterations: 3,
    stepsPerIteration: 1,
    warmupIterations: 0,
    seed: 38,
    startDate: '2025-01-01',
  });

  assert.equal(output.status, 'PASS');
  assert.equal(output.runtime.kind, 'host');
  assert.equal(output.measurement.totalSteps, 3);
  assert.equal(output.measurement.deterministic, true);
  assert.equal(output.android.status, 'OPEN');
  assert.equal(output.android.metrics, null);
});

test('schema fixture is valid and declares the benchmark contract', async () => {
  const schema = await readSchema();

  assert.equal(schema.$id, 'https://koryto26.local/schemas/fast-forward-v1.json');
  assert.equal(schema.properties.schemaVersion.const, FAST_FORWARD_SCHEMA_VERSION);
  assert.deepEqual(schema.properties.status.enum, ['PASS', 'FAIL', 'OPEN', 'BLOCKED']);
  assert.doesNotThrow(() => validateFastForwardOutput(validHostOutput()));
});

test('schema rejects host measurements that masquerade as Android runtime', () => {
  const invalid = validHostOutput();
  invalid.runtime.kind = 'android';
  invalid.android.status = 'PASS';
  invalid.android.metrics = invalid.measurement;

  assert.throws(
    () => validateFastForwardOutput(invalid),
    /Android runtime benchmark is not supported by this runner/,
  );
});

test('schema requires null metrics and a reason for unavailable Android target', () => {
  const invalid = validHostOutput();
  invalid.android = { status: 'OPEN', metrics: {} };

  assert.throws(
    () => validateFastForwardOutput(invalid),
    /android\.reason must be a non-empty string|android\.metrics must be null/,
  );
});
