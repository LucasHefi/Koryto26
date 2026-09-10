import assert from 'node:assert/strict'
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'

import { PROVENANCE_PATH, verifyProvenance, writeProvenance } from './web-artifact.mjs'

async function fixture() {
  const root = await mkdtemp(path.join(os.tmpdir(), 'koryto26-provenance-'))
  const files = {
    'package.json': '{"name":"fixture","version":"0.1.0","packageManager":"pnpm@9.15.9"}\n',
    'pnpm-lock.yaml': 'lockfileVersion: 9\n',
    'pnpm-workspace.yaml': 'packages: []\n',
    'apps/game/index.html': '<main id="root"></main>\n',
    'apps/game/package.json': '{"name":"game"}\n',
    'apps/game/tsconfig.json': '{}\n',
    'apps/game/vite.config.ts': "export default { base: './' }\n",
    'tools/release/web-artifact.mjs': 'export const fixture = true\n',
    'docs/data/czech-politics/manifest.json': '{"schemaVersion":1}\n',
    'docs/data/czech-politics/sources.jsonl': '{}\n',
    'docs/data/czech-politics/people.jsonl': '{}\n',
    'docs/data/czech-politics/roles.jsonl': '{}\n',
    'docs/data/czech-politics/governments.jsonl': '{}\n',
    'docs/data/czech-politics/government-programs.jsonl': '{}\n',
    'docs/data/czech-politics/elections.jsonl': '{}\n',
    'docs/data/czech-politics/election-results.jsonl': '{}\n',
    'docs/data/czech-politics/parties.jsonl': '{}\n',
    'docs/data/czech-politics/party-leadership.jsonl': '{}\n',
    'docs/data/czech-politics/party-programs.jsonl': '{}\n',
    'docs/data/czech-politics/positions.jsonl': '{}\n',
    'docs/data/czech-politics/business-interests.jsonl': '{}\n',
    'docs/data/czech-politics/public-events.jsonl': '{}\n',
    'apps/game/public/manifest.webmanifest': '{}\n',
    'apps/game/src/main.tsx': 'export const value = 1\n',
    'apps/game/src/main.test.ts': 'throw new Error("tests are not build inputs")\n',
    'packages/engine-core/package.json': '{"name":"engine"}\n',
    'packages/engine-core/tsconfig.json': '{}\n',
    'packages/engine-core/src/index.ts': 'export const engine = true\n',
    'packages/engine-core/test/ignored.test.ts': 'ignored\n',
    'apps/game/dist/index.html': '<script src="./assets/app.js"></script>\n',
    'apps/game/dist/assets/app.js': 'console.log("fixture")\n',
  }
  for (const [relativePath, contents] of Object.entries(files)) {
    const target = path.join(root, relativePath)
    await mkdir(path.dirname(target), { recursive: true })
    await writeFile(target, contents)
  }
  return root
}

test('web provenance binds the exact build inputs and dist files', async () => {
  const root = await fixture()
  try {
    await writeProvenance(root, {
      generatedAt: '2026-08-27T00:00:00.000Z',
      sourceRevision: '0123456789012345678901234567890123456789',
      statusOutput: '',
      nodeVersion: 'v22.0.0',
    })
    const result = await verifyProvenance(root)
    assert.equal(result.valid, true)
    assert.equal(result.worktreeState, 'clean')
    const manifest = JSON.parse(await readFile(path.join(root, PROVENANCE_PATH), 'utf8'))
    assert.equal(manifest.source.files.some((record) => record.path.endsWith('.test.ts')), false)
    assert.equal(manifest.artifact.files.some((record) => record.path === PROVENANCE_PATH), false)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('web provenance rejects source, artifact and inventory drift', async () => {
  const root = await fixture()
  try {
    await writeProvenance(root, { generatedAt: '2026-08-27T00:00:00.000Z', sourceRevision: null, statusOutput: ' M source' })
    await writeFile(path.join(root, 'apps/game/dist/assets/app.js'), 'tampered\n')
    await assert.rejects(verifyProvenance(root), /dist file differs/)

    await writeFile(path.join(root, 'apps/game/dist/assets/app.js'), 'console.log("fixture")\n')
    await writeFile(path.join(root, 'apps/game/src/main.tsx'), 'export const value = 2\n')
    await assert.rejects(verifyProvenance(root), /build input differs/)

    await writeFile(path.join(root, 'apps/game/src/main.tsx'), 'export const value = 1\n')
    await writeFile(path.join(root, 'apps/game/dist/assets/extra.css'), 'body{}\n')
    await assert.rejects(verifyProvenance(root), /artifact inventory/)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})
