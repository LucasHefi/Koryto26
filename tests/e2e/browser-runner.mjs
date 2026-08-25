import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { readFileSync, statSync, existsSync } from 'node:fs'
import { extname, resolve, normalize, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { loadVisualFixture, artifactPaths, snapshotArtifacts, removeExpectedArtifacts, assertFreshScreenshotArtifacts } from './visual-contract.mjs'

const root = resolve(import.meta.dirname, '../..')
const distRoot = resolve(root, 'apps/game/dist')
const fixture = loadVisualFixture(resolve(root, 'tests/e2e/fixtures/visual.json'))
const visual = process.argv.includes('--visual')

let playwright
try {
  const configuredModule = process.env.KORYTO_E2E_PLAYWRIGHT_MODULE
  const moduleSpecifier = configuredModule
    ? (configuredModule.startsWith('/') ? new URL(`file://${configuredModule}`).href : configuredModule)
    : 'playwright'
  playwright = await import(moduleSpecifier)
} catch (error) {
  console.log(`OPEN browser runner import unavailable: ${error instanceof Error ? error.message : String(error)}`)
  process.exit(2)
}

const server = createServer((request, response) => {
  const requestPath = (request.url ?? '/').split('?')[0]
  const relative = requestPath === '/' ? 'index.html' : requestPath.replace(/^\/+/, '')
  const filePath = normalize(join(distRoot, relative))
  if (!filePath.startsWith(`${distRoot}/`) || !existsSync(filePath) || !statSync(filePath).isFile()) {
    response.statusCode = 404
    response.end('not found')
    return
  }
  const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json' }
  response.setHeader('content-type', types[extname(filePath)] ?? 'application/octet-stream')
  response.end(readFileSync(filePath))
})

await new Promise((resolveServer) => server.listen(0, '127.0.0.1', resolveServer))
const address = server.address()
assert.ok(address && typeof address === 'object')
const baseUrl = `http://127.0.0.1:${address.port}`
const browserName = process.env.KORYTO_E2E_BROWSER ?? 'firefox'
const browserType = playwright[browserName]
if (!browserType) {
  console.log(`OPEN unsupported Playwright browser selection: ${browserName}`)
  server.close()
  process.exit(2)
}

let browser
try {
  browser = await browserType.launch({
    headless: true,
    ...(process.env.KORYTO_E2E_BROWSER_EXECUTABLE_PATH ? { executablePath: process.env.KORYTO_E2E_BROWSER_EXECUTABLE_PATH } : {}),
  })
} catch (error) {
  console.log(`OPEN browser executable unavailable: ${error instanceof Error ? error.message : String(error)}`)
  server.close()
  process.exit(2)
}

try {
  const context = await browser.newContext({ viewport: { width: 1280, height: 720 } })
  const page = await context.newPage()
  const consoleErrors = []
  page.on('console', (message) => { if (message.type() === 'error') consoleErrors.push(message.text()) })
  page.on('pageerror', (error) => consoleErrors.push(error.message))
  await page.goto(`${baseUrl}/`, { waitUntil: 'networkidle' })
  await page.locator('#root').waitFor()
  assert.equal(await page.locator('#root > .app-shell').count(), 1)
  assert.equal(await page.locator('h1#briefing-heading').innerText(), 'Ráno, kdy se rozhoduje o létě.')
  assert.equal(await page.locator('button.button-primary').count(), 1)
  const bodyBackground = await page.locator('body').evaluate((element) => getComputedStyle(element).backgroundColor)
  assert.equal(bodyBackground, 'rgb(16, 20, 20)')
  const cssResources = await page.evaluate(() => performance.getEntriesByType('resource').some((entry) => entry.name.endsWith('.css')))
  assert.equal(cssResources, true)
  await page.locator('button.button-primary').click()
  await page.locator('#current-view-heading').waitFor()
  assert.equal(await page.locator('#current-view-heading').innerText(), 'Agenda')
  assert.equal(consoleErrors.length, 0, `browser console errors: ${consoleErrors.join('; ')}`)
  console.log('PASS browser game shell smoke')

  if (visual) {
    const artifacts = artifactPaths(fixture, root)
    const before = snapshotArtifacts(artifacts)
    removeExpectedArtifacts(artifacts)
    const startedAt = Date.now()
    for (const artifact of fixture.artifacts) {
      await page.setViewportSize(artifact.viewport)
      await page.screenshot({ path: resolve(root, artifact.file), fullPage: false })
    }
    assertFreshScreenshotArtifacts(artifacts, before, startedAt)
    console.log(`PASS visual artifacts ${artifacts.length}`)
  }

  const pwaRuntime = await page.evaluate(async () => {
    const manifestResponse = await fetch('./manifest.webmanifest')
    const manifest = await manifestResponse.json()
    if (!('serviceWorker' in navigator)) {
      return { manifestStatus: manifestResponse.status, manifest, registrations: 0, cacheKeys: [], cacheEntries: [], controlled: false }
    }
    const registration = await navigator.serviceWorker.ready
    const cacheKeys = await caches.keys()
    const cache = await caches.open('koryto26-app-shell-v1')
    const cacheEntries = (await cache.keys()).map((request) => new URL(request.url).pathname)
    return {
      manifestStatus: manifestResponse.status,
      manifest,
      registrations: (await navigator.serviceWorker.getRegistrations()).length,
      active: registration.active !== null,
      cacheKeys,
      cacheEntries,
      controlled: navigator.serviceWorker.controller !== null,
    }
  })

  assert.equal(pwaRuntime.manifestStatus, 200)
  assert.equal(pwaRuntime.manifest.display, 'standalone')
  assert.equal(pwaRuntime.registrations, 1)
  assert.equal(pwaRuntime.active, true)
  assert.equal(pwaRuntime.cacheKeys.includes('koryto26-app-shell-v1'), true)
  assert.equal(pwaRuntime.cacheEntries.some((entry) => entry.endsWith('/index.html')), true)
  console.log('PASS browser PWA manifest, service-worker registration, and shell cache')

  if (!pwaRuntime.controlled) {
    console.log('OPEN browser PWA offline reload: current page is not controlled by the service worker')
    process.exitCode = 2
  } else {
    await context.setOffline(true)
    await page.reload({ waitUntil: 'domcontentloaded' })
    await page.locator('#root > .app-shell').waitFor()
    await page.locator('#current-view-heading').waitFor()
    assert.equal(await page.locator('#current-view-heading').innerText(), 'Agenda')
    await context.setOffline(false)
    console.log('PASS browser PWA offline reload')
  }
  await context.close()
} finally {
  await browser.close()
  server.close()
}
