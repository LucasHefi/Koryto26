import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, symlinkSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { test } from 'node:test';
import { runSimulation } from '../../packages/app-integration/src/simulation.ts';
import { STRATEGIES, chooseAction } from './strategies/index.mjs';
import { compareReplay, createInvariantChecker, runBenchmarkJob } from './benchmark-job.mjs';
import { aggregate, createMatrix, fingerprintSources, LIMITS, parseArgs, readBoundedSource, readIdentities, runBenchmark, runPool, SOURCE_LIMITS, validChildReport } from './benchmark.mjs';

const runner = resolve(import.meta.dirname, 'benchmark.mjs');
const environment = { ...process.env, NODE_OPTIONS: '', NODE_NO_WARNINGS: '1' };
const baseArgs = ['--suite', 'baseline', '--seed-count', '1', '--modes', 'standard', '--strategies', 'services-v1'];
const job = { index: 0, mode: 'standard', strategy: 'services-v1', seed: 0, initialDate: '1993-02-02', maxActions: 2048 };
let cachedStandard;
const standard = () => cachedStandard ??= runBenchmarkJob(job);
const clone = (value) => structuredClone(value);

function cli(args) {
  const result = spawnSync(process.execPath, ['--experimental-strip-types', runner, ...args], { encoding: 'utf8', env: environment, timeout: 120000, maxBuffer: 16 * 1024 * 1024 });
  assert.equal(result.error, undefined, 'CLI must finish within the external test deadline');
  assert.equal(result.signal, null);
  return result;
}
function command(source) { return { command: process.execPath, args: ['-e', source] }; }
function printReport(report) { return command(`process.stdout.write(${JSON.stringify(JSON.stringify(report))})`); }
function temporary(callback) {
  const root = mkdtempSync(join(tmpdir(), 'k26-benchmark-'));
  try { return callback(root); } finally { rmSync(root, { force: true, recursive: true }); }
}

test('baseline matrix fixes common seeds, date, named policies and bounded defaults', () => {
  const options = parseArgs(['--suite', 'baseline']); const matrix = createMatrix(options);
  assert.equal(matrix.length, 800);
  assert.equal(options.workers, 2);
  assert.equal(options.initialDate, '1993-02-02');
  assert.deepEqual(options.modes, ['mandate', 'crisis']);
  for (const mode of options.modes) for (const strategy of options.strategies) assert.deepEqual(matrix.filter((entry) => entry.mode === mode && entry.strategy === strategy).map((entry) => entry.seed), Array.from({ length: 100 }, (_, index) => index));
  const all = parseArgs(['--suite', 'baseline', '--modes', 'sandbox,career,crisis,mandate,standard']);
  assert.equal(createMatrix(all).length, 2000);
  assert.deepEqual(all.modes, ['standard', 'mandate', 'crisis', 'career', 'sandbox']);
  assert.equal(new Set(STRATEGIES.map((entry) => entry.id)).size, 4);
  assert.ok(STRATEGIES.every((entry) => entry.id.endsWith('-v1') && entry.version === 1 && entry.label.startsWith('Fictional')));
});

test('strict arguments reject duplicates, unknowns, bad dates and every budget overflow', () => {
  const invalid = [[], ['--help', '--suite', 'baseline'], ['--suite', 'other'], ['--suite'], ['--suite', 'baseline', '--unknown', '1'], ['--suite', 'baseline', '--suite', 'baseline'],
    [...baseArgs, '--modes', 'mandate'], ['--suite', 'baseline', '--modes', 'mandate,mandate'], ['--suite', 'baseline', '--strategies', 'unknown-v1'],
    ['--suite', 'baseline', '--max-jobs', '799'], [...baseArgs, '--date', '1993-02-30'], [...baseArgs, '--date', '0000-01-01'], ['--suite', 'baseline', '--date', '9994-10-02']];
  const flags = { seedCount: '--seed-count', maxJobs: '--max-jobs', workers: '--workers', maxActions: '--max-actions', jobTimeoutMs: '--job-timeout-ms', batchTimeoutMs: '--batch-timeout-ms', outputLimitBytes: '--output-limit-bytes' };
  for (const [key, maximum] of Object.entries(LIMITS)) for (const value of ['0', '-1', '1.5', '1e2', 'NaN', '9007199254740992', String(maximum + 1)]) invalid.push(['--suite', 'baseline', flags[key], value]);
  for (const args of invalid) assert.throws(() => parseArgs(args), undefined, JSON.stringify(args));
  assert.equal(parseArgs([...baseArgs, '--max-jobs', '1', '--max-actions', '1', '--job-timeout-ms', '1', '--batch-timeout-ms', '1', '--output-limit-bytes', '1']).maxJobs, 1);
  assert.equal(parseArgs(['--suite', 'baseline', '--modes', 'standard', '--date', '9998-01-01']).initialDate, '9998-01-01');
});

test('CLI help lists budgets, replay, provenance and failures; invalid CLI starts no jobs', () => {
  const help = cli(['--help']); assert.equal(help.status, 0); assert.equal(help.stderr, '');
  for (const token of ['--seed-count', '--modes', '--strategies', '--date', '--workers', '--max-jobs', '--max-actions', '--job-timeout-ms', '--batch-timeout-ms', '--output-limit-bytes', 'SIGINT', 'SIGTERM', '8388608', '256', 'KiB', 'fictional', 'defeat']) assert.ok(help.stdout.includes(token), token);
  for (const args of [['--suite', 'unknown'], ['--suite', 'baseline', '--seed-count', '101'], ['--suite', 'baseline', '--max-jobs', '799']]) {
    const result = cli(args); assert.equal(result.status, 2); assert.equal(result.stdout, ''); assert.ok(result.stderr.length < 200);
  }
});

test('strategies use available public choices, adapt levels/resources, and explicitly count deterministic fallback', () => {
  const policies = ['education', 'stability', 'investment', 'relief', 'maintain'].map((choice) => ({ intent: 'policy', choice }));
  const publicProjection = { schemaVersion: 2, levels: { education: 0, stability: 0, investment: 0, relief: 0 }, actions: policies };
  assert.deepEqual(STRATEGIES.map((strategy) => chooseAction(strategy.id, publicProjection).action.choice), ['education', 'stability', 'investment', 'relief']);
  for (const strategy of STRATEGIES) {
    const first = chooseAction(strategy.id, publicProjection);
    assert.deepEqual(chooseAction(strategy.id, publicProjection), first);
    assert.ok(publicProjection.actions.some((entry) => entry.intent === first.action.intent && entry.choice === first.action.choice));
  }
  assert.equal(chooseAction('services-v1', { ...publicProjection, levels: { ...publicProjection.levels, education: 2 } }).action.choice, 'investment');
  assert.equal(chooseAction('services-v1', { schemaVersion: 2, levels: {}, actions: [{ intent: 'campaign', choice: 'rest' }] }).action.choice, 'rest');
  const unsupported = { schemaVersion: 2, levels: {}, actions: [{ intent: 'next', choice: 'retire' }, { intent: 'future-choice', choice: 'z' }, { intent: 'future-choice', choice: 'a' }] };
  const fallback = chooseAction('services-v1', unsupported);
  assert.deepEqual(fallback, { action: { intent: 'future-choice', choice: 'a' }, fallback: true });
  assert.deepEqual(chooseAction('services-v1', { ...unsupported, actions: [...unsupported.actions].reverse() }), fallback);
  assert.deepEqual(chooseAction('services-v1', { ...unsupported, actions: [unsupported.actions[0]] }), { action: null, fallback: false });
});

test('generation is deterministic and fresh replay checks every accepted hash/date plus final public projection', { timeout: 60000 }, async () => {
  const first = await standard(); const second = await runBenchmarkJob(job);
  assert.deepEqual(first.result, second.result);
  assert.equal(first.result.status, 'completed');
  assert.equal(first.result.metrics.round, 4);
  assert.equal(first.result.metrics.goals.value, null);
  assert.match(first.result.metrics.goals.reason, /schema 1/);
  assert.equal(first.result.metrics.regions.value, null);
  assert.equal(first.result.metrics.realGdp.value, null);
  assert.equal(first.result.checks.invariants.monthlyAccounts.value, null);
  assert.match(first.result.traceDigest, /^sha256:[a-f0-9]{64}$/);
  assert.ok(first.performance.maxRSS.value > 0);
  assert.equal(first.performance.maxRSS.unit, 'KiB');
  assert.equal(first.result.performance, undefined);
  assert.equal(first.result.projection, undefined);
  const replay = await runSimulation(first.result.plan);
  assert.deepEqual(compareReplay(replay.trace, replay.projection, replay), { trace: true, finalProjection: true });
  const changedTrace = clone(replay.trace); changedTrace[1].date = '1993-02-03';
  assert.equal(compareReplay(changedTrace, replay.projection, replay).trace, false);
  const changedHash = clone(replay.trace); changedHash[1].stateHash = 'fnv1a64:0000000000000000';
  assert.equal(compareReplay(changedHash, replay.projection, replay).trace, false);
  const changedFinal = clone(replay.projection); changedFinal.society.trust += 1;
  assert.equal(compareReplay(replay.trace, changedFinal, replay).finalProjection, false);
  assert.equal(validChildReport(first, job), true);
});

test('all four policies complete mandate and crisis native horizons with public metrics and accounting checks', { timeout: 180000 }, async () => {
  const policyPlans = new Set();
  for (const mode of ['mandate', 'crisis']) for (const strategy of STRATEGIES) {
    const report = await runBenchmarkJob({ ...job, mode, strategy: strategy.id });
    const result = report.result; assert.equal(result.status, 'completed', `${mode}/${strategy.id}: ${JSON.stringify(result.checks)}`);
    assert.equal(result.metrics.round, 12);
    assert.equal(result.metrics.totalRounds, 12);
    assert.equal(result.metrics.fallbackCount, 0);
    assert.equal(result.metrics.goals.value.length > 0, true);
    assert.equal(result.metrics.regions.value.length, 3);
    assert.ok(result.metrics.regions.value.every((region) => Number.isFinite(region.change.services) && Number.isFinite(region.change.prosperity)));
    assert.ok(Number.isFinite(result.metrics.regions.distribution.services.populationWeightedMean));
    assert.ok(Number.isFinite(result.metrics.realGdp.value));
    assert.ok(Number.isFinite(result.metrics.inflationBps));
    assert.ok(Number.isFinite(result.metrics.unemploymentBps));
    assert.ok(Number.isFinite(result.metrics.balance));
    assert.deepEqual(result.checks.invariants.monthlyAccounts.months, Array.from({ length: 12 }, (_, index) => index + 1));
    for (const check of ['inflows', 'outflows', 'closing', 'conservation', 'nominalGdp', 'debtContinuity', 'openingContinuity', 'ledgerFunded', 'disposableIncome']) assert.ok(result.checks.invariants.counts[check] > 0, check);
    assert.equal(validChildReport(report, { ...job, mode, strategy: strategy.id }), true);
    if (mode === 'mandate') policyPlans.add(JSON.stringify(result.plan.actions));
  }
  assert.equal(policyPlans.size, 4);
});

test('career and sandbox continue through all 36 months without retiring or shortening their native horizon', { timeout: 180000 }, async () => {
  for (const mode of ['career', 'sandbox']) {
    const report = await runBenchmarkJob({ ...job, mode });
    assert.equal(report.result.status, 'completed', mode);
    assert.equal(report.result.metrics.round, 36);
    assert.equal(report.result.metrics.totalRounds, 36);
    assert.equal(report.result.checks.invariants.monthlyAccounts.value, 36);
    assert.ok(report.result.plan.actions.every((action) => !(action.intent === 'next' && action.choice === 'retire')));
  }
});

test('monthly accounting tampering is detected without trusting conserved:true or engine validators', { timeout: 60000 }, async () => {
  const generated = await runBenchmarkJob({ ...job, mode: 'mandate' }); const plan = generated.result.plan;
  const firstSettlement = plan.actions.findIndex((action) => action.intent === 'advance' && action.choice === 'month');
  const initial = (await runSimulation({ ...plan, actions: plan.actions.slice(0, 1) })).projection;
  const monthly = (await runSimulation({ ...plan, actions: plan.actions.slice(0, firstSettlement + 1) })).projection;
  assert.equal(monthly.fiscal.accounts.month, 1);
  const clean = createInvariantChecker(); clean.observe(initial); clean.observe(monthly); clean.observe(monthly);
  assert.equal(clean.result().status, 'passed');
  assert.equal(clean.result().monthlyAccounts.value, 1, 'same monthly account must be counted only once');
  const corruptions = [
    ['inflows', (p) => { p.fiscal.accounts.sectors[0].inflows += 1; }],
    ['outflows', (p) => { p.fiscal.accounts.sectors[0].outflows += 1; }],
    ['net', (p) => { p.fiscal.accounts.sectors[0].net += 1; }],
    ['closing', (p) => { p.fiscal.accounts.sectors[0].closing += 1; }],
    ['cashBefore', (p) => { p.fiscal.accounts.cashBefore += 1; }],
    ['cashAfter', (p) => { p.fiscal.accounts.cashAfter += 1; }],
    ['openingContinuity', (p) => { p.fiscal.accounts.sectors[0].opening += 1; }],
    ['treasuryCash', (p) => { p.economy.treasury += 1; }],
    ['debtBonds', (p) => { p.economy.bankGovernmentBonds += 1; }],
    ['nominalGdp', (p) => { p.economy.nominalGdp += 1; }],
    ['realGdp', (p) => { p.economy.realGdp += 1; }],
    ['gdp', (p) => { p.economy.gdp += 1; }],
    ['balance', (p) => { p.economy.balance += 1; }],
    ['currentAccount', (p) => { p.economy.currentAccount += 1; }],
    ['debtRatio', (p) => { p.economy.debtToGdpBps += 1; }],
    ['borrowing', (p) => { p.fiscal.accounts.borrowing += 1; }],
    ['debtRepayment', (p) => { p.fiscal.accounts.debtRepayment += 1; }],
    ['interest', (p) => { p.fiscal.accounts.interest += 1; }],
    ['disposableIncome', (p) => { p.fiscal.accounts.disposableIncome += 1; }],
    ['debtContinuity', (p) => { p.economy.publicDebt += 1; p.economy.bankGovernmentBonds += 1; }],
    ['ledgerFunded', (p) => { p.fiscal.accounts.flows[0].amount = 1000000000; }],
  ];
  for (const [expected, mutate] of corruptions) {
    const changed = clone(monthly); mutate(changed); assert.equal(changed.fiscal.accounts.conserved, true);
    const checker = createInvariantChecker(); checker.observe(initial); checker.observe(changed);
    assert.equal(checker.result().status, 'failed', expected);
    assert.ok(checker.result().failures.some((failure) => failure.name === expected), expected);
  }
});

test('worker output validation rejects false completed claims and inconsistent accepted counters', async () => {
  const report = await standard();
  const corruptions = [
    (r) => { r.result.checks.replay.status = 'failed'; },
    (r) => { delete r.result.checks; },
    (r) => { r.result.checks.replay.finalProjection = false; },
    (r) => { r.result.checks.invariants.failed = 1; },
    (r) => { r.result.checks.invariants.counts = {}; },
    (r) => { r.result.metrics = null; },
    (r) => { r.result.acceptedActionCount -= 1; },
    (r) => { r.result.rejectedActionCount = 1; },
    (r) => { r.result.metrics.actionCount = 0; },
    (r) => { r.result.plan.seed += 1; },
    (r) => { r.result.plan.actions[0].choice = 'mandate'; },
    (r) => { r.performance.maxRSS.unit = 'bytes'; },
    (r) => { r.result.traceDigest = 'not-a-digest'; },
  ];
  for (const mutate of corruptions) { const changed = clone(report); mutate(changed); assert.equal(validChildReport(changed, job), false); }
  const falsePass = clone(report); falsePass.result.checks.replay.status = 'failed';
  const options = parseArgs(baseArgs);
  const pool = await runPool(createMatrix(options), options, { commandFor: () => printReport(falsePass) });
  assert.equal(pool.slots[0].result.status, 'invalid-output');
});

test('source identity reads exact save labels; manifest hashes paths and untracked source content', () => {
  const identity = readIdentities();
  assert.deepEqual(identity.standard, { campaignSchemaVersion: 1, engineVersion: 'campaign-1', scenarioPackId: 'synthetic-campaign-1', scenarioPackHash: 'synthetic:campaign-1', rulePackVersion: 'fictional-campaign-1', provenance: 'simulated', dataLabel: 'fictional synthetic data; no historical calibration', source: 'apps/game/src/game-save.ts#gameSaveIdentity' });
  assert.equal(identity.mandate.engineVersion, 'mandate-2');
  assert.equal(identity.crisis.scenarioPackId, 'fictional-mandate-2-crisis');
  assert.equal(identity.career.scenarioPackHash, 'synthetic:mandate-2:career');
  assert.equal(identity.sandbox.rulePackVersion, 'fictional-republic-2');
  const actual = fingerprintSources();
  assert.deepEqual(actual, fingerprintSources());
  for (const path of ['packages/app-integration/src/simulation.ts', 'tools/simulation/benchmark.mjs', 'tools/simulation/benchmark-job.mjs', 'tools/simulation/strategies/index.mjs', 'apps/game/src/game-save.ts', 'pnpm-lock.yaml']) assert.ok(actual.manifest.some((entry) => entry.path === path), path);
  assert.deepEqual(actual.manifest.map((entry) => entry.path), actual.manifest.map((entry) => entry.path).sort());
  temporary((root) => {
    for (const directory of ['packages/example/src', 'tools/simulation', 'apps/game/src']) mkdirSync(join(root, directory), { recursive: true });
    for (const path of ['packages/example/src/untracked.ts', 'tools/simulation/tool.mjs', 'apps/game/src/game-save.ts', 'package.json']) writeFileSync(join(root, path), 'one');
    const before = fingerprintSources(root);
    writeFileSync(join(root, 'packages/example/src/untracked.ts'), 'two');
    assert.notEqual(fingerprintSources(root).digest, before.digest);
    writeFileSync(join(root, 'packages/example/src/additional.ts'), 'two');
    assert.equal(fingerprintSources(root).fileCount, before.fileCount + 1);
    symlinkSync(join(root, 'package.json'), join(root, 'tools/simulation/link.mjs'));
    assert.throws(() => fingerprintSources(root), /symlink/);
    assert.throws(() => readBoundedSource(join(root, 'tools/simulation/link.mjs')));
    assert.throws(() => readBoundedSource(join(root, 'tools/simulation')));
    const oversized = join(root, 'oversized'); writeFileSync(oversized, Buffer.alloc(SOURCE_LIMITS.fileBytes + 1));
    assert.throws(() => readBoundedSource(oversized), /oversized/);
  });
});

test('real child process timeouts escalate to SIGKILL and preserve every queued slot on batch timeout', { timeout: 15000 }, async () => {
  const options = { ...parseArgs(baseArgs), workers: 1, seedCount: 3, jobTimeoutMs: 1000, batchTimeoutMs: 5000 };
  const jobs = createMatrix(options);
  const waitCommand = () => command('process.on("SIGTERM",()=>{});setInterval(()=>{},1000)');
  const timed = await runPool(jobs.slice(0, 1), options, { commandFor: waitCommand });
  assert.equal(timed.slots[0].result.status, 'job-timeout');
  assert.equal(timed.slots[0].performance.signal, 'SIGKILL');
  assert.ok(timed.slots[0].performance.elapsedMs < 4000);
  const batch = await runPool(jobs, { ...options, batchTimeoutMs: 500, jobTimeoutMs: 10000 }, { commandFor: waitCommand });
  assert.equal(batch.stopReason, 'batch-timeout');
  assert.equal(batch.slots.length, 3);
  assert.ok(batch.slots.every((slot) => slot.result.status === 'batch-timeout'));
  assert.deepEqual(batch.slots.map((slot) => slot.started), [true, false, false]);
  assert.equal(batch.slots[0].performance.signal, 'SIGKILL');
});

test('output cap applies jointly to real stdout/stderr and nonzero/invalid children remain failures', { timeout: 10000 }, async () => {
  const options = { ...parseArgs(baseArgs), outputLimitBytes: 32 }; const jobs = createMatrix(options);
  const over = await runPool(jobs, options, { commandFor: () => command('process.stdout.write("a".repeat(20));process.stderr.write("b".repeat(20));setInterval(()=>{},1000)') });
  assert.equal(over.slots[0].result.status, 'output-limit');
  assert.ok(over.slots[0].performance.outputBytes > 32);
  const nonzero = await runPool(jobs, options, { commandFor: () => command('process.exitCode=7') });
  assert.equal(nonzero.slots[0].result.status, 'child-error');
  assert.equal(nonzero.slots[0].performance.exitCode, 7);
  const malformed = await runPool(jobs, options, { commandFor: () => command('process.stdout.write("{")') });
  assert.equal(malformed.slots[0].result.status, 'invalid-output');
  const missing = await runPool(jobs, options, { commandFor: () => ({ command: '/nonexistent-k26-child', args: [] }) });
  assert.equal(missing.slots[0].result.status, 'spawn-error');
  assert.equal(missing.slots[0].started, false);
});

test('cancelled-before-launch pool retains all jobs and completion denominator', async () => {
  const options = { ...parseArgs(baseArgs), seedCount: 3 }; const controller = new AbortController(); controller.abort();
  let launches = 0;
  const pool = await runPool(createMatrix(options), options, { signal: controller.signal, commandFor: () => { launches += 1; return command(''); } });
  assert.equal(launches, 0);
  assert.equal(pool.slots.length, 3);
  assert.ok(pool.slots.every((slot) => slot.result.status === 'cancelled' && !slot.started && slot.result.metrics === null));
  assert.deepEqual(aggregate(pool.slots).completion, { numerator: 0, denominator: 3 });
});

test('source drift fails a batch even when its real child returns a checked completion', async () => {
  const options = parseArgs(baseArgs); const sample = await standard(); let reads = 0;
  const report = await runBenchmark(options, { commandFor: () => printReport(sample), identities: () => readIdentities(), fingerprint: () => ({ digest: reads++ === 0 ? 'before' : 'after', manifest: [] }) });
  assert.equal(report.aggregate.completion.numerator, 1);
  assert.equal(report.results[0].result.status, 'completed');
  assert.equal(report.source.status, 'failed'); assert.equal(report.status, 'failed');
  assert.equal(report.source.afterDigest, 'after');
  assert.ok(report.execution.jobs[0].maxRSS.value > 0);
  assert.equal(report.results[0].performance, undefined);
});

test('aggregation separates defeat from harness failure and exposes every numerator/denominator', async () => {
  const report = clone(await standard()); report.result.metrics.ending = { result: 'defeat' };
  const slots = [{ ...job, started: true, ...report }, { ...job, index: 1, started: false, result: { status: 'cancelled', metrics: null } }];
  const summary = aggregate(slots);
  assert.deepEqual(summary.completion, { numerator: 1, denominator: 2 });
  assert.equal(summary.statuses.cancelled, 1);
  assert.deepEqual(summary.endings, { counts: { defeat: 1 }, denominator: 1 });
  assert.equal(summary.means.completedSampleSize, 1);
  assert.equal(summary.means.values.services.denominator, 1);
  assert.equal(summary.means.values.services.numerator, report.result.metrics.services);
  assert.equal(summary.means.values.realGdp.denominator, 0);
  assert.equal(summary.means.values.realGdp.mean, null);
});

test('CLI writes complete failed reports for action, job, batch and output limits', { timeout: 30000 }, () => {
  for (const [flag, expected] of [['--max-actions', 'action-limit'], ['--job-timeout-ms', 'job-timeout'], ['--batch-timeout-ms', 'batch-timeout'], ['--output-limit-bytes', 'output-limit']]) {
    const result = cli([...baseArgs, flag, '1']); assert.equal(result.status, 1, flag);
    const report = JSON.parse(result.stdout); assert.equal(report.status, 'failed'); assert.equal(report.results.length, 1);
    assert.equal(report.results[0].result.status, expected, flag);
    assert.equal(report.aggregate.completion.denominator, 1);
    assert.equal(report.aggregate.completion.numerator, 0);
  }
});

async function waitForChildren(pid) {
  const deadline = Date.now() + 10000;
  while (Date.now() < deadline) {
    const children = readFileSync(`/proc/${pid}/task/${pid}/children`, 'utf8').trim();
    if (children) return children.split(/\s+/).map(Number);
    await delay(10);
  }
  throw new Error('CLI did not launch its worker before the test deadline.');
}
test('real CLI SIGINT/SIGTERM stop and reap active children, retaining unstarted matrix slots', { timeout: 30000, skip: process.platform !== 'linux' }, async () => {
  for (const signal of ['SIGINT', 'SIGTERM']) {
    const child = spawn(process.execPath, ['--experimental-strip-types', runner, '--suite', 'baseline', '--seed-count', '2', '--workers', '1'], { env: environment, stdio: ['ignore', 'pipe', 'pipe'] });
    const output = []; const errors = []; child.stdout.on('data', (data) => output.push(data)); child.stderr.on('data', (data) => errors.push(data));
    const exit = new Promise((done, reject) => { child.on('error', reject); child.on('close', (code, closedSignal) => done({ code, signal: closedSignal })); });
    let pids = [];
    try {
      pids = await waitForChildren(child.pid); child.kill(signal);
      const result = await exit;
      assert.deepEqual(result, { code: 1, signal: null });
      const report = JSON.parse(Buffer.concat(output).toString('utf8'));
      assert.equal(report.status, 'failed'); assert.equal(report.execution.stopReason, 'cancelled');
      assert.equal(report.matrix.jobCount, 16); assert.equal(report.results.length, 16);
      assert.ok(report.results.some((slot) => slot.started)); assert.ok(report.results.some((slot) => !slot.started));
      assert.ok(report.results.every((slot) => slot.result.status === 'cancelled'));
      for (const pid of pids) assert.throws(() => process.kill(pid, 0), { code: 'ESRCH' }, `worker ${pid} must be reaped`);
      assert.ok(Buffer.concat(errors).length < 10000);
    } finally {
      if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
      for (const pid of pids) { try { process.kill(pid, 'SIGKILL'); } catch (error) { if (error.code !== 'ESRCH') throw error; } }
    }
  }
});
