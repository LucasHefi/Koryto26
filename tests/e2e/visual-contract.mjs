import { existsSync, readFileSync, statSync, unlinkSync } from 'node:fs'
import { resolve } from 'node:path'

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])

export function loadVisualFixture(fixturePath) {
  const fixture = JSON.parse(readFileSync(fixturePath, 'utf8'))
  if (!fixture || typeof fixture !== 'object' || !Array.isArray(fixture.artifacts) || fixture.artifacts.length === 0) {
    throw new Error('Visual fixture must declare at least one artifact.')
  }
  for (const artifact of fixture.artifacts) {
    if (!artifact || typeof artifact.file !== 'string' || !Number.isInteger(artifact.width) || !Number.isInteger(artifact.height)) {
      throw new Error('Each visual artifact must declare file, integer width, and integer height.')
    }
    if (artifact.width <= 0 || artifact.height <= 0) {
      throw new Error(`Visual artifact dimensions must be positive: ${artifact.file}`)
    }
  }
  return fixture
}

export function artifactPaths(fixture, root) {
  return fixture.artifacts.map((artifact) => ({
    ...artifact,
    path: resolve(root, artifact.file),
  }))
}

export function snapshotArtifacts(artifacts) {
  return new Map(artifacts.map((artifact) => {
    if (!existsSync(artifact.path)) return [artifact.path, null]
    const stat = statSync(artifact.path)
    return [artifact.path, { mtimeMs: stat.mtimeMs, size: stat.size }]
  }))
}

export function removeExpectedArtifacts(artifacts) {
  for (const artifact of artifacts) {
    if (existsSync(artifact.path)) unlinkSync(artifact.path)
  }
}

function pngDimensions(buffer) {
  if (buffer.length < 24 || !buffer.subarray(0, 8).equals(PNG_SIGNATURE)) return null
  if (buffer.readUInt32BE(8) !== 13 || buffer.toString('ascii', 12, 16) !== 'IHDR') return null
  return { width: buffer.readUInt32BE(16), height: buffer.readUInt32BE(20) }
}

export function assertFreshScreenshotArtifacts(artifacts, before, startedAt = 0) {
  const failures = []
  for (const artifact of artifacts) {
    if (!existsSync(artifact.path)) {
      failures.push(`${artifact.file}: missing fresh screenshot`)
      continue
    }
    const stat = statSync(artifact.path)
    if (stat.size <= 0) {
      failures.push(`${artifact.file}: screenshot is empty`)
      continue
    }
    const previous = before.get(artifact.path)
    const fresh = previous === null || previous === undefined
      ? stat.mtimeMs >= startedAt
      : stat.mtimeMs > previous.mtimeMs || stat.size !== previous.size
    if (!fresh) failures.push(`${artifact.file}: screenshot was not freshly produced`)

    const dimensions = pngDimensions(readFileSync(artifact.path))
    if (dimensions === null) {
      failures.push(`${artifact.file}: artifact is not a decodable PNG`)
      continue
    }
    if (dimensions.width !== artifact.width || dimensions.height !== artifact.height) {
      failures.push(`${artifact.file}: expected ${artifact.width}x${artifact.height}, got ${dimensions.width}x${dimensions.height}`)
    }
  }
  if (failures.length > 0) throw new Error(failures.join('; '))
}
