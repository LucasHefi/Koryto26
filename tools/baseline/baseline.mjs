import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { basename, dirname, join, relative, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { performance } from 'node:perf_hooks';
import { spawnSync } from 'node:child_process';

export const BASELINE_SCHEMA_VERSION = 1;
export const BASELINE_STATUSES = Object.freeze(['PASS', 'FAIL', 'OPEN', 'BLOCKED']);
const TIME_BIN = '/usr/bin/time';
const TIME_MARKER = '__KORYTO26_BASELINE_TIME__';
const DEFAULT_ITERATIONS = 10_000;
const DEFAULT_PACKAGE = 'apps/game';

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function requireString(value, path) {
  if (typeof value !== 'string' || value.length === 0) {
    throw new TypeError(`${path} must be a non-empty string`);
  }
}

function requireFiniteNumber(value, path) {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new TypeError(`${path} must be a finite number`);
  }
}

function validateStatus(status, path) {
  if (!BASELINE_STATUSES.includes(status)) {
    throw new TypeError(`${path} status must be one of PASS, FAIL, OPEN, or BLOCKED`);
  }
}

function validateGate(gate, path) {
  if (!isRecord(gate)) throw new TypeError(`${path} must be an object`);
  validateStatus(gate.status, path);
  if (gate.metrics !== null && !isRecord(gate.metrics)) {
    throw new TypeError(`${path}.metrics must be an object or null`);
  }
  if (gate.status === 'OPEN' || gate.status === 'BLOCKED') {
    requireString(gate.reason, `${path}.reason`);
    if (gate.metrics !== null) {
      throw new TypeError(`${path}.metrics must be null for an OPEN or BLOCKED gate`);
    }
  }
  if (gate.reason !== undefined && gate.reason !== null) {
    requireString(gate.reason, `${path}.reason`);
  }
}

/** Validate the stable, JSON-safe output contract emitted by this tool. */
export function validateBaselineOutput(output) {
  if (!isRecord(output)) throw new TypeError('baseline output must be an object');
  if (output.schemaVersion !== BASELINE_SCHEMA_VERSION) {
    throw new TypeError(`schemaVersion must be ${BASELINE_SCHEMA_VERSION}`);
  }
  requireString(output.project, 'project');
  requireString(output.root, 'root');
  if (!isRecord(output.runtime)) throw new TypeError('runtime must be an object');
  requireString(output.runtime.node, 'runtime.node');
  requireString(output.runtime.platform, 'runtime.platform');
  requireString(output.runtime.arch, 'runtime.arch');
  if (!isRecord(output.gates)) throw new TypeError('gates must be an object');
  for (const gateName of ['build', 'test', 'bundle', 'benchmark', 'memory']) {
    if (!(gateName in output.gates)) throw new TypeError(`gates.${gateName} is required`);
    validateGate(output.gates[gateName], `gates.${gateName}`);
  }
  return output;
}

function round(value, digits = 3) {
  const scale = 10 ** digits;
  return Math.round(value * scale) / scale;
}

function commandText(command, args) {
  const quote = (value) => /[^a-zA-Z0-9_./:@%+=,-]/.test(value) ? `'${value.replaceAll("'", "'\\''")}'` : value;
  return [command, ...args].map(quote).join(' ');
}

function packageManifest(packageRoot) {
  const manifestPath = join(packageRoot, 'package.json');
  if (!existsSync(manifestPath)) return null;
  try {
    return JSON.parse(readFileSync(manifestPath, 'utf8'));
  } catch {
    return null;
  }
}

function makeGate(status, metrics = null, reason = undefined) {
  const gate = { status, metrics };
  if (reason !== undefined) gate.reason = reason;
  return gate;
}

function runPackageScript(root, packagePath, scriptName) {
  const packageRoot = resolve(root, packagePath);
  const manifest = packageManifest(packageRoot);
  const script = manifest?.scripts?.[scriptName];
  const command = 'npm';
  const args = ['run', '--prefix', packagePath, scriptName];
  if (!manifest) return makeGate('BLOCKED', null, `package manifest not found: ${packagePath}/package.json`);
  if (typeof script !== 'string' || script.length === 0) {
    return makeGate('OPEN', null, `package script is not defined: ${scriptName}`);
  }
  if (!existsSync('/usr/bin/npm') && !existsSync('/usr/local/bin/npm')) {
    return makeGate('BLOCKED', null, 'npm executable is not available');
  }

  const started = performance.now();
  const result = spawnSync(TIME_BIN, ['-f', `${TIME_MARKER}%e %M`, command, ...args], {
    cwd: root,
    encoding: 'utf8',
    env: { ...process.env, CI: '1', FORCE_COLOR: '0' },
    maxBuffer: 4 * 1024 * 1024,
  });
  const durationMs = round(performance.now() - started);
  const timeMatch = (result.stderr ?? '').match(new RegExp(`${TIME_MARKER}([0-9.]+) ([0-9]+)`));
  const metrics = {
    package: manifest.name ?? packagePath,
    script: scriptName,
    command: commandText(command, args),
    cwd: relative(root, packageRoot) || '.',
    exitCode: typeof result.status === 'number' ? result.status : null,
    durationMs,
    elapsedSeconds: timeMatch ? Number(timeMatch[1]) : null,
    maxRssKb: timeMatch ? Number(timeMatch[2]) : null,
  };
  if (result.error) {
    return makeGate('BLOCKED', null, `${result.error.code ?? 'spawn-error'}: ${result.error.message}`);
  }
  return makeGate(result.status === 0 ? 'PASS' : 'FAIL', metrics);
}

function walkFiles(directory) {
  if (!existsSync(directory)) return [];
  const files = [];
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const entryPath = join(directory, entry.name);
    if (entry.isDirectory()) files.push(...walkFiles(entryPath));
    else if (entry.isFile()) files.push(entryPath);
  }
  return files.sort();
}

function measureBundle(root, packagePath) {
  const distPath = join(resolve(root, packagePath), 'dist');
  if (!existsSync(distPath)) return makeGate('BLOCKED', null, `bundle directory not found: ${packagePath}/dist`);
  const files = walkFiles(distPath).map((filePath) => ({
    path: relative(root, filePath).split('\\').join('/'),
    bytes: statSync(filePath).size,
  }));
  if (files.length === 0) return makeGate('FAIL', { fileCount: 0, totalBytes: 0, assetsFileCount: 0, assetsBytes: 0, files });
  const assets = files.filter((file) => file.path.startsWith(`${packagePath}/dist/assets/`));
  return makeGate('PASS', {
    directory: relative(root, distPath).split('\\').join('/'),
    fileCount: files.length,
    totalBytes: files.reduce((sum, file) => sum + file.bytes, 0),
    assetsFileCount: assets.length,
    assetsBytes: assets.reduce((sum, file) => sum + file.bytes, 0),
    files,
  });
}

async function measureBenchmark(root, iterations) {
  const enginePath = join(root, 'packages/engine-core/src/index.ts');
  if (!existsSync(enginePath)) return makeGate('OPEN', null, 'engine API source not found: packages/engine-core/src/index.ts');

  // The engine is TypeScript and intentionally has no package-local runtime build.
  // Use Node's strip-types mode so the benchmark exercises the real source API.
  const moduleUrl = pathToFileURL(enginePath).href;
  const script = `
    import { performance } from 'node:perf_hooks';
    const api = await import(${JSON.stringify(moduleUrl)});
    const required = ['createInitialState', 'applyCommand', 'createSnapshot'];
    const missing = required.filter((name) => typeof api[name] !== 'function');
    if (missing.length > 0) throw new Error('engine API is missing: ' + missing.join(', '));
    const seed = 0x26;
    const iterations = ${iterations};
    function run() {
      let state = api.createInitialState(seed, '2025-01-01');
      for (let index = 0; index < iterations; index += 1) {
        const result = api.applyCommand(state, { type: 'advance', unit: 'day', amount: 1 });
        if (!result.accepted) throw new Error('engine rejected tick ' + index + ': ' + result.errors.join('; '));
        state = result.state;
      }
      return api.createSnapshot(state);
    }
    run();
    const before = process.memoryUsage();
    const started = performance.now();
    const first = run();
    const elapsedMs = performance.now() - started;
    const after = process.memoryUsage();
    const second = run();
    const deterministic = first.hash === second.hash && first.hashInput === second.hashInput;
    console.log(JSON.stringify({
      seed, iterations, ticks: iterations, elapsedMs,
      ticksPerSecond: elapsedMs > 0 ? (iterations * 1000) / elapsedMs : null,
      deterministic, finalHash: first.hash,
      heapUsedBeforeBytes: before.heapUsed, heapUsedAfterBytes: after.heapUsed,
      heapDeltaBytes: after.heapUsed - before.heapUsed,
      rssBeforeBytes: before.rss, rssAfterBytes: after.rss
    }));
  `;
  const result = spawnSync(process.execPath, ['--experimental-strip-types', '--input-type=module', '-e', script], {
    cwd: root,
    encoding: 'utf8',
    env: { ...process.env, CI: '1', FORCE_COLOR: '0' },
    maxBuffer: 1024 * 1024,
  });
  if (result.error) {
    return makeGate('BLOCKED', null, `${result.error.code ?? 'spawn-error'}: ${result.error.message}`);
  }
  if (result.status !== 0) {
    const detail = (result.stderr ?? '').trim().split('\\n').at(-1) || 'engine benchmark process failed';
    return makeGate('BLOCKED', null, detail);
  }
  let metrics;
  try {
    metrics = JSON.parse((result.stdout ?? '').trim().split('\\n').at(-1));
  } catch (error) {
    return makeGate('BLOCKED', null, `engine benchmark returned invalid JSON: ${error instanceof Error ? error.message : String(error)}`);
  }
  for (const [key, value] of Object.entries(metrics)) {
    if (key !== 'deterministic' && key !== 'finalHash') requireFiniteNumber(value, `benchmark.metrics.${key}`);
  }
  metrics.elapsedMs = round(metrics.elapsedMs);
  metrics.ticksPerSecond = round(metrics.ticksPerSecond, 3);
  return makeGate(metrics.deterministic ? 'PASS' : 'FAIL', metrics, metrics.deterministic ? undefined : 'same seed and commands produced different snapshots');
}

function measureMemory(gates) {
  const commandRss = ['build', 'test']
    .map((name) => gates[name].metrics?.maxRssKb)
    .filter((value) => typeof value === 'number');
  const benchmark = gates.benchmark.metrics;
  const metrics = {
    buildMaxRssKb: gates.build.metrics?.maxRssKb ?? null,
    testMaxRssKb: gates.test.metrics?.maxRssKb ?? null,
    benchmarkRssAfterBytes: benchmark?.rssAfterBytes ?? null,
    observedCommandCount: commandRss.length,
  };
  if (commandRss.length === 0 && !benchmark) {
    return makeGate('BLOCKED', null, 'no command or benchmark memory metric was available');
  }
  if (gates.build.status === 'BLOCKED' || gates.test.status === 'BLOCKED') {
    return makeGate('BLOCKED', null, 'a required package command was blocked before memory could be measured');
  }
  return makeGate('PASS', metrics);
}

function parseArgs(argv) {
  const options = { root: process.cwd(), packagePath: DEFAULT_PACKAGE, iterations: DEFAULT_ITERATIONS };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === '--root') options.root = resolve(argv[++index]);
    else if (arg === '--package') options.packagePath = argv[++index];
    else if (arg === '--iterations') options.iterations = Number(argv[++index]);
    else if (arg === '--help') options.help = true;
    else throw new Error(`unknown argument: ${arg}`);
  }
  if (!Number.isSafeInteger(options.iterations) || options.iterations <= 0) {
    throw new Error('--iterations must be a positive safe integer');
  }
  return options;
}

export async function collectBaseline({ root = process.cwd(), packagePath = DEFAULT_PACKAGE, iterations = DEFAULT_ITERATIONS } = {}) {
  const absoluteRoot = resolve(root);
  const gates = {
    build: runPackageScript(absoluteRoot, packagePath, 'build'),
    test: runPackageScript(absoluteRoot, packagePath, 'test'),
    bundle: measureBundle(absoluteRoot, packagePath),
    benchmark: await measureBenchmark(absoluteRoot, iterations),
  };
  gates.memory = measureMemory(gates);
  const output = {
    schemaVersion: BASELINE_SCHEMA_VERSION,
    project: basename(absoluteRoot),
    root: absoluteRoot,
    runtime: {
      node: process.version,
      platform: process.platform,
      arch: process.arch,
    },
    gates,
  };
  validateBaselineOutput(output);
  return output;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  try {
    const options = parseArgs(process.argv.slice(2));
    if (options.help) {
      console.log('Usage: node tools/baseline/baseline.mjs [--root PATH] [--package PATH] [--iterations N]');
    } else {
      const output = await collectBaseline(options);
      console.log(JSON.stringify(output, null, 2));
      process.exitCode = Object.values(output.gates).some((gate) => gate.status === 'FAIL') ? 1 : 0;
    }
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  }
}
