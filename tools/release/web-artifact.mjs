#!/usr/bin/env node

import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { readdir, readFile, rename, stat, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url))
export const DEFAULT_ROOT = path.resolve(SCRIPT_DIR, '../..')
export const PROVENANCE_PATH = 'apps/game/dist/provenance.json'
export const BUILD_COMMAND = 'corepack pnpm --filter @koryto26/game build'

const ROOT_INPUTS = [
  'package.json',
  'pnpm-lock.yaml',
  'pnpm-workspace.yaml',
  'apps/game/index.html',
  'apps/game/package.json',
  'apps/game/tsconfig.json',
  'apps/game/vite.config.ts',
  'tools/release/web-artifact.mjs',
]
const INPUT_DIRECTORIES = ['apps/game/public', 'apps/game/src']
const RESEARCH_DATA_FILES = [
  'docs/data/czech-politics/manifest.json',
  'docs/data/czech-politics/sources.jsonl',
  'docs/data/czech-politics/people.jsonl',
  'docs/data/czech-politics/roles.jsonl',
  'docs/data/czech-politics/governments.jsonl',
  'docs/data/czech-politics/government-programs.jsonl',
  'docs/data/czech-politics/elections.jsonl',
  'docs/data/czech-politics/election-results.jsonl',
  'docs/data/czech-politics/parties.jsonl',
  'docs/data/czech-politics/party-leadership.jsonl',
  'docs/data/czech-politics/party-programs.jsonl',
  'docs/data/czech-politics/positions.jsonl',
  'docs/data/czech-politics/business-interests.jsonl',
  'docs/data/czech-politics/public-events.jsonl',
]
const SKIP_DIRECTORIES = new Set(['build', 'coverage', 'dist', 'node_modules', '.git', '.vite', '.cache', 'test', 'tests'])
const SKIP_FILE_PATTERN = /(?:^|\.)test\.[^.]+$|\.tsbuildinfo$/
const SHA256_PATTERN = /^[0-9a-f]{64}$/

function sha256(bytes) {
  return createHash('sha256').update(bytes).digest('hex')
}

function assertInsideRoot(root, relativePath) {
  if (typeof relativePath !== 'string' || relativePath.length === 0 || path.isAbsolute(relativePath)) {
    throw new Error(`Unsafe manifest path: ${String(relativePath)}`)
  }
  const normalized = relativePath.replaceAll('\\', '/')
  if (normalized.split('/').some((part) => part === '' || part === '.' || part === '..')) {
    throw new Error(`Unsafe manifest path: ${relativePath}`)
  }
    const resolved = path.resolve(root, normalized)
  if (resolved === root || !resolved.startsWith(`${root}${path.sep}`)) {
    throw new Error(`Manifest path escapes repository root: ${relativePath}`)
  }
  return resolved
}

async function walkFiles(root, directory, { skipDirectories = SKIP_DIRECTORIES, skipFiles = SKIP_FILE_PATTERN } = {}) {
  const result = []
  async function walk(current) {
    let entries
    try {
      entries = await readdir(current, { withFileTypes: true })
    } catch (error) {
      if (error && typeof error === 'object' && error.code === 'ENOENT') return
      throw error
    }
    for (const entry of entries.sort((left, right) => left.name.localeCompare(right.name))) {
      if (entry.isSymbolicLink()) throw new Error(`Symlink is forbidden in release inputs: ${path.relative(root, path.join(current, entry.name))}`)
      if (entry.isDirectory()) {
        if (!skipDirectories.has(entry.name)) await walk(path.join(current, entry.name))
        continue
      }
      if (!entry.isFile() || skipFiles?.test(entry.name)) continue
      result.push(path.relative(root, path.join(current, entry.name)).replaceAll('\\', '/'))
    }
  }
  await walk(directory)
  return result
}

export async function collectBuildInputPaths(root = DEFAULT_ROOT) {
  const resolvedRoot = path.resolve(root)
  const candidates = [...ROOT_INPUTS]
  candidates.push(...RESEARCH_DATA_FILES)
  for (const directory of INPUT_DIRECTORIES) {
    candidates.push(...await walkFiles(resolvedRoot, path.join(resolvedRoot, directory)))
  }
  const packagesRoot = path.join(resolvedRoot, 'packages')
  let packageEntries = []
  try {
    packageEntries = await readdir(packagesRoot, { withFileTypes: true })
  } catch (error) {
    if (!(error && typeof error === 'object' && error.code === 'ENOENT')) throw error
  }
  for (const entry of packageEntries.sort((left, right) => left.name.localeCompare(right.name))) {
    if (!entry.isDirectory()) continue
    const packageRoot = path.join(packagesRoot, entry.name)
    for (const filename of ['package.json', 'tsconfig.json', 'tsconfig.build.json']) {
      try {
        if ((await stat(path.join(packageRoot, filename))).isFile()) candidates.push(`packages/${entry.name}/${filename}`)
      } catch (error) {
        if (!(error && typeof error === 'object' && error.code === 'ENOENT')) throw error
      }
    }
    candidates.push(...await walkFiles(resolvedRoot, path.join(packageRoot, 'src')))
  }
  const unique = [...new Set(candidates)].sort()
  for (const relativePath of unique) {
    const file = assertInsideRoot(resolvedRoot, relativePath)
    let metadata
    try {
      metadata = await stat(file)
    } catch {
      throw new Error(`Required build input is missing: ${relativePath}`)
    }
    if (!metadata.isFile()) throw new Error(`Build input is not a regular file: ${relativePath}`)
  }
  return unique
}

export async function collectArtifactPaths(root = DEFAULT_ROOT) {
  const resolvedRoot = path.resolve(root)
  const dist = path.join(resolvedRoot, 'apps/game/dist')
  const files = await walkFiles(resolvedRoot, dist, { skipDirectories: new Set(), skipFiles: null })
  return files.filter((relativePath) => relativePath !== PROVENANCE_PATH).sort()
}

async function describeFiles(root, relativePaths) {
  const records = []
  for (const relativePath of relativePaths) {
    const bytes = await readFile(assertInsideRoot(root, relativePath))
    records.push({ path: relativePath, bytes: bytes.byteLength, sha256: sha256(bytes) })
  }
  return records
}

export function digestFileRecords(records) {
  const digest = createHash('sha256')
  for (const record of records) digest.update(`${record.path}\0${record.bytes}\0${record.sha256}\n`)
  return digest.digest('hex')
}

function gitValue(root, args) {
  const result = spawnSync('git', args, { cwd: root, encoding: 'utf8' })
  return result.status === 0 ? result.stdout.trim() : null
}

export async function createProvenance(root = DEFAULT_ROOT, overrides = {}) {
  const resolvedRoot = path.resolve(root)
  const rootManifest = JSON.parse(await readFile(path.join(resolvedRoot, 'package.json'), 'utf8'))
  const sourceFiles = await describeFiles(resolvedRoot, await collectBuildInputPaths(resolvedRoot))
  const artifactPaths = await collectArtifactPaths(resolvedRoot)
  if (!artifactPaths.includes('apps/game/dist/index.html')) throw new Error('Built artifact is missing apps/game/dist/index.html')
  const artifactFiles = await describeFiles(resolvedRoot, artifactPaths)
  const sourceRevision = overrides.sourceRevision ?? gitValue(resolvedRoot, ['rev-parse', 'HEAD'])
  const statusOutput = overrides.statusOutput ?? gitValue(resolvedRoot, ['status', '--porcelain=v1', '--untracked-files=all'])
  const sourceDigest = digestFileRecords(sourceFiles)
  const artifactDigest = digestFileRecords(artifactFiles)
  return {
    schemaVersion: 1,
    artifactType: 'koryto26-web-dist',
    applicationVersion: rootManifest.version,
    generatedAt: overrides.generatedAt ?? new Date().toISOString(),
    sourceRevision,
    sourceDigest,
    source: {
      revision: sourceRevision,
      worktreeState: statusOutput === null ? 'unavailable' : statusOutput === '' ? 'clean' : 'modified',
      digestAlgorithm: 'sha256',
      digest: sourceDigest,
      files: sourceFiles,
    },
    build: {
      command: BUILD_COMMAND,
      nodeVersion: overrides.nodeVersion ?? process.version,
      packageManager: rootManifest.packageManager,
    },
    artifact: {
      root: 'apps/game/dist',
      digestAlgorithm: 'sha256',
      digest: artifactDigest,
      files: artifactFiles,
    },
  }
}

function validateRecordList(value, label) {
  if (!Array.isArray(value) || value.length === 0) throw new Error(`${label}.files must be a non-empty array`)
  let previous = ''
  for (const record of value) {
    if (!record || typeof record !== 'object' || Array.isArray(record)) throw new Error(`${label}.files contains a non-object record`)
    if (typeof record.path !== 'string' || record.path <= previous) throw new Error(`${label}.files paths must be unique and sorted`)
    if (!Number.isSafeInteger(record.bytes) || record.bytes < 0) throw new Error(`${label}.files has an invalid byte count for ${record.path}`)
    if (typeof record.sha256 !== 'string' || !SHA256_PATTERN.test(record.sha256)) throw new Error(`${label}.files has an invalid SHA-256 for ${record.path}`)
    previous = record.path
  }
}

export async function verifyProvenance(root = DEFAULT_ROOT) {
  const resolvedRoot = path.resolve(root)
  const manifestPath = path.join(resolvedRoot, PROVENANCE_PATH)
  let manifest
  try {
    manifest = JSON.parse(await readFile(manifestPath, 'utf8'))
  } catch (error) {
    throw new Error(`Unable to read ${PROVENANCE_PATH}: ${error instanceof Error ? error.message : String(error)}`)
  }
  if (!manifest || typeof manifest !== 'object' || Array.isArray(manifest)) throw new Error('Provenance manifest must be an object')
  if (manifest.schemaVersion !== 1 || manifest.artifactType !== 'koryto26-web-dist') throw new Error('Unsupported provenance schema or artifact type')
  if (!manifest.source || typeof manifest.source !== 'object' || !manifest.artifact || typeof manifest.artifact !== 'object') {
    throw new Error('Provenance source/artifact sections are missing')
  }
  validateRecordList(manifest.source.files, 'source')
  validateRecordList(manifest.artifact.files, 'artifact')

  const expectedSources = await collectBuildInputPaths(resolvedRoot)
  const expectedArtifacts = await collectArtifactPaths(resolvedRoot)
  const declaredSources = manifest.source.files.map((record) => record.path)
  const declaredArtifacts = manifest.artifact.files.map((record) => record.path)
  if (JSON.stringify(declaredSources) !== JSON.stringify(expectedSources)) throw new Error('Provenance source inventory does not match current build inputs')
  if (JSON.stringify(declaredArtifacts) !== JSON.stringify(expectedArtifacts)) throw new Error('Provenance artifact inventory does not match current dist output')

  const actualSourceFiles = await describeFiles(resolvedRoot, expectedSources)
  const actualArtifactFiles = await describeFiles(resolvedRoot, expectedArtifacts)
  const sourceDigest = digestFileRecords(actualSourceFiles)
  const artifactDigest = digestFileRecords(actualArtifactFiles)
  if (JSON.stringify(actualSourceFiles) !== JSON.stringify(manifest.source.files)) throw new Error('A build input differs from the provenance record')
  if (JSON.stringify(actualArtifactFiles) !== JSON.stringify(manifest.artifact.files)) throw new Error('A dist file differs from the provenance record')
  if (manifest.source.digest !== sourceDigest || manifest.sourceDigest !== sourceDigest) throw new Error('Source aggregate digest mismatch')
  if (manifest.artifact.digest !== artifactDigest) throw new Error('Artifact aggregate digest mismatch')
  return {
    valid: true,
    sourceDigest,
    artifactDigest,
    sourceRevision: typeof manifest.sourceRevision === 'string' ? manifest.sourceRevision : null,
    worktreeState: manifest.source.worktreeState,
    sourceFiles: actualSourceFiles.length,
    artifactFiles: actualArtifactFiles.length,
  }
}

export async function writeProvenance(root = DEFAULT_ROOT, overrides = {}) {
  const resolvedRoot = path.resolve(root)
  const manifest = await createProvenance(resolvedRoot, overrides)
  const target = path.join(resolvedRoot, PROVENANCE_PATH)
  const temporary = `${target}.tmp-${process.pid}`
  await writeFile(temporary, `${JSON.stringify(manifest, null, 2)}\n`, { encoding: 'utf8', flag: 'wx' })
  await rename(temporary, target)
  return manifest
}

function runBuild(root) {
  const result = spawnSync('corepack', ['pnpm', '--filter', '@koryto26/game', 'build'], {
    cwd: root,
    env: process.env,
    stdio: 'inherit',
  })
  if (result.error) throw result.error
  if (result.status !== 0) throw new Error(`Web build failed with exit ${result.status ?? 'unknown'}`)
}

async function main() {
  const [mode = 'verify', ...rest] = process.argv.slice(2)
  if (rest.length > 0 || !['build', 'verify'].includes(mode)) {
    console.error('Usage: node tools/release/web-artifact.mjs <build|verify>')
    return 2
  }
  if (mode === 'build') {
    runBuild(DEFAULT_ROOT)
    await writeProvenance(DEFAULT_ROOT)
  }
  const result = await verifyProvenance(DEFAULT_ROOT)
  console.log(`${mode === 'build' ? 'WEB_ARTIFACT_BUILD_PASS' : 'WEB_ARTIFACT_VERIFY_PASS'} ${JSON.stringify(result)}`)
  return 0
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().then(
    (code) => process.exit(code),
    (error) => {
      console.error(error instanceof Error ? error.message : String(error))
      process.exit(1)
    },
  )
}
