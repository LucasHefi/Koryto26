#!/usr/bin/env -S node --experimental-strip-types

import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readdirSync, lstatSync, openSync, closeSync, fstatSync, readSync, constants } from 'node:fs';
import { resolve, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { performance } from 'node:perf_hooks';
import { platform, arch, release, cpus, totalmem } from 'node:os';
import { STRATEGIES, STRATEGY_VERSION } from './strategies/index.mjs';

export const REPORT_VERSION = 1;
export const MODES = Object.freeze(['standard', 'mandate', 'crisis', 'career', 'sandbox']);
export const LIMITS = Object.freeze({ seedCount: 100, maxJobs: 2000, workers: 4, maxActions: 2048, jobTimeoutMs: 60000, batchTimeoutMs: 3600000, outputLimitBytes: 8 * 1024 * 1024 });
export const DEFAULTS = Object.freeze({ suite: 'baseline', seedCount: 100, modes: Object.freeze(['mandate', 'crisis']), strategies: Object.freeze(STRATEGIES.map((entry) => entry.id)), workers: 2, maxJobs: 2000, maxActions: 2048, jobTimeoutMs: 30000, batchTimeoutMs: 1800000, outputLimitBytes: LIMITS.outputLimitBytes, initialDate: '1993-02-02' });
export const SOURCE_LIMITS = Object.freeze({ files: 10000, fileBytes: 8 * 1024 * 1024, totalBytes: 64 * 1024 * 1024, depth: 24 });
const ROOT = resolve(import.meta.dirname, '../..');
const CHILD = resolve(import.meta.dirname, 'benchmark-job.mjs');
const hash = (value) => `sha256:${createHash('sha256').update(value).digest('hex')}`;
const STATUSES = Object.freeze(['completed', 'action-limit', 'no-action', 'rejected', 'replay-failed', 'invariant-failed', 'job-timeout', 'batch-timeout', 'cancelled', 'output-limit', 'child-error', 'invalid-output', 'spawn-error']);

export const HELP = `Koryto26 — deterministic fictional strategy benchmark (offline)

node --experimental-strip-types tools/simulation/benchmark.mjs --suite baseline --seed-count 100

--suite baseline          Required. Default matrix: mandate,crisis × four strategies × seeds 0..99.
--seed-count N            Common seeds 0..N-1; 1..100, default 100.
--modes LIST              Comma-separated subset of standard,mandate,crisis,career,sandbox.
                         Default mandate,crisis; native 4/12/12/36/36-month horizons.
--strategies LIST         Comma-separated subset of ${DEFAULTS.strategies.join(',')}.
--date YYYY-MM-DD         Simulated origin, default 1993-02-02; mode calendar bounds apply.
--workers N               Concurrent isolated children: 1..4, default 2.
--max-jobs N              Matrix ceiling: 1..2000, default 2000; excess rejected before launch.
--max-actions N           Actions per plan: 1..2048, default 2048. Exhaustion fails the job.
--job-timeout-ms N        Child wall time: 1..60000 ms, default 30000.
--batch-timeout-ms N      Pool wall time: 1..3600000 ms, default 1800000.
--output-limit-bytes N    Combined child stdout+stderr: 1..8388608 bytes, default 8388608.
--help, -h               Show this help (alone).

Each job uses a fresh Node process with --max-old-space-size=256 (MiB V8 old-space,
not total process memory). maxRSS is the child's process high-water mark in KiB;
timings and environment are separate from deterministic results. Source manifest:
at most 10000 files, 8 MiB/file, 64 MiB total, depth 24; source drift fails the batch.
SIGINT/SIGTERM and timeouts terminate children; all scheduled slots remain in JSON.
stdout: JSON report with replayable plans, trace/final-projection SHA-256 digests,
canonical final hashes, public metrics, checks, source identities and manifest.
stderr: bounded progress. Exit 0 = every job completed and checked; 1 = failed,
incomplete, cancelled or source drift; 2 = invalid CLI/configuration/startup.
Game defeat is a valid completed result. These fictional bundled strategies are
not calibrated historical evidence or isolated causal policy comparisons.
`;

export function parseArgs(args) {
  if (args.length === 1 && ['--help', '-h'].includes(args[0])) return { help: true };
  const names = { '--suite': 'suite', '--seed-count': 'seedCount', '--modes': 'modes', '--strategies': 'strategies', '--date': 'initialDate', '--workers': 'workers', '--max-jobs': 'maxJobs', '--max-actions': 'maxActions', '--job-timeout-ms': 'jobTimeoutMs', '--batch-timeout-ms': 'batchTimeoutMs', '--output-limit-bytes': 'outputLimitBytes' };
  const options = { ...DEFAULTS }; const seen = new Set();
  for (let index = 0; index < args.length; index += 2) {
    const flag = args[index]; const value = args[index + 1];
    if (!Object.hasOwn(names, flag) || seen.has(flag) || typeof value !== 'string' || value.length === 0 || value.startsWith('--')) throw new TypeError('Unknown, duplicate, or missing argument. Use --help.');
    seen.add(flag); options[names[flag]] = value;
  }
  if (!seen.has('--suite') || options.suite !== 'baseline') throw new TypeError('Specify --suite baseline.');
  for (const [key, maximum] of Object.entries(LIMITS)) {
    const value = String(options[key]);
    if (!/^\d+$/.test(value) || !Number.isSafeInteger(Number(value)) || Number(value) < 1 || Number(value) > maximum) throw new TypeError(`Invalid ${key}: expected 1..${maximum}.`);
    options[key] = Number(value);
  }
  for (const [key, allowed] of [['modes', MODES], ['strategies', DEFAULTS.strategies]]) {
    const values = typeof options[key] === 'string' ? options[key].split(',') : [...options[key]];
    if (values.length === 0 || new Set(values).size !== values.length || values.some((value) => !allowed.includes(value))) throw new TypeError(`Invalid ${key} subset.`);
    // Ordering is part of the manifest, fixed independently of CLI ordering.
    options[key] = allowed.filter((value) => values.includes(value));
  }
  const date = options.initialDate;
  const maximumDate = options.modes.every((mode) => mode === 'standard') ? '9998-01-01' : '9994-10-01';
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || date < '0001-01-01' || date > maximumDate || !Number.isFinite(Date.parse(`${date}T00:00:00Z`)) || new Date(`${date}T00:00:00Z`).toISOString().slice(0, 10) !== date) throw new TypeError('Invalid simulated origin date.');
  if (options.seedCount * options.modes.length * options.strategies.length > options.maxJobs) throw new TypeError('Matrix exceeds maxJobs.');
  return options;
}

export function createMatrix(options) {
  const jobs = [];
  for (const mode of options.modes) for (const strategy of options.strategies) for (let seed = 0; seed < options.seedCount; seed += 1) jobs.push({ index: jobs.length, mode, strategy, seed, initialDate: options.initialDate, maxActions: options.maxActions });
  return jobs;
}

/** Cap actual reads even if a regular source file grows after metadata inspection. */
export function readBoundedSource(path) {
  let descriptor;
  try {
    descriptor = openSync(path, constants.O_RDONLY | constants.O_NONBLOCK | (constants.O_NOFOLLOW ?? 0));
    const stat = fstatSync(descriptor);
    if (!stat.isFile() || stat.size > SOURCE_LIMITS.fileBytes) throw new Error('Unsupported or oversized source file.');
    const chunks = []; let bytes = 0;
    while (bytes <= SOURCE_LIMITS.fileBytes) {
      const chunk = Buffer.alloc(Math.min(65536, SOURCE_LIMITS.fileBytes + 1 - bytes));
      const count = readSync(descriptor, chunk, 0, chunk.length, null);
      if (count === 0) return Buffer.concat(chunks, bytes);
      bytes += count;
      if (bytes > SOURCE_LIMITS.fileBytes) throw new Error('Source grew beyond file limit.');
      chunks.push(chunk.subarray(0, count));
    }
    throw new Error('Source file limit exceeded.');
  } finally { if (descriptor !== undefined) closeSync(descriptor); }
}

/** Content fingerprint, including untracked runtime sources. Symlinks fail closed. */
export function fingerprintSources(root = ROOT) {
  const paths = []; let totalBytes = 0;
  const visit = (path, depth = 0) => {
    if (depth > SOURCE_LIMITS.depth) throw new Error('Source depth limit exceeded.');
    const stat = lstatSync(join(root, path));
    if (stat.isSymbolicLink()) throw new Error('Source symlinks are unsupported.');
    if (stat.isDirectory()) {
      const entries = readdirSync(join(root, path));
      if (entries.length > SOURCE_LIMITS.files) throw new Error('Source directory entry limit exceeded.');
      for (const entry of entries.sort()) visit(`${path}/${entry}`, depth + 1);
    } else if (stat.isFile()) {
      if (stat.size > SOURCE_LIMITS.fileBytes || paths.length >= SOURCE_LIMITS.files) throw new Error('Source file limit exceeded.');
      totalBytes += stat.size; if (totalBytes > SOURCE_LIMITS.totalBytes) throw new Error('Source total size limit exceeded.');
      paths.push(path);
    } else throw new Error('Unsupported source file type.');
  };
  const packages = readdirSync(join(root, 'packages'), { withFileTypes: true });
  if (packages.length > SOURCE_LIMITS.files) throw new Error('Source package limit exceeded.');
  for (const entry of packages.sort((a, b) => a.name < b.name ? -1 : a.name > b.name ? 1 : 0)) {
    if (entry.isSymbolicLink()) throw new Error('Source package symlink unsupported.');
    if (!entry.isDirectory()) continue;
    for (const suffix of ['src', 'package.json']) {
      const path = `packages/${entry.name}/${suffix}`;
      try { lstatSync(join(root, path)); } catch (error) { if (error.code === 'ENOENT') continue; throw error; }
      visit(path);
    }
  }
  visit('tools/simulation'); visit('apps/game/src/game-save.ts');
  for (const path of ['package.json', 'package-lock.json', 'pnpm-lock.yaml', 'pnpm-workspace.yaml']) {
    try { lstatSync(join(root, path)); } catch (error) { if (error.code === 'ENOENT' && path !== 'package.json') continue; throw error; }
    visit(path);
  }
  const manifest = paths.sort().map((path) => {
    // A bounded read also protects against a source file growing after lstat.
    const data = readBoundedSource(join(root, path));
    return { path, bytes: data.length, sha256: hash(data) };
  });
  totalBytes = manifest.reduce((total, entry) => total + entry.bytes, 0);
  if (totalBytes > SOURCE_LIMITS.totalBytes) throw new Error('Source grew beyond total size limit.');
  return { algorithm: 'sha256', digest: hash(JSON.stringify(manifest)), fileCount: manifest.length, totalBytes, limits: SOURCE_LIMITS, manifest };
}

export function readIdentities(root = ROOT) {
  const source = readBoundedSource(join(root, 'apps/game/src/game-save.ts')).toString('utf8');
  const classic = /engineVersion: '(campaign-[^']+)', scenarioPackId: '([^']+)', scenarioPackHash: '([^']+)', rulePackVersion: '([^']+)'/.exec(source);
  const mandate = /engineVersion: '(mandate-[^']+)', scenarioPackId: `([^`]+)`, scenarioPackHash: `([^`]+)`, rulePackVersion: '([^']+)'/.exec(source);
  if (!classic || !mandate || !mandate[2].includes('${start.choice}') || !mandate[3].includes('${start.choice}')) throw new Error('Source identity labels could not be read.');
  return Object.fromEntries(MODES.map((mode) => {
    const match = mode === 'standard' ? classic : mandate;
    return [mode, { campaignSchemaVersion: mode === 'standard' ? 1 : 2, engineVersion: match[1], scenarioPackId: match[2].replace('${start.choice}', mode), scenarioPackHash: match[3].replace('${start.choice}', mode), rulePackVersion: match[4], provenance: 'simulated', dataLabel: 'fictional synthetic data; no historical calibration', source: 'apps/game/src/game-save.ts#gameSaveIdentity' }];
  }));
}

function failedSlot(job, status, started, performanceData = null) {
  return { ...job, started, result: { status, generationStatus: null, failure: { code: status }, plan: null, acceptedActionCount: null, rejectedActionCount: null, traceDigest: null, finalHash: null, finalProjectionDigest: null, checks: null, metrics: null }, performance: performanceData };
}

/** A well-formed envelope cannot turn missing or failed worker evidence into PASS. */
export function validChildReport(parsed, job) {
  const result = parsed?.result; const timing = parsed?.performance; const plan = result?.plan;
  if (!result || !['completed', 'action-limit', 'no-action', 'rejected', 'replay-failed', 'invariant-failed'].includes(result.status)
    || !plan || plan.schemaVersion !== 1 || plan.seed !== job.seed || plan.initialDate !== job.initialDate
    || !Array.isArray(plan.actions) || plan.actions.length < 1 || plan.actions.length > job.maxActions
    || plan.actions[0]?.intent !== 'start' || plan.actions[0]?.choice !== job.mode
    || !plan.actions.every((action) => action !== null && typeof action === 'object' && typeof action.intent === 'string' && typeof action.choice === 'string')
    || !Number.isInteger(result.acceptedActionCount) || result.acceptedActionCount < 0 || result.acceptedActionCount > plan.actions.length
    || !Number.isInteger(result.rejectedActionCount) || result.rejectedActionCount < 0 || result.rejectedActionCount > 1
    || result.acceptedActionCount + result.rejectedActionCount !== plan.actions.length
    || !/^sha256:[a-f0-9]{64}$/.test(result.traceDigest)
    || result.acceptedActionCount > 0 && (!/^fnv1a64:[a-f0-9]{16}$/.test(result.finalHash) || !/^sha256:[a-f0-9]{64}$/.test(result.finalProjectionDigest))
    || !timing || ![timing.generationMs, timing.replayMs, timing.maxRSS?.value].every((value) => typeof value === 'number' && Number.isFinite(value) && value >= 0)
    || timing.maxRSS?.unit !== 'KiB') return false;
  if (result.status !== 'completed') return true;
  const replay = result.checks?.replay; const invariants = result.checks?.invariants; const metrics = result.metrics;
  return result.generationStatus === 'completed' && result.failure === null
    && result.rejectedActionCount === 0 && result.acceptedActionCount === plan.actions.length
    && replay?.status === 'passed' && replay.trace === true && replay.finalProjection === true && replay.statusMatches === true
    && invariants?.status === 'passed' && invariants.failed === 0 && Number.isInteger(invariants.passed) && invariants.passed > 0
    && Array.isArray(invariants.failures) && invariants.failures.length === 0 && invariants.failuresTruncated === false
    && invariants.counts !== null && typeof invariants.counts === 'object' && Object.keys(invariants.counts).length > 0
    && Object.values(invariants.counts).every((value) => Number.isInteger(value) && value > 0)
    && Object.values(invariants.counts).reduce((total, value) => total + value, 0) === invariants.passed
    && metrics !== null && typeof metrics === 'object' && metrics.actionCount === result.acceptedActionCount
    && Number.isInteger(metrics.fallbackCount) && metrics.fallbackCount >= 0 && metrics.fallbackCount < plan.actions.length
    && metrics.projectionSchemaVersion === (job.mode === 'standard' ? 1 : 2)
    && [metrics.gdp, metrics.debtToGdpBps, metrics.services, metrics.trust, metrics.approval].every(Number.isFinite)
    && ['victory', 'defeat', 'completed'].includes(metrics.ending?.result)
    && (job.mode === 'standard' ? invariants.monthlyAccounts?.value === null : Number.isInteger(invariants.monthlyAccounts?.value) && invariants.monthlyAccounts.value > 0);
}

/** Test injection supplies a child command, never a production CLI code option. */
export async function runPool(jobs, options, { signal, onProgress = () => {}, commandFor = (job) => ({ command: process.execPath, args: ['--experimental-strip-types', '--max-old-space-size=256', CHILD, JSON.stringify(job)] }) } = {}) {
  const slots = new Array(jobs.length); const active = new Set(); let cursor = 0; let stopReason = null;
  const stop = (reason) => { if (stopReason) return; stopReason = reason; for (const cancel of active) cancel(reason); };
  const abort = () => stop('cancelled');
  if (signal?.aborted) stop('cancelled'); else signal?.addEventListener('abort', abort, { once: true });
  const batchTimer = setTimeout(() => stop('batch-timeout'), options.batchTimeoutMs);
  const execute = (job) => new Promise((done) => {
    const startedAt = performance.now(); let child; let reason = null; let outputBytes = 0; const stdout = []; let timer; let killTimer; let settled = false;
    const cancel = (status) => {
      if (reason || settled) return; reason = status;
      child?.kill('SIGTERM');
      killTimer = setTimeout(() => child?.kill('SIGKILL'), 100);
    };
    const finish = (code, exitSignal) => {
      if (settled) return; settled = true; clearTimeout(timer); clearTimeout(killTimer); active.delete(cancel);
      const measurement = { elapsedMs: performance.now() - startedAt, outputBytes, exitCode: code, signal: exitSignal, pid: child?.pid ?? null, maxRSS: null };
      if (reason) { done(failedSlot(job, reason, child?.pid !== undefined, measurement)); return; }
      if (code !== 0) { done(failedSlot(job, 'child-error', true, measurement)); return; }
      try {
        const parsed = JSON.parse(Buffer.concat(stdout).toString('utf8'));
        if (!validChildReport(parsed, job)) throw new Error('Invalid child result.');
        done({ ...job, started: true, result: parsed.result, performance: { ...measurement, ...parsed.performance } });
      } catch { done(failedSlot(job, 'invalid-output', true, measurement)); }
    };
    try {
      const command = commandFor(job);
      child = spawn(command.command, command.args, { cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, NODE_OPTIONS: '', NODE_NO_WARNINGS: '1' } });
      active.add(cancel);
      const consume = (data, collect) => {
        outputBytes += data.length;
        if (outputBytes > options.outputLimitBytes) { cancel('output-limit'); return; }
        if (collect && !reason) stdout.push(data);
      };
      child.stdout.on('data', (data) => consume(data, true)); child.stderr.on('data', (data) => consume(data, false));
      child.on('error', () => { reason ??= 'spawn-error'; });
      child.on('close', finish);
      timer = setTimeout(() => cancel('job-timeout'), options.jobTimeoutMs);
    } catch { reason = 'spawn-error'; finish(null, null); }
  });
  try {
    await Promise.all(Array.from({ length: Math.min(options.workers, jobs.length) }, async () => {
      while (cursor < jobs.length && !stopReason) {
        const job = jobs[cursor++]; slots[job.index] = await execute(job); onProgress(slots[job.index], jobs.length);
      }
    }));
    for (const job of jobs) if (!slots[job.index]) slots[job.index] = failedSlot(job, stopReason ?? 'cancelled', false);
    return { slots, stopReason };
  } finally { clearTimeout(batchTimer); signal?.removeEventListener('abort', abort); }
}

export function aggregate(slots) {
  const statuses = Object.fromEntries(STATUSES.map((status) => [status, 0]));
  const completed = slots.filter((slot) => slot.result.status === 'completed');
  for (const slot of slots) statuses[slot.result.status] += 1;
  const means = Object.fromEntries(['debtToGdpBps', 'publicDebt', 'gdp', 'realGdp', 'inflationBps', 'unemploymentBps', 'balance', 'services', 'trust', 'approval', 'actionCount'].map((metric) => {
    const values = completed.map((slot) => metric === 'realGdp' ? slot.result.metrics?.realGdp?.value : slot.result.metrics?.[metric]).filter((value) => typeof value === 'number' && Number.isFinite(value));
    const numerator = values.reduce((total, value) => total + value, 0);
    return [metric, { numerator, denominator: values.length, mean: values.length ? numerator / values.length : null }];
  }));
  const endings = {}; const goalStatuses = { achieved: 0, active: 0, failed: 0 }; let goalDenominator = 0;
  for (const slot of completed) {
    const ending = slot.result.metrics?.ending?.result ?? 'unavailable'; endings[ending] = (endings[ending] ?? 0) + 1;
    for (const goal of slot.result.metrics?.goals?.value ?? []) { goalStatuses[goal.status] += 1; goalDenominator += 1; }
  }
  return { scheduled: slots.length, started: slots.filter((slot) => slot.started).length, statuses,
    completion: { numerator: completed.length, denominator: slots.length },
    endings: { counts: endings, denominator: completed.length }, goals: { counts: goalStatuses, denominator: goalDenominator },
    means: { sample: 'completed jobs only; each metric includes its observable sample size', completedSampleSize: completed.length, values: means } };
}

export async function runBenchmark(options, { signal, onProgress, fingerprint = () => fingerprintSources(), identities = () => readIdentities(), commandFor } = {}) {
  const before = fingerprint(); const labels = identities(); const jobs = createMatrix(options);
  const startedAt = new Date().toISOString(); const start = performance.now();
  const pool = await runPool(jobs, options, { signal, onProgress, commandFor });
  let after; let sourceError = null;
  try { after = fingerprint(); } catch { sourceError = 'Source could not be fingerprinted after execution.'; }
  const sourceStable = after?.digest === before.digest;
  const groups = options.modes.flatMap((mode) => options.strategies.map((strategy) => ({ mode, strategy, ...aggregate(pool.slots.filter((slot) => slot.mode === mode && slot.strategy === strategy)) })));
  return { reportFormatVersion: REPORT_VERSION, provenance: 'simulated', status: sourceStable && pool.slots.every((slot) => slot.result.status === 'completed') ? 'passed' : 'failed',
    suite: options.suite, configuration: options, strategyVersion: STRATEGY_VERSION, strategies: STRATEGIES.filter((strategy) => options.strategies.includes(strategy.id)), identities: Object.fromEntries(options.modes.map((mode) => [mode, labels[mode]])),
    source: { before, afterDigest: after?.digest ?? null, status: sourceStable ? 'passed' : 'failed', error: sourceError },
    matrix: { order: 'mode,strategy,seed', seedManifest: Array.from({ length: options.seedCount }, (_, seed) => seed), jobCount: jobs.length, jobs },
    results: pool.slots.map(({ performance: measurement, ...slot }) => slot), aggregate: aggregate(pool.slots), groups,
    execution: { startedAt, elapsedMs: performance.now() - start, stopReason: pool.stopReason,
      environment: { node: process.version, versions: process.versions, platform: platform(), release: release(), architecture: arch(), logicalCpus: cpus().length, memoryBytes: totalmem(), v8OldSpaceLimitMiB: 256, maxRSSUnit: 'KiB', maxRSSScope: 'isolated child process, includes generation and replay; unavailable for terminated children' },
      jobs: pool.slots.map((slot) => ({ index: slot.index, ...slot.performance })) } };
}

export async function main(args) {
  const controller = new AbortController(); const cancel = () => controller.abort();
  process.on('SIGINT', cancel); process.on('SIGTERM', cancel);
  try {
    const options = parseArgs(args); if (options.help) { process.stdout.write(HELP); return 0; }
    let completed = 0;
    const report = await runBenchmark(options, { signal: controller.signal, onProgress: () => { completed += 1; if (completed === 1 || completed % 25 === 0) process.stderr.write(`Benchmark: ${completed} child jobs finished.\n`); } });
    process.stdout.write(`${JSON.stringify(report)}\n`);
    process.stderr.write(`Benchmark ${report.status}: ${report.aggregate.completion.numerator}/${report.aggregate.scheduled} completed jobs.\n`);
    return report.status === 'passed' ? 0 : 1;
  } catch { process.stderr.write('Benchmark configuration or startup failed. Use --help.\n'); return 2; }
  finally { process.off('SIGINT', cancel); process.off('SIGTERM', cancel); }
}

if (process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) process.exitCode = await main(process.argv.slice(2));
