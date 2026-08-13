import assert from 'node:assert/strict';
import test from 'node:test';

import {
  basisPoints,
  halere,
  isBasisPoints,
  isHalere,
  parseEngineCommand,
  serializeDeterministic,
} from '../dist/index.js';

test('unit constructors accept safe integers and reject fractional values', () => {
  assert.equal(halere(1250), 1250);
  assert.equal(basisPoints(-25), -25);
  assert.equal(isHalere(0), true);
  assert.equal(isBasisPoints(10000), true);
  assert.equal(isHalere(1.5), false);
  assert.equal(isBasisPoints(Number.POSITIVE_INFINITY), false);
});

test('invalid engine commands return a structured error without throwing', () => {
  const result = parseEngineCommand({
    schemaVersion: 1,
    kind: 'EngineCommand',
    commandId: 'cmd-1',
    idempotencyKey: 'idem-1',
    type: 'advance',
    expectedSequence: 0,
    payload: { days: 1 },
  });

  assert.equal(result.ok, false);
  if (!result.ok) {
    assert.equal(result.error.code, 'INVALID_COMMAND');
    assert.match(result.error.path ?? '', /issuedAt/);
  }
});

test('deterministic serialization sorts object keys recursively', () => {
  const first = serializeDeterministic({
    zeta: 3,
    nested: { beta: true, alpha: 'x' },
    alpha: [null, 2],
  });
  const second = serializeDeterministic({
    alpha: [null, 2],
    nested: { alpha: 'x', beta: true },
    zeta: 3,
  });

  assert.equal(first.ok, true);
  assert.equal(second.ok, true);
  if (first.ok && second.ok) {
    assert.equal(first.value, second.value);
    assert.equal(first.value, '{"alpha":[null,2],"nested":{"alpha":"x","beta":true},"zeta":3}');
  }
});
