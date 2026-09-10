import assert from 'node:assert/strict'
import { mkdirSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { spawnSync } from 'node:child_process'
import { applyCampaignAction, toCampaignProjection } from '../../packages/engine-core/src/game-campaign.ts'
import { decodeSave, encodeSave } from '../../packages/save-io/src/index.ts'
import { browserModule, staticServer, stateFromExport, ready, readPersistedGame, captureFixtureScreenshots, updateActivationBarrier } from './campaign-runner.mjs'

const root = resolve(import.meta.dirname, '../..')
const artifacts = '/tmp/k26-full-game-20260908/browser'
const timeout = 30000
const visual = process.argv.includes('--visual')
mkdirSync(artifacts, { recursive: true })
// The shared PWA regression writes its diagnostic image here.
mkdirSync('/tmp/k26-engine-ui-20260908/browser', { recursive: true })

function choice(c, approach) {
  const cautious = approach !== 'reckless'
  const policy = cautious ? c.levels.education < 2 ? 'education' : c.levels.investment < 2 ? 'investment' : 'maintain'
    : c.levels.relief < 3 ? 'relief' : c.levels.security < 3 ? 'security' : 'maintain'
  const preferred = { budget: c.mode === 'crisis' ? 'prudent' : cautious ? 'balanced' : 'growth', allocate: cautious ? 'need' : 'capital',
    policy, amend: cautious ? 'balanced' : 'retain', negotiate: cautious ? 'birch:services' : 'cinder:tax-relief', vote: 'submit',
    institution: c.stage === 'court' ? 'review' : cautious ? 'accept' : 'override',
    'respond-event': cautious ? 'transparent' : 'conceal', advance: 'month', communicate: cautious ? 'facts' : 'campaign',
    campaign: c.career.resources < 10 ? 'rest' : cautious ? 'research' : 'canvass', next: 'continue', election: 'run',
    'form-government': approach === 'opposition' && c.term === 1 ? 'opposition' : 'birch:services', opposition: 'oversight' }
  const actions = c.actions
  return actions.find((a) => a.intent === 'respond-event' && a.choice === preferred[a.intent])
    ?? actions.find((a) => a.choice === preferred[a.intent])
    ?? actions.find((a) => a.choice !== 'retire')
}

async function exported(page, actions) {
  await ready(page, actions.length)
  const download = page.waitForEvent('download', { timeout })
  await page.getByRole('button', { name: 'Exportovat', exact: true }).click()
  const path = await (await download).path()
  assert.ok(path)
  const bytes = readFileSync(path)
  const checked = stateFromExport(bytes, actions)
  assert.equal(checked.projection.schemaVersion, 2)
  const identity = await page.locator('.mandate-play').evaluate((element) => ({
    date: element.dataset.gameDate, round: element.dataset.gameRound, stage: element.dataset.gameStage, mode: element.dataset.gameMode,
  }))
  assert.deepEqual(identity, { date: checked.projection.date, round: String(checked.projection.round), stage: checked.projection.stage, mode: checked.projection.mode })
  return { ...checked, bytes }
}

async function navigate(page, label) {
  const menu = page.locator('button.menu-toggle')
  if (await menu.isVisible()) await menu.click()
  await page.getByRole('button', { name: `Otevřít sekci ${label}`, exact: true }).click()
  await page.locator('.mandate-play').waitFor()
}

async function checkMetrics(page, campaign) {
  await navigate(page, 'Stát')
  const format = (value) => new Intl.NumberFormat('cs-CZ', { maximumFractionDigits: 2 }).format(value)
  const money = (value) => `${format(value)} mil. j.`
  const percent = (value) => `${format(value / 100)} %`
  const displayed = await page.locator('.mandate-metric').evaluateAll((items) => Object.fromEntries(items.map((item) => [item.querySelector('dt')?.textContent, item.querySelector('dd')?.textContent])))
  for (const [label, value] of Object.entries({
    'Státní pokladna': money(campaign.economy.treasury), 'Veřejný dluh': money(campaign.economy.publicDebt),
    'HDP': money(campaign.economy.gdp), 'Měsíční saldo': money(campaign.economy.balance),
    'Daňové příjmy': money(campaign.economy.taxRevenue), 'Veřejné výdaje': money(campaign.economy.spending),
    'Inflace': percent(campaign.economy.inflationBps), 'Sazba centrální banky': percent(campaign.economy.rateBps),
    'Veřejné služby': `${format(campaign.society.services)} %`,
  })) assert.equal(displayed[label], value, `Visible ${label} matches canonical simulation`)
  await navigate(page, 'Agenda')
}

async function checkRecovery(page, context, actions, approach) {
  const before = await exported(page, actions)
  const selected = choice(before.projection, approach)
  assert.ok(selected, 'Restore checkpoint has an available action')
  await page.locator(`button[data-intent="${selected.intent}"][data-choice="${selected.choice}"]`).click()
  const advanced = await exported(page, [...actions, { type: 'campaign-action', intent: selected.intent, choice: selected.choice }])
  assert.notDeepEqual(advanced.projection, before.projection, 'Advance beyond the exported position before importing it')

  const input = page.locator('input[aria-label="Vybrat save soubor k importu"]')
  await input.setInputFiles({ name: 'mandate-save.json', mimeType: 'application/json', buffer: before.bytes })
  await ready(page, actions.length)
  assert.deepEqual((await exported(page, actions)).bytes, before.bytes, 'Valid import restores the exact earlier save bytes')

  // Keep the v2 payload and a valid checksum, but change its replay checkpoint.
  // A codec-only rejection would not exercise Worker-backed import validation.
  const invalid = structuredClone(before.document)
  const checkpoint = invalid.payload.state.campaign.checkpoint
  invalid.payload.state.campaign.checkpoint = `${checkpoint.slice(0, -1)}${checkpoint.endsWith('0') ? '1' : '0'}`
  delete invalid.checksum
  const invalidBytes = Buffer.from(encodeSave(invalid))
  assert.equal(decodeSave(invalidBytes).payload.state.campaign.schemaVersion, 2, 'Invalid replay fixture remains a checksum-valid v2 save')
  const persisted = await readPersistedGame(page)
  assert.ok(persisted.revision > 0 && persisted.envelope !== null, 'A valid save exists before the rejected import')
  const visible = await page.locator('.mandate-play').innerText()
  await input.setInputFiles({ name: 'mandate-invalid-replay.json', mimeType: 'application/json', buffer: invalidBytes })
  await page.locator('.save-status.is-error').waitFor()
  assert.deepEqual(await readPersistedGame(page), persisted, 'Rejected v2 import adds no save revision and preserves the valid envelope')
  assert.equal(await page.locator('.mandate-play').innerText(), visible, 'Rejected v2 import leaves the active game intact')

  // Reload directly: saving the active state first could hide persisted damage.
  await page.reload({ waitUntil: 'networkidle' })
  await ready(page, actions.length)
  assert.deepEqual((await exported(page, actions)).bytes, before.bytes, 'Cold replay recovers the exact untouched save bytes after rejection')
  await page.waitForFunction(() => navigator.serviceWorker.controller !== null, null, { timeout })
  await context.setOffline(true)
  try {
    await page.reload({ waitUntil: 'networkidle' })
    await ready(page, actions.length)
    assert.deepEqual((await exported(page, actions)).bytes, before.bytes, 'Offline replay recovers the same exact save bytes')
  } finally { await context.setOffline(false) }
  await navigate(page, 'Agenda')
}

async function viewport(page, width, mode) {
  await page.setViewportSize({ width, height: 900 })
  const audit = await page.evaluate(async () => {
    await document.fonts.ready
    const visible = (element) => { const r = element.getBoundingClientRect(), c = getComputedStyle(element); return r.width > 0 && r.height > 0 && c.display !== 'none' && c.visibility !== 'hidden' && !element.closest('[inert]') }
    return { width: innerWidth, scroll: document.documentElement.scrollWidth,
      small: [...document.querySelectorAll('button')].filter(visible).filter((button) => { const r = button.getBoundingClientRect(); return r.width < 43.9 || r.height < 43.9 }).map((button) => button.textContent) }
  })
  assert.ok(audit.scroll <= audit.width + 1, `${mode} ${width}px horizontal overflow: ${audit.scroll}`)
  assert.deepEqual(audit.small, [], `${mode} ${width}px visible buttons have 44px touch targets`)
  const menu = page.locator('button.menu-toggle')
  if (await menu.isVisible()) {
    await menu.focus(); await menu.press('Space')
    await page.waitForFunction(() => document.activeElement?.closest('nav')?.id === 'main-navigation', null, { timeout })
    await page.keyboard.press('Shift+Tab')
    assert.equal(await page.evaluate(() => document.activeElement?.closest('nav')?.id), 'main-navigation')
    await page.keyboard.press('Escape')
    await page.waitForFunction(() => document.activeElement?.matches('button.menu-toggle'), null, { timeout })
  }
  await page.screenshot({ path: resolve(artifacts, `${mode}-${width}.png`), fullPage: true, animations: 'disabled' })
}

async function runMode(browser, baseUrl, mode, approach, comprehensive) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'cs-CZ', reducedMotion: 'reduce', acceptDownloads: true, serviceWorkers: 'allow' })
  const page = await context.newPage()
  page.setDefaultTimeout(timeout)
  page.setDefaultNavigationTimeout(timeout)
  const errors = [], actions = [], stages = new Set(), roles = new Set()
  page.on('pageerror', (error) => errors.push(error.message))
  page.on('console', (message) => { if (message.type() === 'error') errors.push(message.text()) })
  try {
    await page.goto(baseUrl, { waitUntil: 'networkidle' })
    await ready(page, 0)
    await page.locator(`input[data-mode="${mode}"]`).check()
    await page.locator(`button[data-intent="start"][data-mode="${mode}"]`).click()
    actions.push({ type: 'campaign-action', intent: 'start', choice: mode })
    await ready(page, 1)
    let verified = await exported(page, actions)
    let canonical = verified.canonical, c = verified.projection, inspected = false
    for (let step = 0; step < 800 && c.phase !== 'complete'; step += 1) {
      stages.add(c.stage); roles.add(c.career.role)
      if (!inspected && c.round === 2) {
        inspected = true
        for (const label of ['Stát', 'Politika', 'Média a veřejnost', 'Více', 'Přehled']) {
          await navigate(page, label)
          assert.equal(await page.locator('.mandate-play').getAttribute('data-game-date'), c.date)
          assert.equal(await page.locator('.mandate-error').count(), 0)
        }
        for (const width of [320, 375, 768, 1440]) await viewport(page, width, mode)
        if (visual && comprehensive) await captureFixtureScreenshots(page)
        await page.setViewportSize({ width: 1440, height: 900 })
        await navigate(page, 'Agenda')
        await checkRecovery(page, context, actions, approach)
        console.log(`PASS ${mode} views, four widths, keyboard, earlier-save import, invalid-v2 preservation, cold replay and offline recovery`)
      }
      const selected = choice(c, approach)
      assert.ok(selected, `No action in ${c.stage}`)
      const button = page.locator(`button[data-intent="${selected.intent}"][data-choice="${selected.choice}"]`)
      assert.equal(await button.count(), 1, `One action control for ${selected.intent}:${selected.choice}`)
      await button.click()
      actions.push({ type: 'campaign-action', intent: selected.intent, choice: selected.choice })
      await ready(page, actions.length)
      assert.equal(await page.locator('.mandate-error, .inline-error, .save-status.is-error').count(), 0)
      const applied = applyCampaignAction(canonical, actions.at(-1))
      assert.equal(applied.accepted, true, `Expected UI decision ${selected.intent}:${selected.choice} is valid`)
      canonical = applied.state
      c = toCampaignProjection(canonical)
      const identity = await page.locator('.mandate-play').evaluate((element) => ({ date: element.dataset.gameDate, stage: element.dataset.gameStage }))
      assert.deepEqual(identity, { date: c.date, stage: c.stage })
      const sidebar = await page.locator('.shell-nav-campaign').textContent()
      assert.ok(sidebar.includes(`OBDOBÍ / ${String(c.term).padStart(2, '0')}`))
      assert.ok(sidebar.includes(`Měsíc ${c.round} / ${c.totalRounds}`))
      assert.ok(sidebar.includes(c.phase === 'complete' ? 'Příběh dokončen' : c.career.role === 'opposition' ? 'Působíte v opozici' : 'Vedete vládu'))
      if (c.stage === 'month-end' || c.phase === 'complete') {
        verified = await exported(page, actions)
        assert.deepEqual(verified.projection, c, 'Persisted browser choices agree with headless canonical simulation')
        if (comprehensive) await checkMetrics(page, c)
      }
    }
    assert.equal(inspected, true, `${mode} midgame recovery and viewport checks ran`)
    assert.equal(c.phase, 'complete', `${mode} ends`)
    assert.equal(c.round, c.totalRounds, `${mode} reaches its final month without early retirement`)
    assert.ok(c.ending)
    assert.equal(c.actions.length, 0)
    assert.ok(c.history.length >= (mode === 'career' || mode === 'sandbox' ? 3 : 1))
    if (approach === 'opposition') assert.ok(roles.has('opposition'), 'Career is playable in opposition')
    if (mode === 'sandbox') assert.equal(c.ending.result, 'completed', 'Sandbox completes all three election cycles')
    await page.screenshot({ path: resolve(artifacts, `${mode}-${approach}-ending.png`), fullPage: true })
    console.log(`PASS ${mode}/${approach}: ${actions.length} real UI actions, ${stages.size} stages, roles ${[...roles].join('/')}, ${c.ending.result}, score ${c.ending.score}, ${c.history.length} elections`)
    assert.deepEqual(errors, [], `${mode} browser diagnostics`)
    if (comprehensive) {
      await page.getByRole('button', { name: 'Vybrat novou hru', exact: true }).click()
      await ready(page, 0)
      assert.equal(await page.locator('.mandate-play').count(), 0)
      await page.locator('input[data-mode="sandbox"]').check()
      await page.locator('button[data-intent="start"][data-mode="sandbox"]').click()
      const fresh = await exported(page, [{ type: 'campaign-action', intent: 'start', choice: 'sandbox' }])
      assert.equal(fresh.projection.round, 1)
      assert.equal(fresh.projection.history.length, 0)
      assert.equal(fresh.projection.economy.treasury, 120)
      assert.deepEqual(errors, [], 'New-game runtime reset diagnostics')
      console.log('PASS ending restarts into a fresh selected mode and replaces the command log')
    }
    return c
  } catch (error) {
    await page.screenshot({ path: resolve(artifacts, `${mode}-failure.png`), fullPage: true }).catch(() => {})
    throw error
  } finally { await context.close() }
}

let browser, server
try {
  const verification = spawnSync(process.execPath, ['tools/release/web-artifact.mjs', 'verify'], { cwd: root, encoding: 'utf8', timeout })
  assert.equal(verification.status, 0, `${verification.stdout}${verification.stderr}`)
  const module = await browserModule()
  const name = process.env.KORYTO_E2E_BROWSER ?? 'firefox'
  assert.ok(module[name]?.launch, `Unsupported browser ${name}`)
  server = staticServer()
  await new Promise((accept, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', accept) })
  browser = await module[name].launch({ headless: true, timeout, ...(process.env.KORYTO_E2E_BROWSER_EXECUTABLE_PATH ? { executablePath: process.env.KORYTO_E2E_BROWSER_EXECUTABLE_PATH } : {}) })
  console.log('KORYTO_BROWSER_STARTED=1')
  const baseUrl = `http://127.0.0.1:${server.address().port}`
  await runMode(browser, baseUrl, 'mandate', 'cautious', true)
  await runMode(browser, baseUrl, 'crisis', 'reckless', false)
  await runMode(browser, baseUrl, 'career', 'opposition', false)
  await runMode(browser, baseUrl, 'sandbox', 'cautious', false)
  await updateActivationBarrier(browser, baseUrl)
  console.log('MANDATE_BROWSER_PASS mandate, crisis, career, full sandbox, three elections, opposition, four widths and v2 save recovery per mode, PWA')
} catch (error) {
  console.error(error?.stack ?? error)
  process.exitCode = 1
} finally {
  if (browser) await browser.close()
  if (server) { server.closeAllConnections(); await new Promise((accept) => server.close(accept)) }
}
