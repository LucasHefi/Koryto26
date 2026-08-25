import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { closeSync, constants as fsConstants, lstatSync, mkdtempSync, openSync, readFileSync, realpathSync, renameSync, rmSync } from 'node:fs'
import { extname, resolve, normalize, join, relative, sep, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createHash } from 'node:crypto'
import { spawnSync } from 'node:child_process'
import { loadVisualFixture, artifactPaths, snapshotArtifacts, removeExpectedArtifacts, assertFreshScreenshotArtifacts, assertArtifactFilenameSet } from './visual-contract.mjs'

const root = resolve(import.meta.dirname, '../..')
const candidatePaths = ['docs/qa/e2e.md', 'tests/e2e/browser-runner.mjs', 'tests/e2e/fixtures/visual.json', 'tests/e2e/run.mjs', 'tests/e2e/visual-contract.mjs']
const lexicalDistRoot = resolve(root, 'apps/game/dist')
let canonicalDistRoot = null
try { canonicalDistRoot = realpathSync(lexicalDistRoot) } catch {}
const safeDistRoot = canonicalDistRoot === lexicalDistRoot
const fixture = loadVisualFixture(resolve(root, 'tests/e2e/fixtures/visual.json'))
const visual = process.argv.includes('--visual')

function currentBuildMarker() {
  const head = spawnSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' })
  const diff = spawnSync('git', ['diff', '--binary', '--', ...candidatePaths], { cwd: root, encoding: 'utf8' })
  if (head.status !== 0 || diff.status !== 0) return null
  const diffHash = createHash('sha256').update(diff.stdout ?? '').digest('hex')
  return `run.mjs:apps/game:build:${head.stdout.trim()}:${diffHash}`
}

let playwright
try {
  const configuredModule = process.env.KORYTO_E2E_PLAYWRIGHT_MODULE
  const moduleSpecifier = configuredModule
    ? (configuredModule.startsWith('/') ? new URL(`file://${configuredModule}`).href : configuredModule)
    : 'playwright'
  playwright = await import(moduleSpecifier)
} catch (error) {
  console.log('KORYTO_BROWSER_CAPABILITY_OPEN=1')
  console.log(`OPEN browser runner import unavailable: ${error instanceof Error ? error.message : String(error)}`)
  process.exit(2)
}

const server = createServer((request, response) => {
  let requestPath
  try { requestPath = decodeURIComponent((request.url ?? '/').split('?')[0]) } catch { requestPath = null }
  const relativeRequest = requestPath === '/' ? 'index.html' : requestPath?.replace(/^\/+/, '')
  const filePath = relativeRequest && !relativeRequest.includes('\\') ? normalize(join(lexicalDistRoot, relativeRequest)) : null
  let safeFile = false
  try {
    if (safeDistRoot && filePath && relative(lexicalDistRoot, filePath).split(sep)[0] !== '..' && !relative(lexicalDistRoot, filePath).startsWith(`..${sep}`)) {
      const stat = lstatSync(filePath)
      safeFile = !stat.isSymbolicLink() && stat.isFile() && relative(canonicalDistRoot, realpathSync(filePath)).split(sep)[0] !== '..'
    }
  } catch {}
  if (!safeFile) {
    response.statusCode = 404
    response.end('not found')
    return
  }
  const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json' }
  response.setHeader('content-type', types[extname(filePath)] ?? 'application/octet-stream')
  let descriptor
  try {
    descriptor = openSync(filePath, fsConstants.O_RDONLY | (fsConstants.O_NOFOLLOW ?? 0))
    response.end(readFileSync(descriptor))
  } catch {
    response.statusCode = 404
    response.end('not found')
  } finally {
    if (descriptor !== undefined) closeSync(descriptor)
  }
})

await new Promise((resolveServer) => server.listen(0, '127.0.0.1', resolveServer))
const address = server.address()
assert.ok(address && typeof address === 'object')
const baseUrl = `http://127.0.0.1:${address.port}`
const browserName = process.env.KORYTO_E2E_BROWSER ?? 'firefox'
const browserType = playwright[browserName]
if (!browserType) {
  console.log('KORYTO_BROWSER_CAPABILITY_OPEN=1')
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
  console.log('KORYTO_BROWSER_CAPABILITY_OPEN=1')
  console.log(`OPEN browser executable unavailable: ${error instanceof Error ? error.message : String(error)}`)
  server.close()
  process.exit(2)
}
console.log('KORYTO_BROWSER_STARTED=1')

const consoleErrors = []
const requestFailures = []
const httpFailures = []
const runtimeFailures = []
try {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: 'no-preference' })
  const page = await context.newPage()
  await page.addInitScript(() => {
    /** @type {any} */ (window).__korytoLongTasks = []
    if ('PerformanceObserver' in window && PerformanceObserver.supportedEntryTypes?.includes('longtask')) {
      new PerformanceObserver((list) => {
        /** @type {any} */ (window).__korytoLongTasks.push(...list.getEntries().map((entry) => entry.duration))
      }).observe({ type: 'longtask', buffered: true })
    }
  })
  page.on('console', (message) => { if (message.type() === 'error') consoleErrors.push(message.text()) })
  page.on('pageerror', (error) => consoleErrors.push(error.message))
  page.on('requestfailed', (request) => requestFailures.push(`${request.method()} ${request.url()}: ${request.failure()?.errorText ?? 'unknown failure'}`))
  page.on('response', (response) => { if (response.status() >= 400) httpFailures.push(`${response.status()} ${response.request().method()} ${response.url()}`) })
  await page.goto(new URL(fixture.route, baseUrl).href, { waitUntil: 'networkidle' })
  await page.locator('#root').waitFor()
  assert.equal(await page.locator('.app-shell').count(), 1)
  assert.equal(await page.locator('h1#briefing-heading').innerText(), 'Ráno, kdy se rozhoduje o létě.')
  assert.equal(await page.locator('button.button-primary').count(), 1)
  const initialOverviewStatus = await page.locator('.overview-status').innerText()
  assert.match(initialOverviewStatus, /Nedostupné|Projekce zatím není k dispozici|Čekám/)
  const bodyBackground = await page.locator('body').evaluate((element) => getComputedStyle(element).backgroundColor)
  assert.equal(bodyBackground, 'rgb(16, 20, 20)')
  const cssResources = await page.evaluate(() => performance.getEntriesByType('resource').some((entry) => entry.name.endsWith('.css')))
  assert.equal(cssResources, true)

  const evaluateContract = () => page.evaluate(() => {
    const visible = (element) => {
      const style = getComputedStyle(element)
      const rect = element.getBoundingClientRect()
      return style.display !== 'none' && style.visibility !== 'hidden' && rect.width > 0 && rect.height > 0
    }
    const parse = (value) => {
      const match = value.match(/^rgba?\(([^)]+)\)$/)
      if (match) {
        const parts = match[1].split(',').map((part) => Number.parseFloat(part.trim()))
        return parts.every(Number.isFinite) ? { r: parts[0], g: parts[1], b: parts[2], a: parts[3] ?? 1 } : null
      }
      if (value === 'transparent') return { r: 0, g: 0, b: 0, a: 0 }
      const hex = value.match(/^#([0-9a-f]{3,8})$/i)?.[1]
      if (!hex) return null
      const expanded = hex.length <= 4 ? [...hex].map((part) => part + part).join('') : hex
      return { r: Number.parseInt(expanded.slice(0, 2), 16), g: Number.parseInt(expanded.slice(2, 4), 16), b: Number.parseInt(expanded.slice(4, 6), 16), a: expanded.length === 8 ? Number.parseInt(expanded.slice(6), 16) / 255 : 1 }
    }
    const blend = (foreground, background) => {
      const alpha = foreground.a + background.a * (1 - foreground.a)
      if (alpha === 0) return { r: 0, g: 0, b: 0, a: 0 }
      return { r: (foreground.r * foreground.a + background.r * background.a * (1 - foreground.a)) / alpha, g: (foreground.g * foreground.a + background.g * background.a * (1 - foreground.a)) / alpha, b: (foreground.b * foreground.a + background.b * background.a * (1 - foreground.a)) / alpha, a: alpha }
    }
     const unsupportedEffects = (element) => {
       for (let current = element; current; current = current.parentElement) {
         const style = getComputedStyle(current)
         if (Number.parseFloat(style.opacity) !== 1 || style.mixBlendMode !== 'normal' || style.filter !== 'none') return `unsupported compositing on ${current.tagName}.${current.className}`
         if (style.backgroundImage !== 'none') return `unsupported background image on ${current.tagName}.${current.className}`
         for (const pseudo of ['::before', '::after']) {
           const pseudoStyle = getComputedStyle(current, pseudo)
           if (pseudoStyle.content !== 'none' && pseudoStyle.content !== 'normal') return `unsupported pseudo overlay on ${current.tagName}.${current.className}`
         }
       }
       return null
     }
     const colourFor = (element, property) => {
       const effect = unsupportedEffects(element)
       if (effect) return { unsupported: effect }
       if (property === 'color') {
         const colour = parse(getComputedStyle(element).color)
         if (colour && colour.a !== 1) return { unsupported: `alpha:${getComputedStyle(element).color}` }
         return colour ?? { unsupported: getComputedStyle(element).color }
      }
      let colour = { r: 0, g: 0, b: 0, a: 0 }
      const ancestors = []
      for (let current = element; current; current = current.parentElement) ancestors.push(current)
      for (const current of ancestors.reverse()) {
        const value = getComputedStyle(current).backgroundColor
         const background = parse(value)
         if (!background) return { unsupported: value }
         if (background.a !== 1) return { unsupported: `alpha:${value}` }
         colour = blend(background, colour)
       }
       return colour.a === 0 ? { unsupported: 'unresolved transparent background' } : colour
    }
    const luminance = (colour) => {
      const channel = (value) => { const s = value / 255; return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4 }
      return 0.2126 * channel(colour.r) + 0.7152 * channel(colour.g) + 0.0722 * channel(colour.b)
    }
    const contrastFailures = []
    const contrastOpen = []
    for (const element of document.querySelectorAll('body *')) {
      if (!visible(element) || !element.textContent?.trim() || element.children.length > 0) continue
      const foreground = colourFor(element, 'color')
      const background = colourFor(element, 'backgroundColor')
      if (foreground?.unsupported || background?.unsupported) {
        contrastOpen.push(`${element.tagName}.${element.className}`)
        continue
      }
      if (!foreground || !background) continue
      const ratio = (Math.max(luminance(foreground), luminance(background)) + 0.05) / (Math.min(luminance(foreground), luminance(background)) + 0.05)
      const style = getComputedStyle(element)
      const large = Number.parseFloat(style.fontSize) >= 18 || (Number.parseFloat(style.fontSize) >= 14 && Number.parseInt(style.fontWeight) >= 700)
      if (ratio < (large ? 3 : 4.5)) contrastFailures.push(`${element.tagName}.${element.className}:${ratio.toFixed(2)}`)
    }
    const landmarks = ['header.topbar', 'nav[aria-label="Hlavní navigace"]', 'main#main-content', 'footer.app-footer']
    const headings = [...document.querySelectorAll('h1, h2, h3')].filter(visible).map((heading) => heading.textContent?.trim()).filter(Boolean)
    const names = [...document.querySelectorAll('button, input, summary')].filter(visible).map((control) => control.getAttribute('aria-label') || control.textContent?.trim()).filter(Boolean)
    const controls = [...document.querySelectorAll('button, input, summary')].filter(visible).filter((control) => !control.classList.contains('sr-only'))
    const forcedColors = window.matchMedia?.('(forced-colors: active)')
    contrastOpen.push('focus-ring/control/semantic-state contrast is OPEN: not measured')
    contrastOpen.push(forcedColors ? 'forced-colors capability detected but active-mode contrast is OPEN' : 'forced-colors capability detection OPEN: matchMedia unavailable')
    return { overflow: document.documentElement.scrollWidth > window.innerWidth, landmarks: landmarks.filter((selector) => !document.querySelector(selector)), headings, names, contrastFailures, contrastOpen, touchTargets: controls.filter((control) => { const rect = control.getBoundingClientRect(); return rect.width < 44 || rect.height < 44 }).map((control) => control.outerHTML.slice(0, 120)) }
  })
  const contract = await evaluateContract()
  const openBoundaries = []
  const expectedBuildMarker = currentBuildMarker()
  if (!expectedBuildMarker || process.env.KORYTO_E2E_BUILD_MARKER !== expectedBuildMarker) openBoundaries.push('browser dist provenance OPEN: trusted fresh-build marker is missing or does not match the current candidate')
  const assertViewportContract = (result, width) => {
    assert.equal(result.overflow, false, `${width}px page has horizontal overflow`)
    assert.deepEqual(result.landmarks, [], `${width}px missing semantic landmarks: ${result.landmarks.join(', ')}`)
    assert.ok(result.headings.length >= 2, `${width}px semantic headings are missing`)
    assert.ok(result.names.length >= 3, `${width}px accessible control names are missing`)
    assert.deepEqual(result.contrastFailures, [], `${width}px computed contrast failures: ${result.contrastFailures.join(', ')}`)
    assert.deepEqual(result.touchTargets, [], `${width}px visible controls must have 44x44 CSS touch targets`)
    if (result.contrastOpen.length) openBoundaries.push(`${width}px contrast format unavailable: ${result.contrastOpen.join(', ')}`)
  }
   assertViewportContract(contract, 1440)
  for (const artifact of fixture.artifacts) {
    await page.setViewportSize(artifact.viewport)
    assertViewportContract(await evaluateContract(), artifact.viewport.width)
  }

    const behaviorFailures = []
     const readUiState = async () => {
       const saveStatus = await page.locator('.save-status').innerText()
       return {
         briefing: await page.locator('#briefing-heading').count(),
         agenda: await page.locator('#agenda-heading').count(),
         result: await page.locator('#election-heading').count(),
         phase: await page.locator('h1#briefing-heading').count() ? 'briefing' : await page.locator('h2#agenda-heading').count() ? 'agenda' : await page.locator('h2#coalition-heading').count() ? 'coalition' : await page.locator('h2#legislation-heading').count() ? 'legislation' : await page.locator('h2#media-heading').count() ? 'media' : 'result',
         actionCount: Number.parseInt(saveStatus.match(/· (\d+) akcí/)?.[1] ?? '-1', 10),
         saveStatus,
         replay: await page.locator('.replay-badge').innerText(),
         overview: await page.locator('.overview-status').innerText(),
       }
     }
     const readUiIdentity = async () => {
       const state = await readUiState()
       const { overview, saveStatus, ...identity } = state
       return identity
     }
     const waitForSaveReady = async (expected = null) => {
       const status = page.locator('.save-status[role="status"]')
       await status.waitFor()
       await page.waitForFunction((value) => {
         const text = document.querySelector('.save-status[role="status"]')?.textContent?.trim() ?? ''
         return value === null ? text.startsWith('Save připraven') : text === value
       }, expected)
     }
     const waitForHydratedBriefing = async () => {
       await waitForSaveReady()
       const restart = page.getByRole('button', { name: 'Spustit znovu' })
       let resetWasPerformed = false
       if (await restart.count()) {
         await restart.click()
         await page.getByRole('heading', { name: 'Ráno, kdy se rozhoduje o létě.' }).waitFor()
         await page.locator('button[aria-label="Otevřít agendu"]').waitFor()
         resetWasPerformed = true
         await waitForSaveReady('Save připraven · 0 akcí')
       }
       if (resetWasPerformed) await page.reload({ waitUntil: 'networkidle' })
       if (resetWasPerformed) await waitForSaveReady('Save připraven · 0 akcí')
       const state = await readUiState()
       assert.equal(state.briefing, 1, 'reload must hydrate to briefing')
       assert.equal(state.result, 0, 'reload/reset must not retain result')
       assert.equal(state.saveStatus, 'Save připraven · 0 akcí', 'reload/reset must persist a clean zero-action briefing')
      assert.equal(await page.locator('button[aria-label="Otevřít agendu"]').count(), 1, 'briefing action must be present')
      return state
    }
     await page.getByRole('button', { name: 'Uložit nyní' }).waitFor({ state: 'attached' })
     await page.getByRole('button', { name: 'Uložit nyní' }).click()
     await waitForSaveReady('Save připraven · 0 akcí')
     const downloadPromise = page.waitForEvent('download')
     await page.getByRole('button', { name: 'Exportovat' }).click()
     const download = await downloadPromise
     const cleanExport = readFileSync(await download.path())
     const cleanIdentity = await readUiIdentity()
     await page.getByRole('button', { name: 'Otevřít agendu' }).click()
     await page.locator('h2#agenda-heading').waitFor()
     await page.locator('button[aria-label^="Zvolit variantu"]').first().click()
     await page.locator('h2#coalition-heading').waitFor()
     const exportedIdentity = await readUiIdentity()
     assert.equal(exportedIdentity.agenda, 0, 'non-trivial export must leave briefing')
     assert.equal(exportedIdentity.actionCount, 2, 'non-trivial export must contain the two real actions')
     await page.getByRole('button', { name: 'Uložit nyní' }).click()
     await waitForSaveReady('Save připraven · 2 akcí')
     const nonTrivialDownloadPromise = page.waitForEvent('download')
     await page.getByRole('button', { name: 'Exportovat' }).click()
     const nonTrivialDownload = await nonTrivialDownloadPromise
     const exportedNonTrivialSave = readFileSync(await nonTrivialDownload.path())
     const changeCheck = page.locator('input[type="checkbox"]').first()
     if (await changeCheck.count()) await changeCheck.check()
     await page.getByRole('button', { name: /Uzavřít dohodu/ }).click()
     await page.locator('h2#legislation-heading').waitFor()
     await page.locator('input[aria-label="Vybrat save soubor k importu"]').setInputFiles({ name: 'valid-save.json', mimeType: 'application/json', buffer: exportedNonTrivialSave })
     await waitForSaveReady()
     assert.deepEqual(await readUiIdentity(), exportedIdentity, 'successful import must restore the exported phase, action, and state identity')
     await page.getByRole('button', { name: 'Uložit nyní' }).click()
     await waitForSaveReady('Save připraven · 2 akcí')
     await page.reload({ waitUntil: 'networkidle' })
     await waitForSaveReady()
     assert.deepEqual(await readUiIdentity(), exportedIdentity, 'reload must hydrate the imported non-trivial state')
     await page.locator('input[aria-label="Vybrat save soubor k importu"]').setInputFiles({ name: 'invalid-save.json', mimeType: 'application/json', buffer: Buffer.from('{"invalid":true}') })
     const invalidStatus = page.locator('.save-status.is-error[role="status"]')
     await invalidStatus.waitFor()
     assert.match(await invalidStatus.innerText(), /Save se nepodařil|neplat|chyba/i)
     assert.deepEqual(await readUiIdentity(), exportedIdentity, 'invalid import must preserve state identity and actions')
     await page.locator('input[aria-label="Vybrat save soubor k importu"]').setInputFiles({ name: 'clean-save.json', mimeType: 'application/json', buffer: cleanExport })
     await waitForSaveReady('Save připraven · 0 akcí')
     assert.deepEqual(await readUiIdentity(), cleanIdentity, 'clean import must restore briefing identity')
     await page.getByRole('button', { name: 'Uložit nyní' }).click()
     await waitForSaveReady('Save připraven · 0 akcí')
     await page.reload({ waitUntil: 'networkidle' })
     await waitForHydratedBriefing()
    for (const artifact of fixture.artifacts) {
      await page.setViewportSize(artifact.viewport)
      await page.reload({ waitUntil: 'networkidle' })
      const initialState = await waitForHydratedBriefing()
      assert.match(initialState.overview, /Nedostupné|Projekce zatím není k dispozici|Čekám/)
     const menu = page.locator('button.menu-toggle')
     try {
       await menu.focus()
       assert.equal(await menu.evaluate((element) => getComputedStyle(element).outlineStyle !== 'none' && getComputedStyle(element).outlineWidth !== '0px'), true, 'focus-visible is not rendered')
       await menu.press('Space')
       await page.locator('nav[role="dialog"] button:not([hidden])').first().waitFor()
       assert.equal(await page.evaluate(() => document.activeElement?.closest('nav')?.id), 'main-navigation')
       assert.deepEqual(await page.locator('main#main-content').evaluate((element) => ({ inert: element.inert, hidden: element.getAttribute('aria-hidden') })), { inert: true, hidden: 'true' }, 'open drawer must isolate the main content')
       await page.keyboard.press('Shift+Tab')
       assert.equal(await page.evaluate(() => document.activeElement?.closest('nav')?.id), 'main-navigation')
       await page.keyboard.press('Tab')
       assert.equal(await page.evaluate(() => document.activeElement?.closest('nav')?.id), 'main-navigation')
       await page.keyboard.press('Escape')
       assert.equal(await page.locator('nav[role="dialog"]').count(), 0, 'Escape must close the mobile drawer')
       assert.equal(await page.evaluate(() => document.activeElement?.matches('button.menu-toggle')), true, 'Escape must return focus to the Menu trigger')
       assert.deepEqual(await page.locator('main#main-content').evaluate((element) => ({ inert: element.inert, hidden: element.getAttribute('aria-hidden') })), { inert: false, hidden: null }, 'closed drawer must restore main content visibility')
     } catch (error) { behaviorFailures.push(`${artifact.viewport.width}px menu keyboard: ${error.message}`) }
     await page.keyboard.press('Escape').catch(() => {})
     await page.emulateMedia({ reducedMotion: 'reduce' })
     try { assert.equal(await page.locator('.shell-nav').evaluate((element) => getComputedStyle(element).transitionDuration), '0s') } catch (error) { behaviorFailures.push(`${artifact.viewport.width}px reduced motion: ${error.message}`) }
     const feedbackStarted = await page.evaluate(() => performance.now())
     await page.locator('button[aria-label="Otevřít agendu"]').focus()
     await page.keyboard.press('Enter')
     await page.locator('h2#agenda-heading').waitFor()
     const feedbackDuration = await page.evaluate((started) => performance.now() - started, feedbackStarted)
     try { assert.ok(feedbackDuration <= 100, `agenda feedback took ${feedbackDuration.toFixed(1)}ms`) } catch (error) { behaviorFailures.push(`${artifact.viewport.width}px agenda keyboard: ${error.message}`) }
     await page.locator('button[aria-label^="Zvolit variantu"]').first().press('Space')
     await page.locator('h2#coalition-heading').waitFor()
       openBoundaries.push(`${artifact.viewport.width}px typed projection sequence/hash is OPEN: DOM exposes status text only; no causal assertion made`)
     const checkboxes = page.locator('input[type="checkbox"]')
     for (let index = 0; index < await checkboxes.count(); index++) await checkboxes.nth(index).check()
     await page.getByRole('button', { name: /Uzavřít dohodu/ }).click()
     await page.locator('h2#legislation-heading').waitFor()
      await page.getByRole('button', { name: /Vyhlásit a naplánovat zavedení/ }).click()
      await page.locator('h2#media-heading').waitFor()
      await page.getByRole('button', { name: /Odeslat zprávu do voleb/ }).click()
      await page.locator('h2#media-heading').waitFor()
      await page.getByRole('button', { name: /Odeslat zprávu do voleb/ }).click()
      await page.locator('h2#election-heading').waitFor()
      assert.equal(await page.getByRole('button', { name: 'Spustit znovu' }).count(), 1)
      await page.getByRole('button', { name: 'Spustit znovu' }).click()
      await page.getByRole('heading', { name: 'Ráno, kdy se rozhoduje o létě.' }).waitFor()
      await page.locator('button[aria-label="Otevřít agendu"]').waitFor()
      await waitForHydratedBriefing()
      assert.equal((await readUiState()).briefing, 1, 'completed viewport flow must reset to briefing before next viewport')
   }
   assert.deepEqual(behaviorFailures, [], `viewport behavior failures: ${behaviorFailures.join('; ')}`)
  const longTaskState = await page.evaluate(() => ({ supported: 'PerformanceObserver' in window && PerformanceObserver.supportedEntryTypes?.includes('longtask'), entries: /** @type {any} */ (window).__korytoLongTasks ?? [] }))
  if (!longTaskState.supported) openBoundaries.push('PerformanceObserver longtask unsupported')
  else assert.deepEqual(longTaskState.entries.filter((duration) => duration > 50), [], `long tasks exceeded 50ms: ${longTaskState.entries.join(', ')}`)
  const frameBudget = await page.evaluate(() => new Promise((resolveFrame) => { if (!('requestAnimationFrame' in window)) return resolveFrame({ supported: false, gaps: [] }); const times = []; const started = performance.now(); const sample = (time) => { times.push(time); if (time - started >= 500) return resolveFrame({ supported: times.length > 1, gaps: times.slice(1).map((value, index) => value - times[index]) }); requestAnimationFrame(sample) }; requestAnimationFrame(sample) }))
   if (!frameBudget.supported) openBoundaries.push('true 60-FPS evidence OPEN: requestAnimationFrame observation unavailable')
   else openBoundaries.push(`true 60-FPS evidence OPEN: diagnostic rAF sample max-gap=${Math.max(...frameBudget.gaps).toFixed(1)}ms; no production FPS claim`)

  if (visual) {
    const artifacts = artifactPaths(fixture, root)
    const before = snapshotArtifacts(artifacts)
    removeExpectedArtifacts(artifacts)
    const startedAt = Date.now()
    for (const artifact of fixture.artifacts) {
      await page.setViewportSize(artifact.viewport)
      const safeArtifact = artifactPaths(fixture, root).find((candidate) => candidate.file === artifact.file)
      assert.ok(safeArtifact, `unsafe visual artifact path: ${artifact.file}`)
      // The runner is trusted code: mkdtemp creates a private directory below the
      // already verified root. This is deliberately not a portable hostile-filesystem
      // guarantee; parent replacement races remain outside the trusted-runner boundary.
      const temporaryDirectory = mkdtempSync(join(safeArtifact.artifactRoot, `.capture-${process.pid}-`), { encoding: 'utf8' })
      const temporaryPath = join(temporaryDirectory, artifact.file.split(sep).pop())
      try {
        await page.screenshot({ path: temporaryPath, fullPage: false })
        const temporaryStat = lstatSync(temporaryPath)
        assert.equal(temporaryStat.isSymbolicLink(), false, 'screenshot temporary output must not be a symlink')
        assert.equal(temporaryStat.isFile(), true, 'screenshot temporary output must be a regular file')
        assert.equal(relative(safeArtifact.artifactRoot, realpathSync(temporaryPath)).split(sep)[0] === '..', false, 'screenshot temporary output escaped artifact root')
        const finalParent = realpathSync(dirname(safeArtifact.path))
        assert.equal(finalParent, safeArtifact.artifactRoot, 'screenshot final parent changed outside trusted artifact root')
        renameSync(temporaryPath, safeArtifact.path)
        const finalStat = lstatSync(safeArtifact.path)
        assert.equal(finalStat.isSymbolicLink(), false, 'screenshot final output must not be a symlink')
        assert.equal(finalStat.isFile(), true, 'screenshot final output must be a regular file')
      } finally {
        rmSync(temporaryDirectory, { recursive: true, force: true })
      }
     }
    assertFreshScreenshotArtifacts(artifacts, before, startedAt)
    assertArtifactFilenameSet(artifacts)
    console.log(`PASS screenshot artifacts ${artifacts.length}`)
  }

  let pwaRuntime
  try { pwaRuntime = await page.evaluate(async () => {
    const manifestResponse = await fetch('./manifest.webmanifest')
    if (!manifestResponse.ok) throw new Error(`manifest fetch failed: HTTP ${manifestResponse.status}`)
    const manifest = await manifestResponse.json()
    if (!('serviceWorker' in navigator)) return { state: 'OPEN', reason: 'service-worker capability unavailable', manifestStatus: manifestResponse.status, manifest, registrations: 0, cacheKeys: [], cacheEntries: [], controlled: false }
    let registration
    try {
      registration = await Promise.race([navigator.serviceWorker.ready, new Promise((_, reject) => setTimeout(() => reject(new Error('service-worker ready timeout')), 3000))])
    } catch (error) {
      if (error instanceof Error && error.message === 'service-worker ready timeout') return { state: 'OPEN', reason: error.message, manifestStatus: manifestResponse.status, manifest, registrations: 0, cacheKeys: [], cacheEntries: [], controlled: false }
      throw error
    }
    const cacheKeys = await caches.keys()
    const cache = await caches.open('koryto26-app-shell-v1')
    const cacheEntries = (await cache.keys()).map((request) => new URL(request.url).pathname)
    return { state: 'READY', manifestStatus: manifestResponse.status, manifest, registrations: (await navigator.serviceWorker.getRegistrations()).length, active: registration.active !== null, cacheKeys, cacheEntries, controlled: navigator.serviceWorker.controller !== null }
  }) } catch (error) { runtimeFailures.push(`PWA runtime: ${error instanceof Error ? error.message : String(error)}`); pwaRuntime = { state: 'FAIL', reason: 'runtime evaluation failed' } }

  if (pwaRuntime.state === 'OPEN') openBoundaries.push(`PWA/service-worker unavailable: ${pwaRuntime.reason}`)
  else {
    try {
      if (pwaRuntime.state !== 'FAIL') {
        assert.equal(pwaRuntime.manifestStatus, 200)
        assert.equal(pwaRuntime.manifest.display, 'standalone')
        assert.equal(pwaRuntime.registrations, 1)
        assert.equal(pwaRuntime.active, true)
        assert.equal(pwaRuntime.cacheKeys.includes('koryto26-app-shell-v1'), true)
        assert.equal(pwaRuntime.cacheEntries.some((entry) => entry.endsWith('/index.html')), true)
        console.log('PASS browser PWA manifest, service-worker registration, and shell cache')
      }
    } catch (error) { runtimeFailures.push(`PWA assertions: ${error instanceof Error ? error.message : String(error)}`) }
  }

  if (pwaRuntime.state === 'FAIL') {
    // Preserve FAIL: only capability absence and ready timeout are OPEN above.
  } else if (pwaRuntime.state === 'OPEN' || !pwaRuntime.controlled) {
    openBoundaries.push('browser PWA offline reload unavailable: current page is not controlled by the service worker')
  } else {
    try {
      await context.setOffline(true)
      await page.reload({ waitUntil: 'domcontentloaded' })
      await page.locator('.app-shell').waitFor()
      assert.ok(await page.locator('h1, h2').count() > 0, 'offline reload rendered no semantic heading')
      console.log('PASS browser PWA offline reload')
    } catch (error) { runtimeFailures.push(`offline reload: ${error instanceof Error ? error.message : String(error)}`) }
    finally { await context.setOffline(false) }
  }
  if (openBoundaries.length) { for (const boundary of openBoundaries) console.log(`OPEN ${boundary}`); process.exitCode = 2 }
  assert.deepEqual([...runtimeFailures, ...consoleErrors, ...requestFailures, ...httpFailures], [], `browser diagnostics: ${[...runtimeFailures, ...consoleErrors, ...requestFailures, ...httpFailures].join('; ')}`)
  console.log('PASS browser game shell smoke')
  await context.close()
} catch (error) {
  const diagnostics = [...runtimeFailures, ...consoleErrors, ...requestFailures, ...httpFailures]
  console.error(`FAIL browser runner: ${error instanceof Error ? error.message : String(error)}`)
  if (diagnostics.length > 0) console.error(`FAIL browser diagnostics: ${diagnostics.join('; ')}`)
  process.exitCode = 1
} finally {
  await browser.close()
  server.close()
}
