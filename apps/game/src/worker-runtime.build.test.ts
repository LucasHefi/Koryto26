import assert from 'node:assert/strict'
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises'
import test from 'node:test'
import { tmpdir } from 'node:os'
import { dirname, resolve } from 'node:path'
import { build } from 'vite'

const appRoot = resolve(dirname(new URL(import.meta.url).pathname), '..')

test('production build bundles the Worker entry instead of copying TypeScript source', async () => {
  const outputRoot = await mkdtemp(resolve(tmpdir(), 'koryto26-worker-build-'))
  try {
    await build({
      root: appRoot,
      configFile: resolve(appRoot, 'vite.config.ts'),
      build: { outDir: outputRoot, emptyOutDir: true },
    })

    const assets = await readdir(resolve(outputRoot, 'assets'))
    const workerAssets = assets.filter((asset) => /^engine\.worker-[^/]+\.js$/.test(asset))
    assert.notEqual(workerAssets.length, 0, 'Vite must emit a JavaScript Worker asset')
    assert.equal(assets.some((asset) => /^engine\.worker-[^/]+\.ts$/.test(asset)), false)

    for (const asset of workerAssets) {
      const source = await readFile(resolve(outputRoot, 'assets', asset), 'utf8')
      assert.doesNotMatch(source, /\.\.\/\.\.\/\.\.\/packages\/[^\s'"`]+\/src\//)
      assert.doesNotMatch(source, /from ['"][^'"]+\.ts['"]/)
    }
  } finally {
    await rm(outputRoot, { recursive: true, force: true })
  }
})
