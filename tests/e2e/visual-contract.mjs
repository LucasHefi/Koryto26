import { closeSync, constants as fsConstants, lstatSync, openSync, readFileSync, readdirSync, realpathSync, unlinkSync } from 'node:fs'
import { basename, dirname, normalize, relative, resolve, sep } from 'node:path'

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])

function contained(root, target) {
  const path = relative(root, target)
  return (path === '' || (path !== '..' && !path.startsWith(`..${sep}`))) && resolve(root, path) === target
}

function assertSafeArtifactFile(artifact) {
  let stat
  try { stat = lstatSync(artifact.path) } catch (error) {
    if (error?.code === 'ENOENT') return false
    throw error
  }
  if (stat.isSymbolicLink() || !stat.isFile() || !contained(artifact.artifactRoot, realpathSync(artifact.path))) {
    throw new Error(`Visual artifact is not a safe regular file: ${artifact.file}`)
  }
  return true
}

function readSafeArtifact(artifact) {
  const descriptor = openSync(artifact.path, fsConstants.O_RDONLY | (fsConstants.O_NOFOLLOW ?? 0))
  try { return readFileSync(descriptor) } finally { closeSync(descriptor) }
}

export function loadVisualFixture(fixturePath) {
  const fixture = JSON.parse(readFileSync(fixturePath, 'utf8'))
  if (!fixture || typeof fixture !== 'object' || !Array.isArray(fixture.artifacts) || fixture.artifacts.length === 0) {
    throw new Error('Visual fixture must declare at least one artifact.')
  }
  if (typeof fixture.route !== 'string' || !fixture.route.startsWith('/') || fixture.route.startsWith('//')) {
    throw new Error('Visual fixture route must be a root-relative URL path.')
  }
  const declaredFiles = new Set()
  for (const artifact of fixture.artifacts) {
    if (!artifact || typeof artifact.file !== 'string' || artifact.file.length === 0 || !Number.isInteger(artifact.width) || !Number.isInteger(artifact.height)) {
      throw new Error('Each visual artifact must declare a unique file, integer width, and integer height.')
    }
    const normalizedFile = normalize(artifact.file)
    if (declaredFiles.has(normalizedFile)) {
      throw new Error(`Visual fixture contains a duplicate artifact path: ${artifact.file}`)
    }
    declaredFiles.add(normalizedFile)
    if (!artifact.viewport || typeof artifact.viewport !== 'object' || !Number.isInteger(artifact.viewport.width) || !Number.isInteger(artifact.viewport.height)) {
      throw new Error(`Each visual artifact must declare an integer viewport: ${artifact.file}`)
    }
    if (artifact.width <= 0 || artifact.height <= 0 || artifact.viewport.width <= 0 || artifact.viewport.height <= 0) {
      throw new Error(`Visual artifact dimensions must be positive: ${artifact.file}`)
    }
    if (artifact.viewport.width !== artifact.width || artifact.viewport.height !== artifact.height) {
      throw new Error(`Visual artifact viewport and output dimensions must match: ${artifact.file}`)
    }
  }
  return fixture
}

export function artifactPaths(fixture, root) {
  const lexicalArtifactRoot = resolve(root, 'tests/e2e/artifacts')
  const artifactRoot = realpathSync(lexicalArtifactRoot)
  if (artifactRoot !== lexicalArtifactRoot) {
    throw new Error('Visual artifact root must not be a symbolic link')
  }
  const resolvedArtifacts = new Set()
  return fixture.artifacts.map((artifact) => {
    const candidate = resolve(root, artifact.file)
    if (!contained(artifactRoot, candidate)) {
      throw new Error(`Visual artifact escapes repository artifact root: ${artifact.file}`)
    }
    const parent = realpathSync(dirname(candidate))
    if (!contained(artifactRoot, parent)) {
      throw new Error(`Visual artifact parent escapes repository artifact root: ${artifact.file}`)
    }
    try {
      const stat = lstatSync(candidate)
      if (stat.isSymbolicLink() || !stat.isFile() || !contained(artifactRoot, realpathSync(candidate))) throw new Error(`Visual artifact is not a safe regular file: ${artifact.file}`)
    } catch (error) {
      if (error?.code !== 'ENOENT') throw error
    }
    const finalPath = resolve(parent, candidate.split(sep).pop())
    if (resolvedArtifacts.has(finalPath)) throw new Error(`Visual fixture resolves duplicate artifact paths: ${artifact.file}`)
    resolvedArtifacts.add(finalPath)
    return {
      ...artifact,
      path: finalPath,
      artifactRoot,
    }
  })
}

export function snapshotArtifacts(artifacts) {
  return new Map(artifacts.map((artifact) => {
    let stat
    try { stat = lstatSync(artifact.path) } catch (error) {
      if (error?.code === 'ENOENT') return [artifact.path, null]
      throw error
    }
    if (stat.isSymbolicLink() || !stat.isFile() || !contained(artifact.artifactRoot, realpathSync(artifact.path))) throw new Error(`Visual artifact is not a safe regular file: ${artifact.file}`)
    return [artifact.path, { mtimeMs: stat.mtimeMs, size: stat.size }]
  }))
}

export function removeExpectedArtifacts(artifacts) {
  for (const artifact of artifacts) {
    if (!assertSafeArtifactFile(artifact)) continue
    unlinkSync(artifact.path)
  }
}

function pngDimensions(buffer) {
  if (buffer.length < 8 || !buffer.subarray(0, 8).equals(PNG_SIGNATURE)) return null
  let offset = 8
  let header = null
  let idat = false
  let seenIdat = false
  let ended = false
  let crc = 0xffffffff
  const crcTable = Array.from({ length: 256 }, (_, index) => {
    let value = index
    for (let bit = 0; bit < 8; bit++) value = (value & 1) ? (value >>> 1) ^ 0xedb88320 : value >>> 1
    return value >>> 0
  })
  const chunkCrc = (chunk) => {
    crc = 0xffffffff
    for (const byte of chunk) crc = crcTable[(crc ^ byte) & 0xff] ^ (crc >>> 8)
    return (crc ^ 0xffffffff) >>> 0
  }
  while (offset < buffer.length) {
    if (buffer.length - offset < 12) return null
    const length = buffer.readUInt32BE(offset)
    const chunkEnd = offset + 12 + length
    if (chunkEnd > buffer.length) return null
    const type = buffer.toString('ascii', offset + 4, offset + 8)
    if (!/^[A-Z][A-Za-z0-9]{3}$/.test(type)) return null
    const expectedCrc = buffer.readUInt32BE(offset + 8 + length)
    if (chunkCrc(buffer.subarray(offset + 4, offset + 8 + length)) !== expectedCrc) return null
    if (type === 'IHDR') {
      if (header || offset !== 8 || length !== 13 || seenIdat) return null
      header = { width: buffer.readUInt32BE(offset + 8), height: buffer.readUInt32BE(offset + 12) }
    } else if (type === 'IDAT') {
      if (!header || ended) return null
      idat = true
      seenIdat = true
    }
    else if (type === 'IEND') {
      if (!header || !idat || length !== 0 || ended) return null
      ended = true
      if (chunkEnd !== buffer.length) return null
    }
    offset = chunkEnd
  }
  return header && idat && ended && header.width > 0 && header.height > 0 ? header : null
}

export function assertFreshScreenshotArtifacts(artifacts, before, startedAt = 0) {
  const failures = []
  for (const artifact of artifacts) {
    let stat
    try { stat = lstatSync(artifact.path) } catch (error) {
      if (error?.code !== 'ENOENT') throw error
      failures.push(`${artifact.file}: missing fresh screenshot`)
      continue
    }
    if (stat.isSymbolicLink() || !stat.isFile() || !contained(artifact.artifactRoot, realpathSync(artifact.path))) throw new Error(`Visual artifact is not a safe regular file: ${artifact.file}`)
    if (stat.size <= 0) {
      failures.push(`${artifact.file}: screenshot is empty`)
      continue
    }
    const previous = before.get(artifact.path)
    const fresh = previous === null || previous === undefined
      ? stat.mtimeMs >= startedAt
      : stat.mtimeMs > previous.mtimeMs || stat.size !== previous.size
    if (!fresh) failures.push(`${artifact.file}: screenshot was not freshly produced`)

    const dimensions = pngDimensions(readSafeArtifact(artifact))
    if (dimensions === null) {
      failures.push(`${artifact.file}: artifact failed structural PNG integrity validation`)
      continue
    }
    if (dimensions.width !== artifact.width || dimensions.height !== artifact.height) {
      failures.push(`${artifact.file}: expected ${artifact.width}x${artifact.height}, got ${dimensions.width}x${dimensions.height}`)
    }
  }
  if (failures.length > 0) throw new Error(failures.join('; '))
}

export function assertArtifactFilenameSet(artifacts) {
  const expected = new Set(artifacts.map((artifact) => basename(artifact.path)))
  const actual = readdirSync(artifacts[0].artifactRoot, { withFileTypes: true }).map((entry) => entry.name).sort()
  const expectedSorted = [...expected].sort()
  if (actual.length !== expectedSorted.length || actual.some((name, index) => name !== expectedSorted[index])) {
    throw new Error(`Visual artifact filename set mismatch: expected [${expectedSorted.join(', ')}], found [${actual.join(', ')}]`)
  }
}
