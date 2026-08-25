import assert from 'node:assert/strict';
import test from 'node:test';
import { Dexie } from 'dexie';
import 'fake-indexeddb/auto';

Dexie.dependencies.indexedDB = globalThis.indexedDB;
Dexie.dependencies.IDBKeyRange = globalThis.IDBKeyRange;

import {
  AutosavePolicy,
  InMemorySaveRepository,
  createSaveEnvelope,
  loadLatestValidSave,
  parseSaveEnvelope,
  type SaveEnvelope,
} from '../src/index.ts';
import { DexieSaveRepository } from '../src/dexie.ts';

function makeEnvelope(gameDate: string, marker: string): SaveEnvelope {
  return createSaveEnvelope({
    engineVersion: 'engine@1.0.0',
    scenarioPackHash: 'sha256:scenario-v1',
    rulePackVersion: 'rules@1',
    gameDate,
    rootSeed: 'root-seed-26',
    snapshot: { marker, treasury: 100 },
    commands: [{ type: 'advance', amount: 1 }],
  });
}

function requireEnvelope(envelope: SaveEnvelope | null): SaveEnvelope {
  if (envelope === null) throw new Error('Expected a valid save.');
  return envelope;
}

test('rejects a checksum mismatch at the validation boundary', () => {
  const envelope = makeEnvelope('2025-01-01', 'original');
  const tampered = {
    ...envelope,
    snapshot: { marker: 'tampered', treasury: 100 },
  };

  const parsed = parseSaveEnvelope(tampered);

  assert.equal(parsed.ok, false);
  if (parsed.ok) return;
  assert.equal(parsed.error.code, 'CHECKSUM_MISMATCH');
});

test('rejects an invalid envelope instead of widening it into a save', () => {
  const envelope = makeEnvelope('2025-01-01', 'original');
  const invalid = {
    ...envelope,
    schemaVersion: 99,
    gameDate: '2025-02-30',
  };

  const parsed = parseSaveEnvelope(invalid);

  assert.equal(parsed.ok, false);
  if (parsed.ok) return;
  assert.equal(parsed.error.code, 'UNSUPPORTED_SCHEMA_VERSION');
  assert.throws(() => createSaveEnvelope({
    engineVersion: envelope.engineVersion,
    scenarioPackHash: envelope.scenarioPackHash,
    rulePackVersion: envelope.rulePackVersion,
    gameDate: 'not-a-date',
    rootSeed: envelope.rootSeed,
    snapshot: envelope.snapshot,
    commands: envelope.commands,
  }), /gameDate/);
});

test('rejects unknown fields when creating a save envelope instead of dropping them', () => {
  assert.throws(() => createSaveEnvelope({
    engineVersion: 'engine@1.0.0',
    scenarioPackHash: 'sha256:scenario-v1',
    rulePackVersion: 'rules@1',
    gameDate: '2025-01-01',
    rootSeed: 'root-seed-26',
    snapshot: { marker: 'original' },
    commands: [],
    unsupported: true,
  } as Parameters<typeof createSaveEnvelope>[0] & { readonly unsupported: boolean }), /Unknown SaveEnvelope input field/);
  assert.throws(() => createSaveEnvelope({
    engineVersion: 'engine@1.0.0',
    scenarioPackHash: 'sha256:scenario-v1',
    rulePackVersion: 'rules@1',
    gameDate: '2025-01-01',
    rootSeed: 'root-seed-26',
    snapshot: { marker: 'original' },
    commands: [],
    checksum: 'forged',
  } as Parameters<typeof createSaveEnvelope>[0] & { readonly checksum: string }), /Unknown SaveEnvelope input field/);
});

test('loads the newest valid save while ignoring a newer corrupt record', async () => {
  const repository = new InMemorySaveRepository();
  const older = makeEnvelope('2025-01-01', 'older');
  const newest = makeEnvelope('2025-01-03', 'newest');

  await repository.replace(older);
  await repository.appendRaw({
    ...newest,
    checksum: 'fnv1a64:0000000000000000',
  });

  const loaded = requireEnvelope(await loadLatestValidSave(repository));

  assert.deepEqual(loaded.snapshot, { marker: 'older', treasury: 100 });
});

test('selects the newest game date among valid saves', async () => {
  const repository = new InMemorySaveRepository();
  await repository.replace(makeEnvelope('2025-01-01', 'older'));
  await repository.replace(makeEnvelope('2025-01-03', 'newer'));

  const loaded = requireEnvelope(await loadLatestValidSave(repository));

  assert.equal(loaded.gameDate, '2025-01-03');
  assert.deepEqual(loaded.snapshot, { marker: 'newer', treasury: 100 });
});

test('keeps the committed save when replacement crashes before commit', async () => {
  const repository = new InMemorySaveRepository();
  const committed = makeEnvelope('2025-01-01', 'committed');
  const replacement = makeEnvelope('2025-01-02', 'replacement');

  await repository.replace(committed);
  repository.crashNextReplacement(new Error('simulated power loss'));

  await assert.rejects(repository.replace(replacement), /simulated power loss/);

  const loaded = requireEnvelope(await loadLatestValidSave(repository));
  assert.deepEqual(loaded.snapshot, { marker: 'committed', treasury: 100 });

  await repository.replace(replacement);
  const afterRecovery = requireEnvelope(await loadLatestValidSave(repository));
  assert.deepEqual(afterRecovery.snapshot, { marker: 'replacement', treasury: 100 });
});

test('only writes when the autosave command interval is due', async () => {
  const repository = new InMemorySaveRepository();
  const policy = new AutosavePolicy(repository, { commandInterval: 2 });
  const first = makeEnvelope('2025-01-01', 'first');
  const second = makeEnvelope('2025-01-02', 'second');

  assert.equal(await policy.maybeAutosave(first), false);
  assert.equal(await policy.maybeAutosave(second), true);

  const loaded = requireEnvelope(await loadLatestValidSave(repository));
  assert.deepEqual(loaded.snapshot, { marker: 'second', treasury: 100 });
});

test('serializes concurrent autosave requests in arrival order', async () => {
  const repository = new InMemorySaveRepository();
  const policy = new AutosavePolicy(repository, { commandInterval: 2 });
  const first = makeEnvelope('2025-01-01', 'first');
  const second = makeEnvelope('2025-01-02', 'second');

  const results = await Promise.all([
    policy.maybeAutosave(first),
    policy.maybeAutosave(second),
  ]);

  assert.deepEqual(results, [false, true]);
  const loaded = requireEnvelope(await loadLatestValidSave(repository));
  assert.deepEqual(loaded.snapshot, { marker: 'second', treasury: 100 });
});

let testDatabaseSequence = 0;

test('persists SaveEnvelope records across a Dexie repository reopen', async () => {
  testDatabaseSequence += 1;
  const databaseName = `koryto26-test-${testDatabaseSequence}`;
  const firstRepository = new DexieSaveRepository({ databaseName });
  const first = makeEnvelope('2025-01-01', 'first');
  const second = makeEnvelope('2025-01-02', 'second');

  try {
    const policy = new AutosavePolicy(firstRepository, { commandInterval: 2 });
    assert.equal(await policy.maybeAutosave(first), false);
    assert.equal(await policy.maybeAutosave(second), true);
    await firstRepository.close();

    const reopenedRepository = new DexieSaveRepository({ databaseName });
    try {
      const loaded = requireEnvelope(await loadLatestValidSave(reopenedRepository));
      assert.equal(loaded.gameDate, '2025-01-02');
      assert.deepEqual(loaded.snapshot, { marker: 'second', treasury: 100 });
    } finally {
      await reopenedRepository.close();
    }
  } finally {
    await Dexie.delete(databaseName);
  }
});
