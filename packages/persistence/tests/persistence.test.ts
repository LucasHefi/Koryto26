import assert from 'node:assert/strict';
import test from 'node:test';
import { Dexie } from 'dexie';
import 'fake-indexeddb/auto';

import {
  AutosavePolicy,
  computeSaveChecksum,
  InMemorySaveRepository,
  createSaveEnvelope,
  loadLatestValidSave,
  parseSaveEnvelope,
  type SaveEnvelope,
  type JsonObject,
  SaveConflictError,
} from '../src/index.ts';
import { DexieSaveRepository } from '../src/dexie.ts';

Dexie.dependencies.indexedDB = globalThis.indexedDB;
Dexie.dependencies.IDBKeyRange = globalThis.IDBKeyRange;

let dexieDatabaseSequence = 0;

function dexieDatabaseName(): string {
  dexieDatabaseSequence += 1;
  return `koryto26-persistence-test-${dexieDatabaseSequence}`;
}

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

test('rejects accessor and proxy records without invoking persisted getters', async () => {
  const envelope = makeEnvelope('2025-01-03', 'safe');
  let getterCalls = 0;
  const accessorRecord = Object.create(Object.getPrototypeOf(envelope), {
    ...Object.getOwnPropertyDescriptors(envelope),
    snapshot: { get: () => { getterCalls += 1; throw new Error('hostile getter'); }, enumerable: true },
  });
  const proxyRecord = new Proxy(envelope, {
    get() { getterCalls += 1; throw new Error('hostile proxy getter'); },
    ownKeys() { throw new Error('hostile proxy keys'); },
  });

  assert.equal(parseSaveEnvelope(accessorRecord).ok, false);
  assert.equal(parseSaveEnvelope(proxyRecord).ok, false);
  assert.equal(getterCalls, 0);
  const repository = new InMemorySaveRepository();
  await repository.appendRaw(proxyRecord);
  assert.equal(await loadLatestValidSave(repository), null);
});

test('rejects transparent proxies at every persistence boundary', () => {
  const input = {
    engineVersion: 'engine@1.0.0',
    scenarioPackHash: 'sha256:scenario-v1',
    rulePackVersion: 'rules@1',
    gameDate: '2025-01-01',
    rootSeed: 'root-seed-26',
    snapshot: { marker: 'proxy' },
    commands: [{ type: 'advance' }],
  };
  assert.throws(() => createSaveEnvelope(new Proxy(input, {})), /plain|JSON|proxy/i);
  assert.throws(() => createSaveEnvelope({ ...input, snapshot: new Proxy(input.snapshot, {}) }), /plain|JSON|proxy/i);
  assert.throws(() => createSaveEnvelope({ ...input, commands: new Proxy(input.commands, {}) }), /array|JSON|proxy/i);

  const envelope = makeEnvelope('2025-01-01', 'proxy');
  assert.equal(parseSaveEnvelope(new Proxy(envelope, {})).ok, false);
  assert.equal(parseSaveEnvelope(new Proxy({ ...envelope, snapshot: new Proxy(envelope.snapshot as object, {}) }, {})).ok, false);
  assert.equal(parseSaveEnvelope(new Proxy({ ...envelope, commands: new Proxy(envelope.commands, {}) }, {})).ok, false);
});

test('normalizes persistence boundaries with bounded root cloning', () => {
  const originalClone = globalThis.structuredClone;
  const base = {
    engineVersion: 'engine@1.0.0',
    scenarioPackHash: 'sha256:scenario-v1',
    rulePackVersion: 'rules@1',
    gameDate: '2025-01-01',
    rootSeed: 'root-seed-26',
    snapshot: { marker: 'clone-regression' },
  };
  const countPipeline = (commandCount: number): number => {
    let cloneCalls = 0;
    globalThis.structuredClone = ((value: unknown) => {
      cloneCalls += 1;
      return originalClone!(value);
    }) as typeof structuredClone;
    try {
      const created = createSaveEnvelope({
        ...base,
        commands: Array.from({ length: commandCount }, (_, index) => ({ type: 'advance', index })),
      });
      const parsed = parseSaveEnvelope(created);
      if (!parsed.ok) throw new Error(`Expected parsed envelope: ${parsed.error.message}`);
      if (!Number.isFinite(cloneCalls)) throw new Error('Clone count must be finite');
      return cloneCalls;
    } finally {
      globalThis.structuredClone = originalClone;
    }
  };

  const oneCommandClones = countPipeline(1);
  const manyCommandClones = countPipeline(25);
  assert.equal(manyCommandClones - oneCommandClones, 0);
  assert.equal(oneCommandClones <= 6, true);

  let getterCalls = 0;
  const hostile = Object.defineProperty({ ...base, commands: [{ type: 'advance' }] }, 'snapshot', {
    enumerable: true,
    get: () => { getterCalls += 1; throw new Error('hostile getter'); },
  });
  assert.throws(() => createSaveEnvelope(hostile as never));
  assert.equal(getterCalls, 0);
  assert.throws(() => createSaveEnvelope(new Proxy({ ...base, commands: [{ type: 'advance' }] }, {})), /plain|JSON|proxy/i);
  assert.throws(() => createSaveEnvelope({ ...base, snapshot: new Proxy(base.snapshot, {}) , commands: [{ type: 'advance' }] }), /plain|JSON|proxy/i);
});

test('rejects custom-prototype command arrays and accessor-backed checksum inputs without reads', () => {
  const input = {
    engineVersion: 'engine@1.0.0',
    scenarioPackHash: 'sha256:scenario-v1',
    rulePackVersion: 'rules@1',
    gameDate: '2025-01-01',
    rootSeed: 'root-seed-26',
    snapshot: { marker: 'ordinary' },
    commands: [{ type: 'advance' }],
  };
  const customCommands = [...input.commands];
  Object.setPrototypeOf(customCommands, { custom: true });
  assert.throws(() => createSaveEnvelope({ ...input, commands: customCommands }), /array|prototype|JSON/i);

  let getterCalls = 0;
  const accessorInput = Object.defineProperty({ ...input }, 'snapshot', {
    get: () => { getterCalls += 1; throw new Error('hostile getter'); },
    enumerable: true,
  });
  assert.throws(() => computeSaveChecksum(accessorInput as never), /JSON|envelope/i);
  assert.equal(getterCalls, 0);
  assert.deepEqual(createSaveEnvelope(input).snapshot, { marker: 'ordinary' });
});

test('rejects command arrays with any non-canonical own keys at create, parse, and load', async () => {
  const input = {
    engineVersion: 'engine@1.0.0',
    scenarioPackHash: 'sha256:scenario-v1',
    rulePackVersion: 'rules@1',
    gameDate: '2025-01-01',
    rootSeed: 'root-seed-26',
    snapshot: { marker: 'array-keys' },
    commands: [{ type: 'advance' }],
  };
  const stringExtraCommands = [...input.commands] as Array<{ type: string }> & { extra?: unknown };
  stringExtraCommands.extra = { silently: 'dropped' };
  const symbolKey = Symbol('extra');
  const symbolExtraCommands = [...input.commands] as Array<{ type: string }>;
  Object.defineProperty(symbolExtraCommands, symbolKey, { value: 'silently dropped', enumerable: true });

  assert.throws(() => createSaveEnvelope({ ...input, commands: stringExtraCommands }), /array|key|JSON/i);
  assert.throws(() => createSaveEnvelope({ ...input, commands: symbolExtraCommands }), /array|key|JSON/i);

  const valid = makeEnvelope('2025-01-01', 'array-keys');
  const malformed = { ...valid, commands: stringExtraCommands };
  assert.equal(parseSaveEnvelope(malformed).ok, false);
  const repository = new InMemorySaveRepository();
  await repository.appendRaw(malformed);
  assert.equal(await loadLatestValidSave(repository), null);
});

test('preserves an own JSON __proto__ key through normalization and checksum validation', () => {
  const snapshot = JSON.parse('{"__proto__":{"marker":"kept"},"ordinary":true}') as JsonObject;
  const created = createSaveEnvelope({
    engineVersion: 'engine@1.0.0',
    scenarioPackHash: 'sha256:scenario-v1',
    rulePackVersion: 'rules@1',
    gameDate: '2025-01-01',
    rootSeed: 'root-seed-26',
    snapshot,
    commands: [{ type: 'advance' }],
  });

  assert.equal(Object.hasOwn(created.snapshot as object, '__proto__'), true);
  assert.deepEqual((created.snapshot as JsonObject)['__proto__'], { marker: 'kept' });
  assert.equal(Object.getPrototypeOf(created.snapshot), null);
  const parsed = parseSaveEnvelope(created);
  assert.equal(parsed.ok, true);
  if (parsed.ok) {
    assert.equal(Object.hasOwn(parsed.value.snapshot as object, '__proto__'), true);
    assert.deepEqual((parsed.value.snapshot as JsonObject)['__proto__'], { marker: 'kept' });
    const { checksum: _checksum, ...withoutChecksum } = created;
    assert.equal(computeSaveChecksum(withoutChecksum), created.checksum);
  }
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

test('persists only validated envelopes through the Dexie repository', async () => {
  for (const databaseName of ['   ', '../escape', 'koryto26/game', 'koryto26\n', 'koryto26\0', 'a'.repeat(65), 'not-our-app', null, undefined, 42, {}, []] as unknown[]) {
    assert.throws(() => new DexieSaveRepository({ databaseName } as never), /databaseName/);
  }

  const databaseName = dexieDatabaseName();
  const repository = new DexieSaveRepository({ databaseName });
  try {
    const envelope = makeEnvelope('2025-01-04', 'dexie');
    await repository.replace(envelope);
    assert.deepEqual(await repository.readAll(), [envelope]);
    await assert.rejects(
      repository.replace({ ...envelope, checksum: 'fnv1a64:0000000000000000' }),
      /checksum|validation/i,
    );
    assert.deepEqual(await repository.readAll(), [envelope]);
  } finally {
    repository.close();
    await Dexie.delete(databaseName);
  }
});

test('rejects present null metadata instead of falling back to the envelope checksum', async () => {
  const databaseName = dexieDatabaseName();
  const repository = new DexieSaveRepository({ databaseName });
  const corruptor = new Dexie(databaseName);
  corruptor.version(1).stores({ records: '++id' });
  corruptor.version(2).stores({ records: '++id', metadata: '&key' });
  try {
    const original = makeEnvelope('2025-01-01', 'original');
    const replacement = makeEnvelope('2025-01-02', 'replacement');
    await repository.commit(original, 0, null);
    await corruptor.open();
    await corruptor.table('metadata').put({ key: 'head', revision: 1, checksum: null });

    await assert.rejects(repository.commit(replacement, 1, original.checksum), /metadata/i);
    assert.deepEqual(await repository.readAll(), [original]);
  } finally {
    corruptor.close();
    repository.close();
    await Dexie.delete(databaseName);
  }
});

test('rejects a stale conditional writer without replacing the newer save', async () => {
  const repository = new InMemorySaveRepository();
  const older = makeEnvelope('2025-01-01', 'older');
  const newer = makeEnvelope('2025-01-02', 'newer');
  const initial = await repository.readSnapshot();

  await repository.commit(newer, initial.revision, initial.checksum);

  await assert.rejects(repository.commit(older, initial.revision, initial.checksum), /stale/i);
  const current = await repository.readSnapshot();
  assert.equal(current.envelope?.checksum, newer.checksum);
  assert.equal(current.revision, 1);
});

test('stale conflict preserves the newer valid envelope and unrelated corrupt record', async () => {
  const repository = new InMemorySaveRepository();
  const older = makeEnvelope('2025-01-01', 'older');
  const newer = makeEnvelope('2025-01-02', 'newer');
  const corrupt = { kind: 'SaveEnvelope', checksum: 'raw-corrupt-record' };
  const initial = await repository.readSnapshot();

  await repository.commit(newer, initial.revision, initial.checksum);
  await repository.appendRaw(corrupt);

  await assert.rejects(repository.commit(older, initial.revision, initial.checksum), /stale/i);
  assert.deepEqual(await repository.readAll(), [newer, corrupt]);
  assert.deepEqual(await repository.readSnapshot(), {
    envelope: newer,
    revision: 1,
    checksum: newer.checksum,
  });
});

test('conditional commit rollback preserves the valid save, corrupt record, and coordination metadata', async () => {
  const repository = new InMemorySaveRepository();
  const committed = makeEnvelope('2025-01-01', 'committed');
  const replacement = makeEnvelope('2025-01-02', 'replacement');
  const corrupt = { raw: 'torn record' };

  await repository.commit(committed, 0, null);
  await repository.appendRaw(corrupt);
  const before = await repository.readSnapshot();
  const recordsBefore = await repository.readAll();
  repository.crashNextReplacement(new Error('simulated failure after staging'));

  await assert.rejects(repository.commit(replacement, before.revision, before.checksum), /simulated failure/);
  assert.deepEqual(await repository.readAll(), recordsBefore);
  assert.deepEqual(await repository.readSnapshot(), before);
});

test('rejects checksum ABA even when the current checksum returns to the stale checksum', async () => {
  const repository = new InMemorySaveRepository();
  const original = makeEnvelope('2025-01-01', 'original');
  const changed = makeEnvelope('2025-01-02', 'changed');
  const initial = await repository.readSnapshot();

  await repository.commit(original, initial.revision, initial.checksum);
  await repository.commit(changed, 1, original.checksum);
  await repository.commit(original, 2, changed.checksum);

  const current = await repository.readSnapshot();
  assert.equal(current.checksum, original.checksum);
  assert.equal(current.revision, 3);
  await assert.rejects(repository.commit(changed, initial.revision, initial.checksum), /stale/i);
  assert.deepEqual(await repository.readSnapshot(), current);
});

test('persists SaveEnvelope records across a Dexie repository reopen', async () => {
  const databaseName = dexieDatabaseName();
  const firstRepository = new DexieSaveRepository({ databaseName });
  const first = makeEnvelope('2025-01-01', 'first');
  const second = makeEnvelope('2025-01-02', 'second');

  try {
    const policy = new AutosavePolicy(firstRepository, { commandInterval: 2 });
    assert.equal(await policy.maybeAutosave(first), false);
    assert.equal(await policy.maybeAutosave(second), true);
    firstRepository.close();

    const reopenedRepository = new DexieSaveRepository({ databaseName });
    try {
      const loaded = requireEnvelope(await loadLatestValidSave(reopenedRepository));
      assert.equal(loaded.gameDate, '2025-01-02');
      assert.deepEqual(loaded.snapshot, { marker: 'second', treasury: 100 });
    } finally {
      reopenedRepository.close();
    }
  } finally {
    await Dexie.delete(databaseName);
  }
});
