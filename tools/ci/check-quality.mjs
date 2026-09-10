#!/usr/bin/env node

import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(SCRIPT_DIR, '../..');
const AUTHORITATIVE_ROOTS = ['packages', 'apps'];
const JSON_ROOTS = ['packages', 'apps', 'tests', 'tools'];
const SKIP_DIRS = new Set(['.git', 'node_modules', 'dist', 'build', 'coverage', '.vite', '.cache']);
const SKIP_TREES = new Set([
  path.join(ROOT, 'packages/capacitor-shell/android/app/src/main/assets'),
  path.join(ROOT, 'packages/capacitor-shell/android/capacitor-cordova-android-plugins'),
]);
const SOURCE_EXTENSIONS = new Set(['.cjs', '.js', '.jsx', '.mjs', '.ts', '.tsx']);
const FORBIDDEN_PATTERNS = [
  { label: 'Math.random()', pattern: /\bMath\s*\.\s*random\s*\(/g },
  { label: 'Date.now()', pattern: /\bDate\s*\.\s*now\s*\(/g },
  { label: 'new Date() without an explicit value', pattern: /\bnew\s+Date\s*\(\s*\)/g },
  { label: 'Date() without an explicit value', pattern: /(?<!new\s)\bDate\s*\(\s*\)/g },
];
const QUALITY_WORKFLOW = path.join(ROOT, '.github/workflows/quality.yml');
// Legitimate workflow edits require a reviewed simultaneous digest update.
const REVIEWED_QUALITY_WORKFLOW_SHA256 = '3086463aacae5fcc4808cf8a93b29510ba38d9ec3f4afb3c1448ff254a2962f8';
const ACTION_REF_PATTERN = /^[^/\s@]+\/[^/\s@]+@([^\s]+)$/;
const FULL_COMMIT_PATTERN = /^[0-9a-f]{40}$/;
const SEMANTIC_VERSION_COMMENT_PATTERN = /\bv?\d+\.\d+\.\d+\b/;
const BLOCK_USES_DECLARATION_PATTERN = /^\s*(?:-\s+)?uses\s*:\s*([^\s#]+)(?:\s+#\s*(.*))?\s*$/;
const UNQUOTED_USES_KEY_PATTERN = /\buses\s*:/g;
const GITHUB_EXPRESSION_PATTERN = /\$\{\{[^}]*\}\}/g;
const UNSUPPORTED_ANCHOR_ALIAS_PATTERN = /(?:^|[\s,{])[&*][A-Za-z0-9_-]+|(?:^|[\s,{])<<\s*:/;

const args = new Set(process.argv.slice(2));
if (args.has('--help') || args.has('-h')) {
  console.log('Usage: tools/ci/check-quality.mjs [--dry-run]');
  console.log('  --dry-run  validate static gates and print package commands without executing them');
  process.exit(0);
}
const dryRun = args.has('--dry-run');
const unknownArgs = [...args].filter((arg) => arg !== '--dry-run');
if (unknownArgs.length > 0) {
  console.error(`Unknown argument(s): ${unknownArgs.join(', ')}`);
  process.exit(2);
}

const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm';
const failures = [];

function relative(filePath) {
  return path.relative(ROOT, filePath) || '.';
}

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

async function walkFiles(directory, predicate, result = []) {
  let entries;
  try {
    entries = await readdir(directory, { withFileTypes: true });
  } catch {
    return result;
  }

  for (const entry of entries) {
    if (entry.isDirectory()) {
      const childDirectory = path.join(directory, entry.name);
      if (!SKIP_DIRS.has(entry.name) && !SKIP_TREES.has(childDirectory)) {
        await walkFiles(childDirectory, predicate, result);
      }
      continue;
    }
    const filePath = path.join(directory, entry.name);
    if (predicate(filePath)) result.push(filePath);
  }
  return result;
}

async function readJson(filePath) {
  try {
    return JSON.parse(await readFile(filePath, 'utf8'));
  } catch (error) {
    failures.push(`${relative(filePath)}: invalid JSON (${error instanceof Error ? error.message : String(error)})`);
    return null;
  }
}

async function discoverPackageManifests() {
  const manifests = [];
  for (const rootName of AUTHORITATIVE_ROOTS) {
    const root = path.join(ROOT, rootName);
    const files = await walkFiles(root, (filePath) => path.basename(filePath) === 'package.json');
    manifests.push(...files);
  }
  return manifests.sort();
}

async function validatePackageManifests() {
  const manifests = await discoverPackageManifests();
  if (manifests.length === 0) {
    failures.push('No authoritative package manifests found under packages/ or apps/');
    return { manifests: [], packages: [] };
  }

  const packages = [];
  for (const manifestPath of manifests) {
    const manifest = await readJson(manifestPath);
    if (!isRecord(manifest)) {
      failures.push(`${relative(manifestPath)}: package manifest must be a JSON object`);
      continue;
    }
    if (typeof manifest.name !== 'string' || manifest.name.length === 0) {
      failures.push(`${relative(manifestPath)}: package manifest is missing a non-empty name`);
    }
    if (!isRecord(manifest.scripts)) {
      failures.push(`${relative(manifestPath)}: package manifest is missing scripts`);
      continue;
    }
    for (const required of ['typecheck', 'test']) {
      if (typeof manifest.scripts[required] !== 'string' || manifest.scripts[required].trim() === '') {
        failures.push(`${relative(manifestPath)}: missing package-local ${required} script`);
      }
    }
    packages.push({
      directory: path.dirname(manifestPath),
      manifestPath,
      name: typeof manifest.name === 'string' ? manifest.name : relative(manifestPath),
      scripts: manifest.scripts,
    });
  }

  return { manifests, packages };
}

async function scanForbiddenApis() {
  const sourceFiles = [];
  for (const rootName of AUTHORITATIVE_ROOTS) {
    const root = path.join(ROOT, rootName);
    const files = await walkFiles(root, (filePath) => SOURCE_EXTENSIONS.has(path.extname(filePath)));
    sourceFiles.push(...files);
  }

  for (const filePath of sourceFiles.sort()) {
    const contents = await readFile(filePath, 'utf8');
    for (const { label, pattern } of FORBIDDEN_PATTERNS) {
      pattern.lastIndex = 0;
      let match;
      while ((match = pattern.exec(contents)) !== null) {
        const line = contents.slice(0, match.index).split('\n').length;
        failures.push(`${relative(filePath)}:${line}: forbidden authoritative-package API ${label}`);
      }
    }
  }
  console.log(`Forbidden API scan: ${sourceFiles.length} authoritative source file(s) checked`);
}

function validateSchemaVersions(value, filePath, location = '$') {
  if (Array.isArray(value)) {
    value.forEach((item, index) => validateSchemaVersions(item, filePath, `${location}[${index}]`));
    return;
  }
  if (!isRecord(value)) return;

  if (Object.prototype.hasOwnProperty.call(value, 'schemaVersion')) {
    if (!Number.isSafeInteger(value.schemaVersion) || value.schemaVersion < 1) {
      failures.push(`${relative(filePath)}${location}: schemaVersion must be a positive safe integer`);
    }
  }
  for (const [key, child] of Object.entries(value)) {
    validateSchemaVersions(child, filePath, `${location}.${key}`);
  }
}

function validateReplayFixture(value, filePath) {
  const label = relative(filePath);
  if (!isRecord(value)) {
    failures.push(`${label}: replay fixture must be an object`);
    return;
  }
  const required = ['schemaVersion', 'seed', 'initialState', 'commands', 'checkpoints', 'finalStateHash', 'expectedFinalState'];
  for (const key of required) {
    if (!Object.prototype.hasOwnProperty.call(value, key)) failures.push(`${label}: replay fixture is missing ${key}`);
  }
  if (value.schemaVersion !== 1) failures.push(`${label}: replay fixture schemaVersion must be 1`);
  if (!Number.isSafeInteger(value.seed)) failures.push(`${label}: replay fixture seed must be a safe integer`);
  if (!isRecord(value.initialState)) failures.push(`${label}: initialState must be an object`);
  if (!Array.isArray(value.commands)) failures.push(`${label}: commands must be an array`);
  if (!Array.isArray(value.checkpoints)) failures.push(`${label}: checkpoints must be an array`);
  if (!isRecord(value.expectedFinalState)) failures.push(`${label}: expectedFinalState must be an object`);
  if (typeof value.finalStateHash !== 'string' || !/^sha256:[0-9a-f]{64}$/.test(value.finalStateHash)) {
    failures.push(`${label}: finalStateHash must match sha256:<64 lowercase hex>`);
  }

  if (Array.isArray(value.commands)) {
    value.commands.forEach((command, index) => {
      if (!isRecord(command) || typeof command.type !== 'string') {
        failures.push(`${label}: commands[${index}] must have a string type`);
      }
    });
  }
  if (Array.isArray(value.checkpoints)) {
    value.checkpoints.forEach((checkpoint, index) => {
      if (!isRecord(checkpoint)) {
        failures.push(`${label}: checkpoints[${index}] must be an object`);
        return;
      }
      if (!Number.isSafeInteger(checkpoint.afterCommand) || checkpoint.afterCommand < 0) {
        failures.push(`${label}: checkpoints[${index}].afterCommand must be a non-negative safe integer`);
      }
      if (typeof checkpoint.stateHash !== 'string' || !/^sha256:[0-9a-f]{64}$/.test(checkpoint.stateHash)) {
        failures.push(`${label}: checkpoints[${index}].stateHash must match sha256:<64 lowercase hex>`);
      }
      if (!isRecord(checkpoint.state)) failures.push(`${label}: checkpoints[${index}].state must be an object`);
    });
  }
}

async function validateJsonAndFixtures() {
  const files = [];
  for (const rootName of JSON_ROOTS) {
    const root = path.join(ROOT, rootName);
    files.push(...await walkFiles(root, (filePath) => path.extname(filePath) === '.json'));
  }
  if (files.length === 0) {
    failures.push('No JSON schema/fixture documents found under packages/, apps/, or tests/');
    return;
  }

  let fixtureCount = 0;
  for (const filePath of files.sort()) {
    const value = await readJson(filePath);
    if (value === null) continue;
    // JSON Schema documents describe the shape of schemaVersion; they are not
    // runtime fixtures and must not be interpreted as fixture instances.
    if (!(isRecord(value) && typeof value.$schema === 'string')) {
      validateSchemaVersions(value, filePath);
    }
    const rel = relative(filePath);
    if (rel === 'tests/golden-replays/basic-replay.json') {
      fixtureCount += 1;
      validateReplayFixture(value, filePath);
    }
  }
  if (fixtureCount === 0) failures.push('Expected tests/golden-replays/basic-replay.json fixture was not validated');
  console.log(`Schema/fixture validation: ${files.length} JSON document(s), ${fixtureCount} replay fixture(s)`);
}

async function validateWorkflowActionRefs() {
  let workflowBytes;
  try {
    workflowBytes = await readFile(QUALITY_WORKFLOW);
  } catch (error) {
    failures.push(`${relative(QUALITY_WORKFLOW)}: unable to read active quality workflow (${error instanceof Error ? error.message : String(error)})`);
    return;
  }
  const actualWorkflowSha256 = createHash('sha256').update(workflowBytes).digest('hex');
  if (actualWorkflowSha256 !== REVIEWED_QUALITY_WORKFLOW_SHA256) {
    failures.push(
      `${relative(QUALITY_WORKFLOW)}:1: active workflow does not match the reviewed immutable contract (expected ${REVIEWED_QUALITY_WORKFLOW_SHA256}, actual ${actualWorkflowSha256})`,
    );
  }
  const workflowDirectory = path.join(ROOT, '.github/workflows');
  const workflowFiles = (await readdir(workflowDirectory, { withFileTypes: true }))
    .filter((entry) => entry.isFile() && ['.yml', '.yaml'].includes(path.extname(entry.name)))
    .map((entry) => path.join(workflowDirectory, entry.name))
    .sort();
  if (workflowFiles.length === 0) {
    failures.push('.github/workflows: no workflow files found');
    return;
  }
  let referenceCount = 0;
  for (const workflowFile of workflowFiles) {
    const contents = await readFile(workflowFile, 'utf8');
    const label = relative(workflowFile);
    contents.split('\n').forEach((line, index) => {
      if (/^\s*#/.test(line)) return;
      const lineNumber = index + 1;
      const usesCount = line.match(UNQUOTED_USES_KEY_PATTERN)?.length ?? 0;
      const withoutExpressions = line.replace(GITHUB_EXPRESSION_PATTERN, '');
      const hasUnsupportedSyntax =
        /^\s*(?:-\s+)?["']/.test(line) ||
        /^\s*\?/.test(line) ||
        /[{}]/.test(withoutExpressions) ||
        UNSUPPORTED_ANCHOR_ALIAS_PATTERN.test(line);
      if (usesCount === 0 && !hasUnsupportedSyntax) return;

      const match = line.match(BLOCK_USES_DECLARATION_PATTERN);
      if (!match || hasUnsupportedSyntax || usesCount !== 1) {
        failures.push(`${label}:${lineNumber}: invalid or unsupported uses declaration syntax`);
        return;
      }

      const ref = match[1];
      if (ref.startsWith('./')) return;
      referenceCount += 1;
      const parsed = ref.match(ACTION_REF_PATTERN);
      if (!parsed) {
        failures.push(`${label}:${lineNumber}: invalid third-party action ref ${ref}`);
        return;
      }
      if (!FULL_COMMIT_PATTERN.test(parsed[1])) {
        failures.push(`${label}:${lineNumber}: third-party action ref ${ref} must be a lowercase 40-hex commit`);
      }
      if (!match[2] || !SEMANTIC_VERSION_COMMENT_PATTERN.test(match[2])) {
        failures.push(`${label}:${lineNumber}: third-party action ref ${ref} requires a semantic version comment`);
      }
    });
  }
  console.log(`Workflow reference scan: ${workflowFiles.length} workflow(s), ${referenceCount} third-party action reference(s) checked`);
}

function commandText(command, args) {
  return [command, ...args].map((part) => JSON.stringify(part)).join(' ');
}

function runGate(label, directory, scriptName) {
  const commandArgs = ['run', scriptName];
  console.log(`${dryRun ? 'DRY-RUN' : 'RUN'} ${label}: ${commandText(npm, commandArgs)} (cwd=${relative(directory)})`);
  if (dryRun) return 0;

  const result = spawnSync(npm, commandArgs, {
    cwd: directory,
    env: process.env,
    stdio: 'inherit',
  });
  if (result.error) {
    console.error(`${label}: runner error: ${result.error.message}`);
    return 1;
  }
  const exitCode = typeof result.status === 'number' ? result.status : 1;
  if (exitCode !== 0) console.error(`${label}: exit ${exitCode}`);
  return exitCode;
}

function runCommandGate(label, command, args, directory = ROOT) {
  console.log(`${dryRun ? 'DRY-RUN' : 'RUN'} ${label}: ${commandText(command, args)} (cwd=${relative(directory)})`);
  if (dryRun) return 0;
  const result = spawnSync(command, args, { cwd: directory, env: process.env, stdio: 'inherit' });
  if (result.error) {
    console.error(`${label}: runner error: ${result.error.message}`);
    return 1;
  }
  const exitCode = typeof result.status === 'number' ? result.status : 1;
  if (exitCode !== 0) console.error(`${label}: exit ${exitCode}`);
  return exitCode;
}

async function main() {
  console.log(`Koryto26 quality gates${dryRun ? ' (dry-run)' : ''}`);
  console.log(`Authoritative source roots: ${AUTHORITATIVE_ROOTS.join(', ')}`);

  const { packages } = await validatePackageManifests();
  await scanForbiddenApis();
  await validateJsonAndFixtures();
  await validateWorkflowActionRefs();

  if (failures.length > 0) {
    console.error(`Static quality gates FAILED (${failures.length} finding(s))`);
    for (const failure of failures) console.error(`- ${failure}`);
    return 1;
  }

  const typecheckAndTestFailures = [];
  for (const packageInfo of packages) {
    for (const scriptName of ['typecheck', 'test']) {
      const exitCode = runGate(`${packageInfo.name} ${scriptName}`, packageInfo.directory, scriptName);
      if (exitCode !== 0) typecheckAndTestFailures.push(`${packageInfo.name} ${scriptName} (exit ${exitCode})`);
    }
  }
  const releaseTestExit = runCommandGate(
    'release artifact contract tests',
    process.execPath,
    ['tools/release/web-artifact.test.mjs'],
  );
  if (releaseTestExit !== 0) typecheckAndTestFailures.push(`release artifact contract tests (exit ${releaseTestExit})`);

  const rootManifestPath = path.join(ROOT, 'package.json');
  const rootManifest = await readJson(rootManifestPath);
  const buildTargets = [...packages];
  if (isRecord(rootManifest) && isRecord(rootManifest.scripts) && typeof rootManifest.scripts.build === 'string') {
    buildTargets.push({ directory: ROOT, name: `${rootManifest.name ?? 'root'} (root)`, scripts: rootManifest.scripts });
  }
  const buildableTargets = buildTargets.filter(
    (packageInfo) => typeof packageInfo.scripts.build === 'string' && packageInfo.scripts.build.trim() !== '',
  );
  if (buildableTargets.length === 0) {
    failures.push('No package manifest with a build script found; build gate cannot be silently skipped');
  }

  const buildFailures = [];
  for (const packageInfo of buildableTargets) {
    const exitCode = runGate(`${packageInfo.name} build`, packageInfo.directory, 'build');
    if (exitCode !== 0) buildFailures.push(`${packageInfo.name} build (exit ${exitCode})`);
  }

  if (typecheckAndTestFailures.length > 0 || buildFailures.length > 0 || failures.length > 0) {
    console.error('Quality gates FAILED');
    for (const failure of [...failures, ...typecheckAndTestFailures, ...buildFailures]) console.error(`- ${failure}`);
    return 1;
  }

  console.log(dryRun ? 'QUALITY_DRY_RUN_PASS' : 'QUALITY_GATES_PASS');
  return 0;
}

const exitCode = await main();
process.exit(exitCode);
