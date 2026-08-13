import { existsSync, readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { performance } from 'node:perf_hooks';
import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

export const FAST_FORWARD_SCHEMA_VERSION = 1;
export const FAST_FORWARD_STATUSES = Object.freeze(['PASS', 'FAIL', 'OPEN', 'BLOCKED']);
export const ANDROID_OPEN_REASON = 'Android target is unavailable in this checkout; host-only evidence is not Android runtime evidence';
const DEFAULT_ITERATIONS = 10_000;
const DEFAULT_STEPS_PER_ITERATION = 1;
const DEFAULT_WARMUP_ITERATIONS = 1;
const DEFAULT_SEED = 0x26;
const DEFAULT_START_DATE = '2025-01-01';
const DEFAULT_PACKAGE = 'auto';
const TIME_BIN = '/usr/bin/time';
const TIME_MARKER = '__KORYTO26_FAST_FORWARD_TIME__';

const ADAPTERS = Object.freeze({
  'engine-core': Object.freeze({
    packagePath: 'packages/engine-core',
    modulePath: 'packages/engine-core/src/index.ts',
    fallbackPackageName: '@koryto26/engine-core',
  }),
  scheduler: Object.freeze({
    packagePath: 'packages/scheduler',
    modulePath: 'packages/scheduler/src/index.ts',
    fallbackPackageName: '@koryto/scheduler',
  }),
});

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function requireString(value, path) {
  if (typeof value !== 'string' || value.length === 0) {
    throw new TypeError(`${path} must be a non-empty string`);
  }
}

function requireInteger(value, path, minimum = undefined) {
  if (!Number.isSafeInteger(value) || (minimum !== undefined && value < minimum)) {
    throw new TypeError(`${path} must be a safe integer${minimum === undefined ? '' : ` >= ${minimum}`}`);
  }
}

function requireFiniteNumber(value, path, minimum = undefined) {
  if (typeof value !== 'number' || !Number.isFinite(value) || (minimum !== undefined && value < minimum)) {
    throw new TypeError(`${path} must be a finite number${minimum === undefined ? '' : ` >= ${minimum}`}`);
  }
}

function validateUnavailableAndroid(value, path) {
  if (!isRecord(value)) throw new TypeError(`${path} must be an object`);
  if (value.status !== 'OPEN') throw new TypeError(`${path}.status must be OPEN for this host-only runner`);
  requireString(value.reason, `${path}.reason`);
  if (value.metrics !== null) throw new TypeError(`${path}.metrics must be null for an OPEN Android target`);
  if (Object.keys(value).some((key) => !['status', 'reason', 'metrics'].includes(key))) {
    throw new TypeError(`${path} contains an unknown field`);
  }
}

function validateMemory(memory) {
  if (!isRecord(memory)) throw new TypeError('memory must be an object');
  for (const key of ['heapUsedBeforeBytes', 'heapUsedAfterBytes', 'rssBeforeBytes', 'rssAfterBytes', 'maxRssKb']) {
    if (memory[key] !== null) requireInteger(memory[key], `memory.${key}`, 0);
  }
  if (memory.heapDeltaBytes !== null) requireInteger(memory.heapDeltaBytes, 'memory.heapDeltaBytes');
  if (typeof memory.available !== 'boolean') throw new TypeError('memory.available must be boolean');
}

function validateMeasurement(measurement) {
  if (!isRecord(measurement)) throw new TypeError('measurement must be an object');
  requireInteger(measurement.iterations, 'measurement.iterations', 1);
  requireInteger(measurement.stepsPerIteration, 'measurement.stepsPerIteration', 1);
  requireInteger(measurement.totalSteps, 'measurement.totalSteps', 1);
  requireFiniteNumber(measurement.elapsedMs, 'measurement.elapsedMs', 0);
  if (measurement.stepsPerSecond !== null) requireFiniteNumber(measurement.stepsPerSecond, 'measurement.stepsPerSecond', 0);
  requireString(measurement.finalStateIdentity, 'measurement.finalStateIdentity');
  if (typeof measurement.deterministic !== 'boolean') throw new TypeError('measurement.deterministic must be boolean');
}

/** Validate the versioned JSON result contract emitted by this runner. */
export function validateFastForwardOutput(output) {
  if (!isRecord(output)) throw new TypeError('fast-forward output must be an object');
  if (output.schemaVersion !== FAST_FORWARD_SCHEMA_VERSION) {
    throw new TypeError(`schemaVersion must be ${FAST_FORWARD_SCHEMA_VERSION}`);
  }
  if (output.benchmark !== 'fast-forward') throw new TypeError('benchmark must be fast-forward');
  if (!FAST_FORWARD_STATUSES.includes(output.status)) throw new TypeError('status must be PASS, FAIL, OPEN, or BLOCKED');

  if (!isRecord(output.runtime)) throw new TypeError('runtime must be an object');
  if (output.runtime.kind !== 'host') throw new TypeError('runtime.kind must be host; Android runtime benchmark is not supported by this runner');
  requireString(output.runtime.node, 'runtime.node');
  requireString(output.runtime.platform, 'runtime.platform');
  requireString(output.runtime.arch, 'runtime.arch');
  validateUnavailableAndroid(output.runtime.android, 'runtime.android');

  if (!isRecord(output.target)) throw new TypeError('target must be an object');
  for (const key of ['adapter', 'packageName', 'packageVersion', 'modulePath', 'buildId']) requireString(output.target[key], `target.${key}`);
  if (typeof output.target.sourceSha256 !== 'string' || !/^[0-9a-f]{64}$/.test(output.target.sourceSha256)) {
    throw new TypeError('target.sourceSha256 must be a lowercase SHA-256 hex string');
  }

  if (!isRecord(output.config)) throw new TypeError('config must be an object');
  requireInteger(output.config.seed, 'config.seed', 0);
  requireInteger(output.config.iterations, 'config.iterations', 1);
  requireInteger(output.config.stepsPerIteration, 'config.stepsPerIteration', 1);
  requireInteger(output.config.warmupIterations, 'config.warmupIterations', 0);
  requireString(output.config.startDate, 'config.startDate');
  validateMeasurement(output.measurement);
  validateMemory(output.memory);
  validateUnavailableAndroid(output.android, 'android');

  if (output.status === 'OPEN' || output.status === 'BLOCKED') {
    requireString(output.reason, 'reason');
  } else if (output.reason !== undefined) {
    requireString(output.reason, 'reason');
  }
  return output;
}

function round(value, digits = 3) {
  const scale = 10 ** digits;
  return Math.round(value * scale) / scale;
}

function sourceIdentity(root, relativePath) {
  const path = resolve(root, relativePath);
  if (!existsSync(path)) return null;
  const sha256 = createHash('sha256').update(readFileSync(path)).digest('hex');
  return { sha256, buildId: `source-sha256:${sha256}` };
}

function packageVersion(root, packagePath) {
  const manifestPath = resolve(root, packagePath, 'package.json');
  if (!existsSync(manifestPath)) return null;
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
  return { name: manifest.name, version: manifest.version };
}

function parseJsonLine(stdout, label) {
  const line = stdout.trim().split('\n').at(-1);
  if (!line) throw new Error(`${label} returned no JSON output`);
  return JSON.parse(line);
}

function benchmarkScript(moduleUrl, config, adapterName) {
  if (adapterName === 'scheduler') {
    return `
      import { createHash } from 'node:crypto';
      import { performance } from 'node:perf_hooks';
      const api = await import(${JSON.stringify(moduleUrl)});
      if (typeof api.createScheduler !== 'function') throw new Error('scheduler API is missing: createScheduler');
      const seed = ${config.seed};
      const iterations = ${config.iterations};
      const stepsPerIteration = ${config.stepsPerIteration};
      const startDate = ${JSON.stringify(config.startDate)};
      const scheduler = api.createScheduler([
        { id: 'daily', cadence: { kind: 'daily' }, reduce: (value) => value + 1 },
        { id: 'weekly', cadence: { kind: 'weekly', weekday: 5 }, after: ['daily'], reduce: (value) => value + 3 },
      ]);
      function run() {
        let from = startDate;
        let value = seed;
        let eventCount = 0;
        for (let iteration = 0; iteration < iterations; iteration += 1) {
          const result = scheduler.fastForward({ from, days: stepsPerIteration, initialValue: value });
          from = result.to;
          value = result.value;
          eventCount += result.events.length;
        }
        const finalStateIdentity = 'sha256:' + createHash('sha256')
          .update(JSON.stringify({ from, value, eventCount }))
          .digest('hex');
        return { finalStateIdentity };
      }
      for (let warmup = 0; warmup < ${config.warmupIterations}; warmup += 1) run();
      const before = process.memoryUsage();
      const started = performance.now();
      const first = run();
      const elapsedMs = performance.now() - started;
      const after = process.memoryUsage();
      const second = run();
      const totalSteps = iterations * stepsPerIteration;
      console.log(JSON.stringify({
        iterations, stepsPerIteration, totalSteps, elapsedMs,
        stepsPerSecond: elapsedMs > 0 ? (totalSteps * 1000) / elapsedMs : null,
        deterministic: first.finalStateIdentity === second.finalStateIdentity,
        finalStateIdentity: first.finalStateIdentity,
        heapUsedBeforeBytes: before.heapUsed, heapUsedAfterBytes: after.heapUsed,
        heapDeltaBytes: after.heapUsed - before.heapUsed,
        rssBeforeBytes: before.rss, rssAfterBytes: after.rss
      }));
    `;
  }

  return `
    import { performance } from 'node:perf_hooks';
    const api = await import(${JSON.stringify(moduleUrl)});
    const required = ['createInitialState', 'applyCommand', 'createSnapshot'];
    const missing = required.filter((name) => typeof api[name] !== 'function');
    if (missing.length > 0) throw new Error('engine API is missing: ' + missing.join(', '));
    const seed = ${config.seed};
    const iterations = ${config.iterations};
    const stepsPerIteration = ${config.stepsPerIteration};
    const startDate = ${JSON.stringify(config.startDate)};
    function run() {
      let state = api.createInitialState(seed, startDate);
      for (let iteration = 0; iteration < iterations; iteration += 1) {
        for (let step = 0; step < stepsPerIteration; step += 1) {
          const result = api.applyCommand(state, { type: 'advance', unit: 'day', amount: 1 });
          if (!result.accepted) throw new Error('engine rejected step ' + step + ': ' + result.errors.join('; '));
          state = result.state;
        }
      }
      return api.createSnapshot(state);
    }
    for (let warmup = 0; warmup < ${config.warmupIterations}; warmup += 1) run();
    const before = process.memoryUsage();
    const started = performance.now();
    const first = run();
    const elapsedMs = performance.now() - started;
    const after = process.memoryUsage();
    const second = run();
    const totalSteps = iterations * stepsPerIteration;
    console.log(JSON.stringify({
      iterations, stepsPerIteration, totalSteps, elapsedMs,
      stepsPerSecond: elapsedMs > 0 ? (totalSteps * 1000) / elapsedMs : null,
      deterministic: first.hash === second.hash && first.hashInput === second.hashInput,
      finalStateIdentity: first.hash,
      heapUsedBeforeBytes: before.heapUsed, heapUsedAfterBytes: after.heapUsed,
      heapDeltaBytes: after.heapUsed - before.heapUsed,
      rssBeforeBytes: before.rss, rssAfterBytes: after.rss
    }));
  `;
}

function makeOpen(reason) {
  return { status: 'OPEN', reason, metrics: null };
}

function emptyMeasurement(iterations, stepsPerIteration) {
  return {
    iterations,
    stepsPerIteration,
    totalSteps: iterations * stepsPerIteration,
    elapsedMs: 0,
    stepsPerSecond: null,
    finalStateIdentity: 'unavailable',
    deterministic: false,
  };
}

function emptyMemory() {
  return {
    available: false,
    heapUsedBeforeBytes: null,
    heapUsedAfterBytes: null,
    heapDeltaBytes: null,
    rssBeforeBytes: null,
    rssAfterBytes: null,
    maxRssKb: null,
  };
}

function unavailableOutput(base, status, reason) {
  const output = { ...base, status, reason, measurement: emptyMeasurement(base.config.iterations, base.config.stepsPerIteration), memory: emptyMemory() };
  validateFastForwardOutput(output);
  return output;
}

/** Run an available engine/scheduler TypeScript source package through Node strip-types. */
export function collectFastForward({
  root = process.cwd(),
  packageName = DEFAULT_PACKAGE,
  iterations = DEFAULT_ITERATIONS,
  stepsPerIteration = DEFAULT_STEPS_PER_ITERATION,
  warmupIterations = DEFAULT_WARMUP_ITERATIONS,
  seed = DEFAULT_SEED,
  startDate = DEFAULT_START_DATE,
} = {}) {
  const absoluteRoot = resolve(root);
  requireInteger(iterations, 'iterations', 1);
  requireInteger(stepsPerIteration, 'stepsPerIteration', 1);
  requireInteger(warmupIterations, 'warmupIterations', 0);
  requireInteger(seed, 'seed', 0);
  requireString(startDate, 'startDate');
  if (packageName !== DEFAULT_PACKAGE && !(packageName in ADAPTERS)) {
    throw new TypeError(`packageName must be one of auto, ${Object.keys(ADAPTERS).join(', ')}`);
  }

  const adapterName = packageName === DEFAULT_PACKAGE
    ? Object.keys(ADAPTERS).find((name) => sourceIdentity(absoluteRoot, ADAPTERS[name].modulePath) !== null) ?? 'engine-core'
    : packageName;
  const adapter = ADAPTERS[adapterName];
  const identity = sourceIdentity(absoluteRoot, adapter.modulePath);
  const packageInfo = packageVersion(absoluteRoot, adapter.packagePath);
  const base = {
    schemaVersion: FAST_FORWARD_SCHEMA_VERSION,
    benchmark: 'fast-forward',
    runtime: {
      kind: 'host', node: process.version, platform: process.platform, arch: process.arch,
      android: makeOpen(ANDROID_OPEN_REASON),
    },
    target: {
      adapter: adapterName,
      packageName: packageInfo?.name ?? adapter.fallbackPackageName,
      packageVersion: packageInfo?.version ?? 'unknown',
      modulePath: adapter.modulePath,
      sourceSha256: identity?.sha256 ?? '0'.repeat(64),
      buildId: identity?.buildId ?? 'unavailable',
    },
    config: { seed, iterations, stepsPerIteration, warmupIterations, startDate },
    android: makeOpen(ANDROID_OPEN_REASON),
  };

  if (!identity) return unavailableOutput(base, 'OPEN', `benchmark source not found: ${adapter.modulePath}`);

  const moduleUrl = pathToFileURL(resolve(absoluteRoot, adapter.modulePath)).href;
  const script = benchmarkScript(moduleUrl, base.config, adapterName);
  const child = spawnSync(process.execPath, ['--experimental-strip-types', '--input-type=module', '-e', script], {
    cwd: absoluteRoot,
    encoding: 'utf8',
    env: { ...process.env, CI: '1', FORCE_COLOR: '0' },
    maxBuffer: 1024 * 1024,
  });
  if (child.error) return unavailableOutput(base, 'BLOCKED', `${child.error.code ?? 'spawn-error'}: ${child.error.message}`);
  if (child.status !== 0) {
    const detail = child.stderr.trim().split('\n').at(-1) || `${adapterName} benchmark process failed`;
    return unavailableOutput(base, 'BLOCKED', detail);
  }

  let measured;
  try {
    measured = parseJsonLine(child.stdout, `${adapterName} benchmark`);
  } catch (error) {
    return unavailableOutput(base, 'BLOCKED', error instanceof Error ? error.message : String(error));
  }

  const memoryResult = spawnSync(TIME_BIN, ['-f', `${TIME_MARKER}%M`, process.execPath, '--experimental-strip-types', '--input-type=module', '-e', script], {
    cwd: absoluteRoot,
    encoding: 'utf8',
    env: { ...process.env, CI: '1', FORCE_COLOR: '0' },
    maxBuffer: 1024 * 1024,
  });
  const maxRssMatch = (memoryResult.stderr ?? '').match(new RegExp(`${TIME_MARKER}([0-9]+)`));
  const memory = {
    available: true,
    heapUsedBeforeBytes: measured.heapUsedBeforeBytes,
    heapUsedAfterBytes: measured.heapUsedAfterBytes,
    heapDeltaBytes: measured.heapDeltaBytes,
    rssBeforeBytes: measured.rssBeforeBytes,
    rssAfterBytes: measured.rssAfterBytes,
    maxRssKb: maxRssMatch ? Number(maxRssMatch[1]) : null,
  };
  const measurement = {
    iterations: measured.iterations,
    stepsPerIteration: measured.stepsPerIteration,
    totalSteps: measured.totalSteps,
    elapsedMs: round(measured.elapsedMs),
    stepsPerSecond: measured.stepsPerSecond === null ? null : round(measured.stepsPerSecond, 3),
    finalStateIdentity: measured.finalStateIdentity,
    deterministic: measured.deterministic,
  };
  const output = {
    ...base,
    status: measured.deterministic ? 'PASS' : 'FAIL',
    ...(measured.deterministic ? {} : { reason: 'same seed and command sequence produced different final state identities' }),
    measurement,
    memory,
  };
  validateFastForwardOutput(output);
  return output;
}

function parseArgs(argv) {
  const options = {
    root: process.cwd(),
    packageName: DEFAULT_PACKAGE,
    iterations: DEFAULT_ITERATIONS,
    stepsPerIteration: DEFAULT_STEPS_PER_ITERATION,
    warmupIterations: DEFAULT_WARMUP_ITERATIONS,
    seed: DEFAULT_SEED,
    startDate: DEFAULT_START_DATE,
  };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === '--root') options.root = resolve(argv[++index]);
    else if (arg === '--package') options.packageName = argv[++index];
    else if (arg === '--iterations') options.iterations = Number(argv[++index]);
    else if (arg === '--steps-per-iteration') options.stepsPerIteration = Number(argv[++index]);
    else if (arg === '--warmup-iterations') options.warmupIterations = Number(argv[++index]);
    else if (arg === '--seed') options.seed = Number(argv[++index]);
    else if (arg === '--start-date') options.startDate = argv[++index];
    else if (arg === '--help') options.help = true;
    else throw new Error(`unknown argument: ${arg}`);
  }
  return options;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  try {
    const options = parseArgs(process.argv.slice(2));
    if (options.help) {
      console.log('Usage: node tools/benchmarks/fast-forward.mjs [--root PATH] [--package auto|engine-core|scheduler] [--iterations N] [--steps-per-iteration N] [--warmup-iterations N] [--seed N] [--start-date YYYY-MM-DD]');
    } else {
      const output = collectFastForward(options);
      console.log(JSON.stringify(output, null, 2));
      process.exitCode = output.status === 'FAIL' ? 1 : 0;
    }
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  }
}
