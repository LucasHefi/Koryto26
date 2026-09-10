import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { test } from 'node:test';
import { DEMO_MODES, MAX_PLAN_BYTES } from './run.mjs';

const runner = resolve(import.meta.dirname, 'run.mjs');
const base = { schemaVersion: 1, seed: 260426, initialDate: '1993-02-02', actions: [{ intent: 'start', choice: 'standard' }] };

function cli(args) {
  const result = spawnSync(process.execPath, ['--experimental-strip-types', runner, ...args], {
    encoding: 'utf8', env: { ...process.env, NODE_NO_WARNINGS: '1' }, timeout: 120_000, maxBuffer: 4 * 1024 * 1024,
  });
  assert.equal(result.error, undefined, 'CLI must finish within its time and output limits');
  assert.equal(result.signal, null);
  return result;
}

function withPlan(contents, callback) {
  const directory = mkdtempSync(join(tmpdir(), 'k26-simulation-'));
  const path = join(directory, 'plan.json');
  try { writeFileSync(path, typeof contents === 'string' || Buffer.isBuffer(contents) ? contents : JSON.stringify(contents)); return callback(path); }
  finally { rmSync(directory, { recursive: true, force: true }); }
}

test('help documents fictional offline demos, bounded input and replay', () => {
  const result = cli(['--help']);
  assert.equal(result.status, 0);
  assert.equal(result.stderr, '');
  for (const mode of DEMO_MODES) assert.ok(result.stdout.includes(mode));
  assert.match(result.stdout, /fiktivní/i);
  assert.match(result.stdout, /--plan/);
  assert.match(result.stdout, /paused/);
});

test('malformed options are rejected before running with no JSON or private paths', () => {
  for (const args of [[], ['--unknown'], ['--demo'], ['--demo', 'real'], ['--demo', 'standard', '--demo', 'mandate'],
    ['--demo', 'standard', '--plan', '/private-plan.json'], ['--plan', '/private-plan.json', '--seed', '2'],
    ['--plan', '/private-plan.json', '--date', '1993-01-01'], ['--demo', 'standard', '--seed', '-1'],
    ['--demo', 'standard', '--seed', '9007199254740992'], ['--demo', 'standard', '--seed', '1e3'],
    ['--demo', 'mandate', '--date', '1993-02-30']]) {
    const result = cli(args);
    assert.equal(result.status, 2, JSON.stringify(args));
    assert.equal(result.stdout, '');
    assert.ok(result.stderr.length > 0);
    assert.ok(!result.stderr.includes('/private-plan.json'));
    assert.ok(!result.stderr.includes(runner));
  }
});

test('plan files must be readable, bounded UTF-8 JSON with a valid complete shape', () => {
  const missing = cli(['--plan', '/nonexistent-private-directory/secret.json']);
  assert.equal(missing.status, 2);
  assert.equal(missing.stdout, '');
  assert.ok(!missing.stderr.includes('/nonexistent-private-directory'));
  const directory = cli(['--plan', tmpdir()]);
  assert.equal(directory.status, 2);
  assert.match(directory.stderr, /běžný soubor/);
  for (const input of ['{', Buffer.from([0xff]), ' '.repeat(MAX_PLAN_BYTES + 1), { ...base, executable: 'process.exit(0)' },
    { ...base, actions: [{ intent: 'start', choice: 'standard' }, { intent: 'unknown', choice: 'unknown' }] }]) {
    withPlan(input, (path) => {
      const result = cli(['--plan', path]);
      assert.equal(result.status, 2);
      assert.equal(result.stdout, '');
      assert.ok(!result.stderr.includes(path));
    });
  }
});

test('a finite explicit plan pauses without inventing further player decisions', () => {
  withPlan(base, (path) => {
    const first = cli(['--plan', path]);
    const second = cli(['--plan', path]);
    assert.equal(first.status, 0);
    assert.equal(first.stderr, '');
    assert.equal(first.stdout, second.stdout);
    const report = JSON.parse(first.stdout);
    assert.equal(report.status, 'paused');
    assert.deepEqual(report.plan, base);
    assert.equal(report.trace.length, 1);
    assert.equal(report.projection.phase, 'agenda');
    assert.equal(report.provenance, 'simulated');
    assert.match(report.trace[0].stateHash, /^fnv1a64:[a-f0-9]{16}$/);
    assert.equal(report.projection.cohorts, undefined);
    assert.equal(report.projection.seed, undefined);
    assert.equal(report.canonicalState, undefined);
  });
});

test('unavailable legal decisions stop with prior projection, JSON evidence and nonzero exit', () => {
  withPlan({ ...base, actions: [...base.actions, { intent: 'election', choice: 'run' }, { intent: 'policy', choice: 'investment' }] }, (path) => {
    const result = cli(['--plan', path]);
    assert.equal(result.status, 1);
    assert.match(result.stderr, /akci 1/);
    const report = JSON.parse(result.stdout);
    assert.equal(report.status, 'rejected');
    assert.equal(report.failure.index, 1);
    assert.equal(report.trace.length, 1);
    assert.equal(report.projection.phase, 'agenda');
    assert.equal(report.plan.actions.length, 3);
  });
});

test('all fictional demos finish and their exported plans replay to the same complete report', { timeout: 300_000 }, () => {
  for (const mode of DEMO_MODES) {
    const first = cli(['--demo', mode]);
    assert.equal(first.status, 0, first.stderr);
    assert.equal(first.stderr, '');
    const report = JSON.parse(first.stdout);
    assert.equal(report.status, 'completed', mode);
    assert.equal(report.projection.phase, 'complete');
    assert.equal(report.demo.id, 'fictional-public-services-v1');
    assert.equal(report.demo.mode, mode);
    assert.match(report.demo.label, /Fiktivní/);
    assert.deepEqual(report.plan.actions[0], { intent: 'start', choice: mode });
    assert.equal(report.trace.length, report.plan.actions.length);
    if (mode !== 'standard') {
      assert.equal(report.projection.round, mode === 'career' || mode === 'sandbox' ? 36 : 12);
      assert.equal(report.projection.mode, mode);
      assert.equal(report.projection.cohorts, undefined);
    }
    withPlan(report.plan, (path) => {
      const replay = cli(['--plan', path]);
      assert.equal(replay.status, 0, replay.stderr);
      const { demo, ...expected } = report;
      assert.deepEqual(JSON.parse(replay.stdout), expected, `${mode}: replay must preserve every hash and public result`);
    });
  }
});

test('demo seed and date are explicit and retained in replayable plan', () => {
  const result = cli(['--demo', 'standard', '--seed', '17', '--date', '2001-01-31']);
  assert.equal(result.status, 0, result.stderr);
  const report = JSON.parse(result.stdout);
  assert.equal(report.plan.seed, 17);
  assert.equal(report.plan.initialDate, '2001-01-31');
  assert.equal(report.trace[0].date, '2001-01-31');
});
