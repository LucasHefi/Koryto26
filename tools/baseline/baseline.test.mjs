import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

import {
  BASELINE_SCHEMA_VERSION,
  validateBaselineOutput,
} from './baseline.mjs';

const fixturePath = new URL('./fixtures/baseline-output.json', import.meta.url);

async function readFixture() {
  return JSON.parse(await readFile(fixturePath, 'utf8'));
}

test('fixture is a valid baseline output and preserves its schema version', async () => {
  const fixture = await readFixture();

  assert.equal(fixture.schemaVersion, BASELINE_SCHEMA_VERSION);
  assert.doesNotThrow(() => validateBaselineOutput(fixture));
  assert.deepEqual(JSON.parse(JSON.stringify(fixture)), fixture);
});

test('schema rejects a measurement with an unknown status', async () => {
  const fixture = await readFixture();
  const invalid = structuredClone(fixture);
  invalid.gates.build.status = 'MAYBE';

  assert.throws(
    () => validateBaselineOutput(invalid),
    /status must be one of PASS, FAIL, OPEN, or BLOCKED/,
  );
});

test('schema allows an unavailable gate without invented measurements', async () => {
  const fixture = await readFixture();
  const invalid = structuredClone(fixture);
  invalid.gates.benchmark = {
    status: 'BLOCKED',
    reason: 'engine API not found',
    metrics: null,
  };

  assert.doesNotThrow(() => validateBaselineOutput(invalid));
});
