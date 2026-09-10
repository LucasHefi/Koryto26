import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { constants, closeSync, existsSync, lstatSync, mkdirSync, mkdtempSync, openSync, readFileSync, realpathSync, renameSync, rmSync } from 'node:fs'
import { dirname, extname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { pathToFileURL } from 'node:url'
import { spawnSync } from 'node:child_process'
import { loadVisualFixture, artifactPaths, snapshotArtifacts, removeExpectedArtifacts, assertFreshScreenshotArtifacts, assertArtifactFilenameSet } from './visual-contract.mjs'
import { decodeSave } from '../../packages/save-io/src/index.ts'
import { applyCampaignAction, createGameCampaignState, toCampaignProjection } from '../../packages/engine-core/src/game-campaign.ts'
import { campaignCheckpoint } from '../../apps/game/src/game-model.ts'
import { GAME_RUNTIME_DATE, GAME_RUNTIME_SEED } from '../../apps/game/src/worker-runtime.ts'

const root = resolve(import.meta.dirname, '../..')
const dist = resolve(root, 'apps/game/dist')
const artifacts = '/tmp/k26-engine-ui-20260908/browser'
const timeout = 30000
const viewports = [320, 375, 768, 1440]
const positive = { policy: 'investment', partner: 'birch:services', event: 'transparent', communication: 'facts' }
const alternative = { policy: 'relief', partner: 'cinder:tax-relief', event: 'conceal', communication: 'campaign' }
const visual = process.argv.includes('--visual')
let serviceWorkerRevision = 1

class CapabilityUnavailable extends Error {}
const explain = (error) => error instanceof Error ? error.message : String(error)
const format = (value) => new Intl.NumberFormat('cs-CZ', { maximumFractionDigits: 2 }).format(value)
const within = (parent, child) => { const path = relative(parent, child); return path !== '..' && !path.startsWith(`..${sep}`) && !isAbsolute(path) }

async function browserModule() {
  try {
    const configured = process.env.KORYTO_E2E_PLAYWRIGHT_MODULE
    return await import(configured ? isAbsolute(configured) ? pathToFileURL(configured).href : configured : 'playwright')
  } catch (error) { throw new CapabilityUnavailable(`Playwright unavailable: ${explain(error)}`) }
}

function staticServer() {
  if (!existsSync(resolve(dist, 'index.html'))) throw new CapabilityUnavailable('Build apps/game/dist before running the campaign browser check.')
  assert.equal(realpathSync(dist), dist, 'dist must be a real directory within this checkout')
  return createServer((request, response) => {
    let descriptor
    try {
      if (request.method !== 'GET' && request.method !== 'HEAD') { response.writeHead(405); response.end(); return }
      const pathname = decodeURIComponent((request.url ?? '/').split('?')[0])
      if (!pathname.startsWith('/') || pathname.includes('\\') || pathname.includes('\0') || pathname.split('/').includes('..')) throw new Error('Unsafe path')
      const file = resolve(dist, `.${pathname === '/' ? '/index.html' : pathname}`)
      if (!within(dist, file)) throw new Error('Outside dist')
      const stat = lstatSync(file)
      if (!stat.isFile() || stat.isSymbolicLink() || !within(dist, realpathSync(file))) throw new Error('Unsafe file')
      descriptor = openSync(file, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0))
      const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon' }
      response.setHeader('content-type', types[extname(file)] ?? 'application/octet-stream')
      response.setHeader('x-content-type-options', 'nosniff')
      response.setHeader('cache-control', 'no-cache')
      const bytes = readFileSync(descriptor)
      response.end(request.method === 'HEAD' ? undefined : pathname === '/sw.js'
        ? Buffer.concat([bytes, Buffer.from(`\n// campaign-e2e-update-revision:${serviceWorkerRevision}\n`)]) : bytes)
    } catch { response.writeHead(404); response.end('not found') }
    finally { if (descriptor !== undefined) closeSync(descriptor) }
  })
}

function stateFromExport(bytes, expectedActions) {
  const document = decodeSave(new Uint8Array(bytes))
  assert.equal(document.payload.rootSeed, String(GAME_RUNTIME_SEED), 'save preserves the campaign seed')
  const saved = document.payload.state
  assert.ok(saved && typeof saved === 'object' && Array.isArray(saved.actions), 'save includes action history')
  const actions = saved.actions.map((marker) => {
    assert.equal(typeof marker, 'string')
    assert.ok(marker.startsWith('campaign-v1:'), 'every action has the payload-log version')
    const action = JSON.parse(marker.slice('campaign-v1:'.length))
    assert.deepEqual(Object.keys(action).sort(), ['choice', 'intent', 'type'])
    assert.equal(action.type, 'campaign-action')
    return action
  })
  assert.deepEqual(actions, expectedActions, 'export preserves every UI intent and complete choice payload exactly once')
  assert.equal(actions[0].intent, 'start')
  assert.ok(['standard', 'mandate', 'crisis', 'career', 'sandbox'].includes(actions[0].choice))
  let canonical = createGameCampaignState(GAME_RUNTIME_SEED, GAME_RUNTIME_DATE, actions[0].choice)
  for (const action of actions.slice(1)) {
    const result = applyCampaignAction(canonical, action)
    assert.equal(result.accepted, true, `exported action ${action.intent}:${action.choice} replays: ${result.errors.join(', ')}`)
    canonical = result.state
  }
  const projection = toCampaignProjection(canonical)
  assert.deepEqual(saved.campaign, { schemaVersion: projection.schemaVersion, date: projection.date, checkpoint: campaignCheckpoint(projection) }, 'save checkpoint agrees with replayed public projection')
  assert.equal(document.payload.gameDate, projection.date)
  assert.equal(saved.phase, projection.phase === 'negotiation' ? 'coalition' : projection.phase)
  return { document, projection, canonical }
}

async function ready(page, count) {
  await page.waitForFunction((expected) => {
    const status = document.querySelector('.save-status')?.textContent
    const buttons = [...document.querySelectorAll('.save-controls-actions button')]
    return status === `Save připraven · ${expected} akcí` && buttons.length === 2 && buttons.every((button) => !button.disabled)
  }, count, { timeout })
}

async function identity(page) {
  return page.locator('.campaign-play, .mandate-play').evaluate((element) => ({
    date: element.getAttribute('data-game-date') ?? element.querySelector('.campaign-clock time')?.getAttribute('datetime'),
    round: element.hasAttribute('data-game-round') ? element.getAttribute('data-game-round') : element.querySelector('.campaign-clock span')?.textContent,
    phase: element.querySelector('#campaign-phase-heading')?.textContent,
    actions: [...element.querySelectorAll('button[data-intent]')].map((button) => ({ intent: button.dataset.intent, choice: button.dataset.choice })),
    result: element.querySelector('.campaign-results-table')?.textContent ?? null,
  }))
}

async function action(page, log, intent, choice) {
  const button = page.locator(`button[data-intent="${intent}"][data-choice="${choice}"]`)
  assert.equal(await button.count(), 1, `one available ${intent}:${choice} control`)
  await button.click()
  log.push({ type: 'campaign-action', intent, choice })
  await ready(page, log.length)
  assert.equal(await page.locator('.campaign-error, .inline-error, .save-status.is-error').count(), 0, `action ${intent}:${choice} accepted without UI error`)
}

async function exportGame(page, log) {
  await ready(page, log.length)
  const pending = page.waitForEvent('download', { timeout })
  await page.getByRole('button', { name: 'Exportovat', exact: true }).click()
  const download = await pending
  const path = await download.path()
  assert.ok(path, 'browser provides real exported save bytes')
  const bytes = readFileSync(path)
  const checked = stateFromExport(bytes, log)
  const ui = await identity(page)
  assert.equal(ui.date, checked.projection.date, 'UI date agrees with exported projection checkpoint')
  assert.equal(ui.round, checked.projection.schemaVersion === 2 ? String(checked.projection.round) : `Kolo ${checked.projection.round} / ${checked.projection.totalRounds}`)
  return { bytes, ...checked, ui }
}

async function navigate(page, label) {
  const menu = page.locator('button.menu-toggle')
  if (await menu.isVisible()) await menu.click()
  await page.getByRole('button', { name: `Otevřít sekci ${label}`, exact: true }).click()
  await page.locator('.campaign-heading h1').waitFor()
}

async function checkMetrics(page, projection) {
  await navigate(page, 'Stát')
  const expected = {
    'Státní pokladna': `${format(projection.economy.treasury)} mil. j.`,
    'Veřejný dluh': `${format(projection.economy.publicDebt)} mil. j.`,
    'Dluh vůči HDP': `${format(projection.economy.debtToGdpBps / 100)} %`,
    'HDP': `${format(projection.economy.gdp)} mil. j.`,
    'Inflace': `${format(projection.economy.inflationBps / 100)} %`,
    'Sazba centrální banky': `${format(projection.economy.rateBps / 100)} %`,
    'Veřejné služby': `${format(projection.society.services)} %`,
    'Podpora vlády': `${format(projection.society.approval)} %`,
  }
  const displayed = await page.locator('.campaign-metric').evaluateAll((elements) => Object.fromEntries(elements.map((element) => [element.querySelector('dt')?.textContent, element.querySelector('dd')?.textContent])))
  for (const [label, value] of Object.entries(expected)) assert.equal(displayed[label], value, `live ${label} agrees with engine replay`)
  await navigate(page, 'Agenda')
}

async function auditViewport(page, width, stage) {
  await page.setViewportSize({ width, height: 900 })
  await page.evaluate(() => document.fonts.ready)
  await page.locator('.campaign-play').scrollIntoViewIfNeeded()
  const geometry = await page.evaluate(() => {
    const visible = (element) => { const rect = element.getBoundingClientRect(); const css = getComputedStyle(element); return rect.width > 0 && rect.height > 0 && css.visibility !== 'hidden' && css.display !== 'none' && !element.closest('[inert]') }
    return {
      viewport: innerWidth,
      scrollWidth: document.documentElement.scrollWidth,
      smallButtons: [...document.querySelectorAll('button')].filter(visible).flatMap((button) => { const rect = button.getBoundingClientRect(); return rect.width < 43.9 || rect.height < 43.9 ? [{ label: button.getAttribute('aria-label') ?? button.textContent, width: rect.width, height: rect.height }] : [] }),
    }
  })
  assert.ok(geometry.scrollWidth <= geometry.viewport + 1, `${width}px ${stage}: horizontal overflow ${geometry.scrollWidth}`)
  assert.deepEqual(geometry.smallButtons, [], `${width}px ${stage}: visible buttons meet 44px target`)
  const menu = page.locator('button.menu-toggle')
  if (await menu.isVisible()) {
    await menu.focus()
    await menu.press('Space')
    await page.locator('nav#main-navigation[role="dialog"]').waitFor()
    await page.waitForFunction(() => document.activeElement?.closest('nav')?.id === 'main-navigation', null, { timeout })
    assert.equal(await page.locator('.shell-main').evaluate((element) => element.hasAttribute('inert') && element.getAttribute('aria-hidden') === 'true'), true, 'drawer isolates content')
    await page.keyboard.press('Shift+Tab')
    assert.equal(await page.evaluate(() => document.activeElement?.closest('nav')?.id), 'main-navigation', 'focus stays in drawer')
    await page.keyboard.press('Tab')
    assert.equal(await page.evaluate(() => document.activeElement?.closest('nav')?.id), 'main-navigation')
    await page.keyboard.press('Escape')
    await page.locator('nav#main-navigation[role="dialog"]').waitFor({ state: 'detached' })
    await page.waitForFunction(() => document.activeElement?.matches('button.menu-toggle'), null, { timeout })
    assert.equal(await page.locator('.shell-main').evaluate((element) => element.hasAttribute('inert')), false)
  }
  const screenshotPath = resolve(artifacts, `campaign-${stage}-${width}.png`)
  await page.screenshot({ path: screenshotPath, fullPage: true, animations: 'disabled', timeout })
  console.log(`PASS campaign viewport ${stage} ${width}px; screenshot ${screenshotPath}`)
}

async function captureFixtureScreenshots(page) {
  const fixture = loadVisualFixture(resolve(root, 'tests/e2e/fixtures/visual.json'))
  assert.equal(new URL(page.url()).pathname, fixture.route, 'campaign fixture route matches the mounted application')
  mkdirSync(resolve(root, 'tests/e2e/artifacts'), { recursive: true })
  const expected = artifactPaths(fixture, root)
  const before = snapshotArtifacts(expected)
  removeExpectedArtifacts(expected)
  const startedAt = Date.now()
  for (const artifact of expected) {
    await page.setViewportSize(artifact.viewport)
    await page.evaluate(async () => { await document.fonts.ready; window.scrollTo(0, 0) })
    const safeArtifact = artifactPaths(fixture, root).find((candidate) => candidate.file === artifact.file)
    assert.ok(safeArtifact, 'fixture output must retain its safe artifact path')
    const temporaryDirectory = mkdtempSync(join(safeArtifact.artifactRoot, `.campaign-capture-${process.pid}-`))
    const temporaryPath = join(temporaryDirectory, artifact.file.split(sep).pop())
    try {
      await page.screenshot({ path: temporaryPath, fullPage: false, animations: 'disabled', timeout })
      assert.equal(lstatSync(temporaryPath).isSymbolicLink(), false)
      assert.equal(lstatSync(temporaryPath).isFile(), true)
      assert.equal(within(safeArtifact.artifactRoot, realpathSync(temporaryPath)), true)
      assert.equal(realpathSync(dirname(safeArtifact.path)), safeArtifact.artifactRoot, 'fixture parent remains inside trusted artifact root')
      renameSync(temporaryPath, safeArtifact.path)
      assert.equal(lstatSync(safeArtifact.path).isSymbolicLink(), false)
      assert.equal(lstatSync(safeArtifact.path).isFile(), true)
    } finally { rmSync(temporaryDirectory, { recursive: true, force: true }) }
  }
  assertFreshScreenshotArtifacts(expected, before, startedAt)
  assertArtifactFilenameSet(expected)
  console.log(`PASS screenshot artifacts ${expected.length}`)
}

async function readPersistedGame(page) {
  return page.evaluate(() => new Promise((accept, reject) => {
    const deadline = setTimeout(() => reject(new Error('Save read timeout')), 30000)
    const request = indexedDB.open('koryto26-game-save-v1')
    request.onerror = () => { clearTimeout(deadline); reject(request.error) }
    request.onsuccess = () => {
      const database = request.result
      try {
        const transaction = database.transaction(['records', 'metadata'], 'readonly')
        const head = transaction.objectStore('metadata').get('head')
        const latest = transaction.objectStore('records').openCursor(null, 'prev')
        transaction.oncomplete = () => {
          clearTimeout(deadline)
          database.close()
          accept({ revision: head.result?.revision ?? -1, envelope: latest.result?.value.envelope ?? null })
        }
        transaction.onerror = () => { clearTimeout(deadline); database.close(); reject(transaction.error) }
        transaction.onabort = () => { clearTimeout(deadline); database.close(); reject(transaction.error ?? new Error('Save read aborted')) }
      } catch (error) { clearTimeout(deadline); database.close(); reject(error) }
    }
  }))
}

async function updateActivationBarrier(browser, baseUrl) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'cs-CZ', reducedMotion: 'reduce', acceptDownloads: true, serviceWorkers: 'allow' })
  // Deliberately delay delivery of real controllerchange events to application
  // listeners. The browser still downloads, installs and activates a real SW.
  await context.addInitScript(() => {
    const pending = []
    const registrations = []
    const hook = { armed: false, queued: 0, delivered: 0, trusted: true, commands: [], release: () => {} }
    Object.defineProperty(window, '__korytoPwaBarrier', { value: hook })
    if (typeof Worker !== 'undefined') {
      const post = Worker.prototype.postMessage
      Worker.prototype.postMessage = function (message, ...rest) {
        if (typeof message?.command?.type === 'string') hook.commands.push({ type: message.command.type, payload: message.command.payload })
        return post.call(this, message, ...rest)
      }
    }
    if (!('serviceWorker' in navigator)) return
    const container = navigator.serviceWorker
    const add = container.addEventListener.bind(container)
    const remove = container.removeEventListener.bind(container)
    const capture = (options) => typeof options === 'boolean' ? options : Boolean(options?.capture)
    const deliver = (registration, event) => {
      if (registration.removed) return
      if (typeof registration.listener === 'function') registration.listener.call(container, event)
      else registration.listener.handleEvent(event)
    }
    container.addEventListener = (type, listener, options) => {
      if (type !== 'controllerchange' || listener === null) return add(type, listener, options)
      if (registrations.some((item) => !item.removed && item.listener === listener && item.capture === capture(options))) return
      const registration = { listener, capture: capture(options), removed: false, wrapped: null }
      registration.wrapped = (event) => {
        if (!hook.armed) { deliver(registration, event); return }
        hook.queued += 1
        hook.trusted = hook.trusted && event.isTrusted
        pending.push({ registration, event })
      }
      registrations.push(registration)
      add(type, registration.wrapped, options)
    }
    container.removeEventListener = (type, listener, options) => {
      if (type !== 'controllerchange') return remove(type, listener, options)
      const registration = registrations.find((item) => !item.removed && item.listener === listener && item.capture === capture(options))
      if (registration) { registration.removed = true; remove(type, registration.wrapped, options) }
      else remove(type, listener, options)
    }
    hook.release = () => {
      hook.armed = false
      for (const { registration, event } of pending.splice(0)) {
        if (!registration.removed) { deliver(registration, event); hook.delivered += 1 }
      }
    }
  })
  const page = await context.newPage()
  page.setDefaultTimeout(timeout)
  page.setDefaultNavigationTimeout(timeout)
  const errors = []
  page.on('pageerror', (error) => errors.push(`page: ${error.message}`))
  page.on('console', (message) => { if (message.type() === 'error') errors.push(`console: ${message.text()}`) })
  try {
    await page.goto(baseUrl, { waitUntil: 'networkidle', timeout })
    await ready(page, 0)
    if (!await page.evaluate(() => 'serviceWorker' in navigator)) throw new CapabilityUnavailable('PWA barrier requires a service-worker runtime.')
    await page.waitForFunction(async () => (await navigator.serviceWorker.getRegistrations()).some((registration) => registration.active !== null), null, { timeout })
    if (!await page.evaluate(() => navigator.serviceWorker.controller !== null)) {
      await page.reload({ waitUntil: 'networkidle', timeout })
      await ready(page, 0)
    }
    assert.equal(await page.evaluate(() => navigator.serviceWorker.controller !== null), true)
    await page.getByRole('button', { name: 'Uložit nyní', exact: true }).click()
    await ready(page, 0)
    const before = await readPersistedGame(page)
    assert.equal(before.envelope.snapshot.phase, 'briefing')
    assert.deepEqual(before.envelope.commands, [])
    serviceWorkerRevision += 1
    await page.evaluate(async () => { const registration = await navigator.serviceWorker.ready; await registration.update() })
    const confirm = page.getByRole('button', { name: 'Uložit a aktualizovat', exact: true })
    await confirm.waitFor()
    assert.equal(await page.evaluate(async () => (await navigator.serviceWorker.ready).waiting !== null), true, 'replacement worker really waits before confirmation')
    await page.evaluate(() => { window.__korytoPwaBarrier.armed = true })
    await confirm.click()
    await page.getByText('Uloženo. Aktivuje se nová verze…', { exact: true }).waitFor()
    await page.waitForFunction(() => window.__korytoPwaBarrier.queued > 0, null, { timeout })
    assert.equal(await page.evaluate(() => window.__korytoPwaBarrier.trusted), true, 'the delayed event came from a real browser controller change')
    const savedForActivation = await readPersistedGame(page)
    assert.ok(savedForActivation.revision > before.revision, 'update saved the briefing before activation')
    assert.deepEqual(savedForActivation.envelope.commands, [])
    const commandCount = await page.evaluate(() => window.__korytoPwaBarrier.commands.length)
    assert.equal(await page.locator('button[data-intent="start"]').isDisabled(), true, 'start button stays blocked while activation delivery is delayed')
    assert.equal(await page.locator('input[aria-label="Vybrat save soubor k importu"]').isDisabled(), true, 'save import stays blocked during activation')
    // Navigation itself remains usable, so this click exercises the direct
    // dispatch guard instead of relying on the disabled primary action button.
    await page.getByRole('button', { name: 'Otevřít sekci Agenda', exact: true }).click()
    await page.evaluate(() => new Promise((accept) => requestAnimationFrame(() => requestAnimationFrame(accept))))
    assert.equal(await page.evaluate(() => window.__korytoPwaBarrier.commands.length), commandCount, 'Agenda cannot enqueue a Worker command before controllerchange delivery')
    assert.equal(await page.locator('.save-status').innerText(), 'Save připraven · 0 akcí')
    assert.equal(await page.locator('#campaign-intro-heading').count(), 1, 'phase remains briefing while update barrier is active')
    assert.equal(await page.locator('.campaign-play').count(), 0)
    assert.deepEqual(await readPersistedGame(page), savedForActivation, 'blocked navigation adds no save revision or command log')
    await page.screenshot({ path: resolve(artifacts, 'campaign-pwa-delayed-controllerchange.png'), fullPage: true, animations: 'disabled', timeout })
    await page.evaluate(() => window.__korytoPwaBarrier.release())
    await page.locator('.pwa-update-banner').waitFor({ state: 'detached' })
    await ready(page, 0)
    assert.ok(await page.evaluate(() => window.__korytoPwaBarrier.delivered) > 0, 'captured controllerchange was delivered to the application listener')
    await page.getByRole('button', { name: 'Otevřít sekci Agenda', exact: true }).click()
    await ready(page, 1)
    assert.equal(await page.locator('button[data-intent="budget"]').count(), 3, 'the same user action is accepted after activation')
    assert.equal(await page.evaluate(() => window.__korytoPwaBarrier.commands.length), commandCount + 1)
    await exportGame(page, [{ type: 'campaign-action', intent: 'start', choice: 'mandate' }])
    assert.deepEqual(errors, [], 'PWA regression browser diagnostics')
    console.log('PASS campaign PWA activation barrier with deliberate delayed native controllerchange delivery, blocked Agenda command/save and resumed gameplay')
  } catch (error) {
    await page.screenshot({ path: resolve(artifacts, 'campaign-failure-pwa-barrier.png'), fullPage: true, timeout }).catch(() => {})
    if (errors.length > 0) console.error(errors.join('\n'))
    throw error
  } finally { await context.close() }
}

async function offlineReload(page, context, log) {
  const support = await page.evaluate(() => 'serviceWorker' in navigator && 'caches' in globalThis)
  if (!support) throw new CapabilityUnavailable('Browser has no service-worker/Cache Storage capability.')
  await page.waitForFunction(async () => {
    const registrations = await navigator.serviceWorker.getRegistrations()
    return registrations.some((registration) => registration.active !== null)
  }, null, { timeout })
  if (!await page.evaluate(() => navigator.serviceWorker.controller !== null)) {
    await page.reload({ waitUntil: 'networkidle', timeout })
    await ready(page, log.length)
  }
  assert.equal(await page.evaluate(() => navigator.serviceWorker.controller !== null), true, 'offline test requires a controlling service worker')
  assert.equal(await page.evaluate(async () => (await caches.keys()).includes('koryto26-app-shell-v1')), true)
  const before = await exportGame(page, log)
  await context.setOffline(true)
  try {
    await page.reload({ waitUntil: 'networkidle', timeout })
    await ready(page, log.length)
    assert.deepEqual(await identity(page), before.ui, 'offline reload recovers phase, date and available actions')
    const after = await exportGame(page, log)
    assert.deepEqual(after.document, before.document, 'offline worker replay preserves full save and checkpoint')
  } finally { await context.setOffline(false) }
  console.log('PASS campaign service-worker offline reload with Worker recovery and exact save')
}

async function playCampaign(browser, baseUrl, strategy, comprehensive) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'cs-CZ', reducedMotion: 'reduce', acceptDownloads: true, serviceWorkers: 'allow' })
  const page = await context.newPage()
  page.setDefaultTimeout(timeout)
  page.setDefaultNavigationTimeout(timeout)
  const errors = []
  page.on('pageerror', (error) => errors.push(`page: ${error.message}`))
  page.on('console', (message) => { if (message.type() === 'error') errors.push(`console: ${message.text()}`) })
  const log = []
  try {
    await page.goto(baseUrl, { waitUntil: 'networkidle', timeout })
    await ready(page, 0)
    await page.locator('input[data-mode="standard"]').check()
    await page.locator('button[data-intent="start"][data-mode="standard"]').click()
    log.push({ type: 'campaign-action', intent: 'start', choice: 'standard' })
    await ready(page, log.length)
    assert.equal(await page.locator('button[data-intent="policy"]').count(), 3, 'all three policy options are available without preselection')
    const initial = await exportGame(page, log)
    assert.equal(initial.projection.poll, null)
    assert.equal(initial.projection.date, GAME_RUNTIME_DATE)
    await action(page, log, 'policy', strategy.policy)
    const checkpoint = await exportGame(page, log)
    if (comprehensive) {
      await checkMetrics(page, checkpoint.projection)
      for (const width of viewports) await auditViewport(page, width, 'negotiation')
      await page.setViewportSize({ width: 1440, height: 900 })
      await action(page, log, 'negotiate', strategy.partner)
      assert.notDeepEqual(await identity(page), checkpoint.ui, 'game advances beyond exported position')
      await page.locator('input[aria-label="Vybrat save soubor k importu"]').setInputFiles({ name: 'campaign-valid.json', mimeType: 'application/json', buffer: checkpoint.bytes })
      log.splice(2)
      await ready(page, log.length)
      await page.locator('button[data-intent="negotiate"]').first().waitFor()
      assert.deepEqual(await identity(page), checkpoint.ui, 'valid import restores actionable Worker projection')
      assert.deepEqual((await exportGame(page, log)).document, checkpoint.document, 're-export equals imported save')
      await page.locator('input[aria-label="Vybrat save soubor k importu"]').setInputFiles({ name: 'campaign-invalid.json', mimeType: 'application/json', buffer: Buffer.from('{"invalid":true}') })
      await page.locator('.save-status.is-error').waitFor()
      assert.deepEqual(await identity(page), checkpoint.ui, 'invalid import leaves the active campaign intact')
      await page.getByRole('button', { name: 'Uložit nyní', exact: true }).click()
      await ready(page, log.length)
      assert.deepEqual((await exportGame(page, log)).document, checkpoint.document, 'invalid import preserves persisted history and checkpoint')
      await page.reload({ waitUntil: 'networkidle', timeout })
      await ready(page, log.length)
      assert.deepEqual(await identity(page), checkpoint.ui, 'midplay reload recovers campaign before another action')
      console.log('PASS campaign payload export, exact import, invalid-import preservation and midplay reload')
    }
    await navigate(page, 'Agenda')
    for (let round = 1; round <= 4; round += 1) {
      if (round > 1) await action(page, log, 'policy', strategy.policy)
      await action(page, log, 'negotiate', strategy.partner)
      await action(page, log, 'vote', 'submit')
      const voted = await exportGame(page, log)
      assert.equal(voted.projection.legislation.status, 'passed', 'negotiated strategy obtains enough votes')
      assert.ok(voted.projection.legislation.effectiveOn > voted.projection.date, 'accepted legislation has delayed effect')
      assert.match(await page.locator('.campaign-data').innerText(), /Termín účinnosti/)
      await action(page, log, 'respond-event', strategy.event)
      await action(page, log, 'advance', 'month')
      const settled = await exportGame(page, log)
      assert.ok(settled.projection.date > voted.projection.date, 'engine advances the displayed date')
      assert.notDeepEqual(settled.projection.economy, voted.projection.economy, 'settlement changes the economy')
      await checkMetrics(page, settled.projection)
      await action(page, log, 'communicate', strategy.communication)
      const published = await exportGame(page, log)
      assert.equal(published.projection.poll.publishedOn, published.projection.date)
      assert.ok(published.projection.poll.marginBps > 0, 'poll exposes uncertainty')
      if (comprehensive && round === 1) {
        await navigate(page, 'Přehled')
        for (const width of viewports) await auditViewport(page, width, 'overview')
        if (visual) await captureFixtureScreenshots(page)
        await page.setViewportSize({ width: 1440, height: 900 })
        await offlineReload(page, context, log)
        await navigate(page, 'Agenda')
      }
      await action(page, log, 'next', 'continue')
    }
    await action(page, log, 'election', 'run')
    const final = await exportGame(page, log)
    assert.equal(final.projection.phase, 'complete')
    assert.equal(final.projection.election.votes.reduce((sum, votes) => sum + votes, 0), 10000)
    assert.equal(final.projection.election.seats.reduce((sum, seats) => sum + seats, 0), 100)
    const displayedRows = await page.locator('.campaign-results-table tbody tr').evaluateAll((rows) => rows.map((row) => [...row.querySelectorAll('td')].map((cell) => cell.textContent)))
    assert.deepEqual(displayedRows, final.projection.election.votes.map((votes, index) => [`${format(votes / 100)} %`, format(final.projection.election.seats[index])]), 'election table displays engine-owned votes and mandates')
    if (comprehensive) {
      for (const width of viewports) await auditViewport(page, width, 'result')
      await page.getByRole('button', { name: 'Zahájit novou kampaň' }).click()
      await ready(page, 0)
      await page.getByRole('button', { name: 'Zahájit mandát', exact: true }).waitFor()
      await page.reload({ waitUntil: 'networkidle', timeout })
      await ready(page, 0)
      assert.equal(await page.locator('.campaign-results-table').count(), 0, 'restart persists a clean briefing')
    }
    assert.deepEqual(errors, [], 'browser console and page errors')
    console.log(`PASS campaign ${strategy.policy}/${strategy.event}: ${log.length} actions; votes ${final.projection.election.votes.join('/')}; checkpoint ${final.document.payload.state.campaign.checkpoint}`)
    return final.projection
  } catch (error) {
    await page.screenshot({ path: resolve(artifacts, `campaign-failure-${strategy.policy}.png`), fullPage: true, timeout }).catch(() => {})
    if (errors.length > 0) console.error(errors.join('\n'))
    throw error
  } finally { await context.close() }
}

export { browserModule, staticServer, stateFromExport, ready, readPersistedGame, updateActivationBarrier, captureFixtureScreenshots }

if (import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
let browser
let server
try {
  const playwright = await browserModule()
  const name = process.env.KORYTO_E2E_BROWSER ?? 'firefox'
  if (!playwright[name]?.launch) throw new CapabilityUnavailable(`Unsupported browser ${name}`)
  const verification = spawnSync(process.execPath, ['tools/release/web-artifact.mjs', 'verify'], { cwd: root, encoding: 'utf8', timeout })
  assert.equal(verification.status, 0, `current build provenance verification failed: ${verification.error?.message ?? ''}\n${verification.stdout ?? ''}${verification.stderr ?? ''}`)
  console.log('PASS campaign current build provenance verification')
  server = staticServer()
  await new Promise((accept, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', accept) })
  try {
    browser = await playwright[name].launch({ headless: true, timeout, ...(process.env.KORYTO_E2E_BROWSER_EXECUTABLE_PATH ? { executablePath: process.env.KORYTO_E2E_BROWSER_EXECUTABLE_PATH } : {}) })
  } catch (error) { throw new CapabilityUnavailable(`Browser executable unavailable: ${explain(error)}`) }
  console.log('KORYTO_BROWSER_STARTED=1')
  mkdirSync(artifacts, { recursive: true })
  const baseUrl = `http://127.0.0.1:${server.address().port}`
  const first = await playCampaign(browser, baseUrl, positive, true)
  const second = await playCampaign(browser, baseUrl, alternative, false)
  assert.notDeepEqual(first.election.votes, second.election.votes, 'different strategies produce different deterministic election votes')
  assert.notDeepEqual(first.economy, second.economy)
  assert.notEqual(first.society.services, second.society.services)
  await updateActivationBarrier(browser, baseUrl)
  console.log('CAMPAIGN_BROWSER_PASS two complete strategies, save/replay, live UI, four widths, offline reload and PWA activation barrier')
} catch (error) {
  const open = error instanceof CapabilityUnavailable
  if (open && !browser) console.log('KORYTO_BROWSER_CAPABILITY_OPEN=1')
  console.error(`${open ? 'OPEN' : 'FAIL'} campaign browser: ${explain(error)}`)
  if (!open && error instanceof Error) console.error(error.stack)
  process.exitCode = open ? 2 : 1
} finally {
  if (browser) await browser.close()
  if (server) { server.closeAllConnections(); await new Promise((accept) => server.close(accept)) }
}

}
