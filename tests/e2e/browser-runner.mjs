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
let serviceWorkerRevision = 1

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
  if (relativeRequest === 'sw.js') response.setHeader('cache-control', 'no-store')
  let descriptor
  try {
    descriptor = openSync(filePath, fsConstants.O_RDONLY | (fsConstants.O_NOFOLLOW ?? 0))
    const bytes = readFileSync(descriptor)
    response.end(relativeRequest === 'sw.js'
      ? Buffer.concat([bytes, Buffer.from(`\n// e2e-update-revision:${serviceWorkerRevision}\n`)])
      : bytes)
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
const consoleErrorDetails = []
const requestFailures = []
const httpFailures = []
const runtimeFailures = []

// Sample the actual painted background with only text ink suppressed. This also
// covers gradients and decorative pseudo-elements that computed colors cannot.
async function auditPaintedContrast(page) {
  const textRuns = await page.evaluate(() => {
    const runs = []
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT)
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const element = node.parentElement
      if (!node.textContent?.trim() || !element || !element.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true }) || element.closest('script, style, title, desc, .sr-only, [aria-hidden="true"]')) continue
      const style = getComputedStyle(element)
      const foreground = element.closest('svg') ? style.fill : style.color
      let opacity = 1
      const clip = { left: 0, top: 0, right: document.documentElement.clientWidth, bottom: document.documentElement.scrollHeight }
      for (let parent = element; parent; parent = parent.parentElement) {
        const parentStyle = getComputedStyle(parent)
        opacity *= Number.parseFloat(parentStyle.opacity)
        if (parent === document.body || parent === document.documentElement) continue
        const bounds = parent.getBoundingClientRect()
        if (['auto', 'scroll', 'hidden', 'clip'].includes(parentStyle.overflowX)) { clip.left = Math.max(clip.left, bounds.left); clip.right = Math.min(clip.right, bounds.right) }
        if (['auto', 'scroll', 'hidden', 'clip'].includes(parentStyle.overflowY)) { clip.top = Math.max(clip.top, bounds.top); clip.bottom = Math.min(clip.bottom, bounds.bottom) }
      }
      const range = document.createRange()
      range.selectNodeContents(node)
      const rects = [...range.getClientRects()].map((rect) => ({ left: Math.max(rect.left, clip.left), top: Math.max(rect.top, clip.top), right: Math.min(rect.right, clip.right), bottom: Math.min(rect.bottom, clip.bottom) })).filter((rect) => rect.right > rect.left && rect.bottom > rect.top)
      if (rects.length) runs.push({ label: node.textContent.trim().slice(0, 55), foreground, opacity, rects })
    }
    return runs
  })
  const painted = await page.screenshot({ fullPage: true, animations: 'disabled' })
  const background = await page.screenshot({ fullPage: true, animations: 'disabled', style: '* { -webkit-text-fill-color: transparent !important; text-shadow: none !important; } *::before, *::after { -webkit-text-fill-color: transparent !important; text-shadow: none !important; } svg text { fill: transparent !important; }' })
  const result = await page.evaluate(async ({ png, inkPng, runs }) => {
    const image = new Image()
    image.src = `data:image/png;base64,${png}`
    await image.decode()
    const canvas = document.createElement('canvas')
    canvas.width = image.width
    canvas.height = image.height
    const context = canvas.getContext('2d', { willReadFrequently: true })
    context.drawImage(image, 0, 0)
    const pixels = context.getImageData(0, 0, canvas.width, canvas.height).data
    const inkImage = new Image()
    inkImage.src = `data:image/png;base64,${inkPng}`
    await inkImage.decode()
    context.drawImage(inkImage, 0, 0)
    const paintedPixels = context.getImageData(0, 0, canvas.width, canvas.height).data
    const luminance = (rgb) => rgb.map((value) => { const s = value / 255; return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4 }).reduce((total, value, index) => total + value * [0.2126, 0.7152, 0.0722][index], 0)
    const failures = []
    let minimum = Infinity
    for (const run of runs) {
      const match = run.foreground.match(/^rgba?\(([^)]+)\)$/)
      if (!match) { failures.push(`${run.label}: unsupported foreground ${run.foreground}`); continue }
      const color = match[1].split(',').map(Number)
      const alpha = (color[3] ?? 1) * run.opacity
      let lowest = Infinity
      for (const rect of run.rects) {
        for (let y = Math.max(0, Math.ceil(rect.top)); y < Math.min(canvas.height, Math.floor(rect.bottom)); y += 1) {
          for (let x = Math.max(0, Math.ceil(rect.left)); x < Math.min(canvas.width, Math.floor(rect.right)); x += 1) {
            const offset = (y * canvas.width + x) * 4
            const bg = [pixels[offset], pixels[offset + 1], pixels[offset + 2]]
            const fg = color.slice(0, 3).map((value, index) => value * alpha + bg[index] * (1 - alpha))
            // Audit painted glyph interiors. Line boxes can also contain map
            // decorations or the fixed navigation, which are not this text.
            const visible = [paintedPixels[offset], paintedPixels[offset + 1], paintedPixels[offset + 2]]
            if (visible.every((value, index) => Math.abs(value - bg[index]) < 4) || visible.some((value, index) => Math.abs(value - fg[index]) > 35)) continue
            const foregroundLuminance = luminance(fg)
            const backgroundLuminance = luminance(bg)
            lowest = Math.min(lowest, (Math.max(foregroundLuminance, backgroundLuminance) + 0.05) / (Math.min(foregroundLuminance, backgroundLuminance) + 0.05))
          }
        }
      }
      minimum = Math.min(minimum, lowest)
      if (lowest < 4.5) failures.push(`${run.label}: ${lowest.toFixed(2)}:1`)
    }
    return { failures, minimum, checked: runs.length }
  }, { png: background.toString('base64'), inkPng: painted.toString('base64'), runs: textRuns })
  assert.ok(result.checked > 30, 'painted contrast audit did not collect the rendered shell text')
  assert.deepEqual(result.failures, [], `painted text contrast: ${result.failures.join('; ')}`)
  console.log(`PASS painted text contrast ${result.checked} text runs; minimum ${result.minimum.toFixed(2)}:1`)
}

try {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: 'no-preference' })
  const page = await context.newPage()
  await page.addInitScript(() => {
    /** @type {any} */ (window).__korytoLongTasks = [];
    /** @type {any} */ (window).__korytoFrameGaps = [];
    if ('PerformanceObserver' in window && PerformanceObserver.supportedEntryTypes?.includes('longtask')) {
      new PerformanceObserver((list) => {
        /** @type {any} */ (window).__korytoLongTasks.push(...list.getEntries().map((entry) => entry.duration))
      }).observe({ type: 'longtask', buffered: true })
    }
  })
  page.on('console', (message) => {
    if (message.type() !== 'error') return
    const location = message.location()
    const source = location.url ? ` @ ${location.url}:${location.lineNumber ?? 0}:${location.columnNumber ?? 0}` : ''
    consoleErrorDetails.push(Promise.all(message.args().map(async (argument) => {
      try {
        return await argument.evaluate((value) => value instanceof Error
          ? { name: value.name, message: value.message, stack: value.stack }
          : value)
      } catch { return '<unserializable>' }
    })).then((values) => `${message.text()}${source} args=${JSON.stringify(values)}`))
  })
  page.on('pageerror', (error) => consoleErrors.push(`${error.name}: ${error.message}${error.stack ? `\n${error.stack}` : ''}`))
  page.on('requestfailed', (request) => requestFailures.push(`${request.method()} ${request.url()}: ${request.failure()?.errorText ?? 'unknown failure'}`))
  page.on('response', (response) => { if (response.status() >= 400) httpFailures.push(`${response.status()} ${response.request().method()} ${response.url()}`) })
  await page.goto(new URL(fixture.route, baseUrl).href, { waitUntil: 'networkidle' })
  await page.locator('#root').waitFor()
  assert.equal(await page.locator('.app-shell').count(), 1)
  assert.equal(await page.getByRole('heading', { name: 'Stav republiky na jednom místě.' }).innerText(), 'Stav republiky na jednom místě.')
  assert.equal(await page.locator('button[aria-label="Otevřít agendu"]').count(), 1)
  assert.equal(await page.locator('button.button-primary').count(), 1)
  const initialOverviewStatus = await page.locator('.overview-status').innerText()
  assert.match(initialOverviewStatus, /Nedostupné|Projekce zatím není k dispozici|Čekám/)
  const bodyBackground = await page.locator('body').evaluate((element) => getComputedStyle(element).backgroundColor)
  assert.equal(bodyBackground, 'rgb(8, 14, 22)')
  const cssResources = await page.evaluate(() => performance.getEntriesByType('resource').some((entry) => entry.name.endsWith('.css')))
  assert.equal(cssResources, true)

  // Map layers are presentational: switching dossiers must not advance the game.
  const beforeMapNavigation = await page.locator('.replay-badge').textContent()
  for (const layer of [
    { label: 'Ekonomika', action: 'Otevřít státní finance', heading: '#state-heading' },
    { label: 'Politika', action: 'Otevřít politickou scénu', heading: '#politics-heading' },
    { label: 'Veřejnost', action: 'Otevřít média a veřejnost', heading: '#public-heading' },
  ]) {
    await page.locator('.map-tabs').getByRole('button', { name: layer.label, exact: true }).click()
    assert.equal(await page.locator('.map-tabs').getByRole('button', { name: layer.label, exact: true }).getAttribute('aria-pressed'), 'true')
    assert.match(await page.locator('.map-selection').innerText(), /Údaj nedostupný/)
    await page.getByRole('button', { name: layer.action, exact: true }).click()
    await page.locator(layer.heading).waitFor()
    await page.getByRole('button', { name: 'Otevřít sekci Přehled', exact: true }).click()
    await page.locator('#map-heading').waitFor()
  }
  assert.equal(await page.locator('.replay-badge').textContent(), beforeMapNavigation, 'dossier navigation changed game state')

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
         return colour ?? { unsupported: getComputedStyle(element).color }
      }
      let colour = { r: 0, g: 0, b: 0, a: 0 }
      const ancestors = []
      for (let current = element; current; current = current.parentElement) ancestors.push(current)
      for (const current of ancestors.reverse()) {
        const value = getComputedStyle(current).backgroundColor
         const background = parse(value)
         if (!background) return { unsupported: value }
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
      const rawForeground = colourFor(element, 'color')
      const background = colourFor(element, 'backgroundColor')
      if (rawForeground?.unsupported || background?.unsupported) {
        contrastOpen.push(`${element.tagName}.${element.className}:${rawForeground?.unsupported ?? background?.unsupported}`)
        continue
      }
      if (!rawForeground || !background) continue
      const foreground = rawForeground.a < 1 ? blend(rawForeground, background) : rawForeground
      const ratio = (Math.max(luminance(foreground), luminance(background)) + 0.05) / (Math.min(luminance(foreground), luminance(background)) + 0.05)
      const style = getComputedStyle(element)
      const large = Number.parseFloat(style.fontSize) >= 18 || (Number.parseFloat(style.fontSize) >= 14 && Number.parseInt(style.fontWeight) >= 700)
      if (ratio < (large ? 3 : 4.5)) contrastFailures.push(`${element.tagName}.${element.className}:${ratio.toFixed(2)}`)
    }
    const landmarks = ['header.topbar', 'nav[aria-label="Hlavní navigace"]', 'main#main-content', 'footer.app-footer']
    const headings = [...document.querySelectorAll('h1, h2, h3')].filter(visible).map((heading) => heading.textContent?.trim()).filter(Boolean)
    const names = [...document.querySelectorAll('button, input, summary')].filter(visible).map((control) => control.getAttribute('aria-label') || control.textContent?.trim()).filter(Boolean)
    const controls = [...document.querySelectorAll('button, input, summary')].filter(visible).filter((control) => !control.classList.contains('sr-only'))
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
    if (result.contrastOpen.length && !visual) openBoundaries.push(`${width}px painted contrast requires the --visual screenshot audit`)
  }
   assertViewportContract(contract, 1440)
  for (const artifact of fixture.artifacts) {
    await page.setViewportSize(artifact.viewport)
    assertViewportContract(await evaluateContract(), artifact.viewport.width)
  }

    const behaviorFailures = []
     const readFocusContrast = async (locator) => locator.evaluate((element) => {
       const parse = (value) => {
         const parts = value.match(/^rgba?\(([^)]+)\)$/)?.[1].split(',').map((part) => Number.parseFloat(part.trim()))
         return parts?.every(Number.isFinite) ? { r: parts[0], g: parts[1], b: parts[2], a: parts[3] ?? 1 } : null
       }
       const blend = (foreground, background) => {
         const alpha = foreground.a + background.a * (1 - foreground.a)
         return alpha === 0 ? { r: 0, g: 0, b: 0, a: 0 } : { r: (foreground.r * foreground.a + background.r * background.a * (1 - foreground.a)) / alpha, g: (foreground.g * foreground.a + background.g * background.a * (1 - foreground.a)) / alpha, b: (foreground.b * foreground.a + background.b * background.a * (1 - foreground.a)) / alpha, a: alpha }
       }
       const luminance = (colour) => {
         const channel = (value) => { const normalized = value / 255; return normalized <= 0.03928 ? normalized / 12.92 : ((normalized + 0.055) / 1.055) ** 2.4 }
         return 0.2126 * channel(colour.r) + 0.7152 * channel(colour.g) + 0.0722 * channel(colour.b)
       }
       const ancestors = []
       for (let current = element.parentElement; current; current = current.parentElement) ancestors.push(current)
       let background = { r: 0, g: 0, b: 0, a: 0 }
       for (const current of ancestors.reverse()) {
         const layer = parse(getComputedStyle(current).backgroundColor)
         if (layer === null) return { supported: false, reason: `background:${getComputedStyle(current).backgroundColor}` }
         background = blend(layer, background)
       }
       const style = getComputedStyle(element)
       const outline = parse(style.outlineColor)
       if (outline === null || background.a !== 1) return { supported: false, reason: `outline:${style.outlineColor};background-alpha:${background.a}` }
       const renderedOutline = blend(outline, background)
       const ratio = (Math.max(luminance(renderedOutline), luminance(background)) + 0.05) / (Math.min(luminance(renderedOutline), luminance(background)) + 0.05)
       return { supported: true, outlineStyle: style.outlineStyle, outlineWidth: Number.parseFloat(style.outlineWidth), ratio }
     })
     const readUiState = async () => {
       const saveStatus = await page.locator('.save-status').innerText()
       const overview = page.locator('.overview-status')
       return {
         briefing: await page.locator('button[aria-label="Otevřít agendu"]').count(),
         agenda: await page.locator('#agenda-heading').count(),
         result: await page.locator('#election-heading').count(),
         phase: await page.locator('button[aria-label="Otevřít agendu"]').count() ? 'briefing' : await page.locator('h2#agenda-heading').count() ? 'agenda' : await page.locator('h2#coalition-heading').count() ? 'coalition' : await page.locator('h2#legislation-heading').count() ? 'legislation' : await page.locator('#implementation-heading').count() ? 'implementation' : await page.locator('h2#media-heading').count() ? 'media' : await page.locator('h2#election-heading').count() ? 'result' : 'unknown',
         actionCount: Number.parseInt(saveStatus.match(/· (\d+) akcí/)?.[1] ?? '-1', 10),
         saveStatus,
         replay: await page.locator('.replay-badge').innerText(),
         overview: await overview.count() ? await overview.innerText() : 'not-visible',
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
         await page.getByRole('heading', { name: 'Stav republiky na jednom místě.' }).waitFor()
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
     await waitForSaveReady('Save připraven · 2 akcí')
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
     await page.locator('h2#coalition-heading').waitFor()
     await waitForSaveReady('Save připraven · 2 akcí')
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
     await page.getByRole('button', { name: 'Uložit nyní' }).click()
     await waitForSaveReady('Save připraven · 2 akcí')
     assert.deepEqual(await readUiIdentity(), exportedIdentity, 'invalid import must preserve state identity and actions')
     await page.locator('input[aria-label="Vybrat save soubor k importu"]').setInputFiles({ name: 'clean-save.json', mimeType: 'application/json', buffer: cleanExport })
     await page.locator('button[aria-label="Otevřít agendu"]').waitFor()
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
     const focusTarget = await menu.isVisible() ? menu : page.locator('nav#main-navigation button').first()
     await focusTarget.focus()
     const focusContrast = await readFocusContrast(focusTarget)
     assert.equal(focusContrast.supported, true, `${artifact.viewport.width}px focus contrast unavailable: ${focusContrast.reason ?? 'unknown'}`)
     assert.notEqual(focusContrast.outlineStyle, 'none', `${artifact.viewport.width}px focus outline must be visible`)
     assert.ok(focusContrast.outlineWidth >= 2, `${artifact.viewport.width}px focus outline must be at least 2 CSS px`)
     assert.ok(focusContrast.ratio >= 3, `${artifact.viewport.width}px focus outline contrast ${focusContrast.ratio.toFixed(2)} is below 3:1`)
     if (await menu.isVisible()) {
       try {
         await menu.focus()
         assert.equal(await menu.evaluate((element) => getComputedStyle(element).outlineStyle !== 'none' && getComputedStyle(element).outlineWidth !== '0px'), true, 'focus-visible is not rendered')
         await menu.press('Space')
         await page.locator('nav[role="dialog"] button:not([hidden])').first().waitFor()
         await page.waitForFunction(() => document.activeElement?.closest('nav')?.id === 'main-navigation')
         assert.equal(await page.evaluate(() => document.activeElement?.closest('nav')?.id), 'main-navigation')
         assert.deepEqual(await page.locator('.shell-main').evaluate((element) => ({ inert: element.hasAttribute('inert'), hidden: element.getAttribute('aria-hidden') })), { inert: true, hidden: 'true' }, 'open drawer must isolate the shell content')
         await page.keyboard.press('Shift+Tab')
         assert.equal(await page.evaluate(() => document.activeElement?.closest('nav')?.id), 'main-navigation')
         await page.keyboard.press('Tab')
         assert.equal(await page.evaluate(() => document.activeElement?.closest('nav')?.id), 'main-navigation')
         await page.keyboard.press('Escape')
         assert.equal(await page.locator('nav[role="dialog"]').count(), 0, 'Escape must close the mobile drawer')
         await page.waitForFunction(() => document.activeElement?.matches('button.menu-toggle'), null, { timeout: 1000 })
         assert.equal(await page.evaluate(() => document.activeElement?.matches('button.menu-toggle')), true, 'Escape must return focus to the Menu trigger')
         assert.deepEqual(await page.locator('.shell-main').evaluate((element) => ({ inert: element.hasAttribute('inert'), hidden: element.getAttribute('aria-hidden') })), { inert: false, hidden: null }, 'closed drawer must restore shell content visibility')
       } catch (error) { behaviorFailures.push(`${artifact.viewport.width}px menu keyboard: ${error.message}`) }
     } else {
       assert.equal(await page.locator('nav#main-navigation:not([role="dialog"])').count(), 1, `${artifact.viewport.width}px desktop navigation must remain visible`)
     }
     await page.keyboard.press('Escape').catch(() => {})
     await page.emulateMedia({ reducedMotion: 'reduce' })
     try { assert.equal(await page.locator('.shell-nav').evaluate((element) => getComputedStyle(element).transitionDuration), '0s') } catch (error) { behaviorFailures.push(`${artifact.viewport.width}px reduced motion: ${error.message}`) }
     await page.evaluate(() => {
       /** @type {any} */ (window).__korytoFrameGaps = [];
       let previous
       const sample = (time) => {
         if (previous !== undefined) /** @type {any} */ (window).__korytoFrameGaps.push(time - previous)
         previous = time
         requestAnimationFrame(sample)
       }
       requestAnimationFrame(sample)
     })
     await page.waitForTimeout(34)
     await page.evaluate(() => { /** @type {any} */ (window).__korytoFrameGaps = []; })
     const feedbackStarted = await page.evaluate(() => performance.now())
     await page.locator('button[aria-label="Otevřít agendu"]').focus()
     await page.keyboard.press('Enter')
     await page.locator('h2#agenda-heading').waitFor()
     const agendaHash = await page.locator('.worker-status.is-ready').getAttribute('title')
     assert.match(agendaHash ?? '', /^Otisk stavu: .+/)
     const feedbackDuration = await page.evaluate((started) => performance.now() - started, feedbackStarted)
     try { assert.ok(feedbackDuration <= 100, `agenda feedback took ${feedbackDuration.toFixed(1)}ms`) } catch (error) { behaviorFailures.push(`${artifact.viewport.width}px agenda keyboard: ${error.message}`) }
     await page.locator('button[aria-label^="Zvolit variantu"]').first().press('Space')
     await page.locator('h2#coalition-heading').waitFor()
     const coalitionHash = await page.locator('.worker-status.is-ready').getAttribute('title')
     assert.match(coalitionHash ?? '', /^Otisk stavu: .+/)
     assert.notEqual(coalitionHash, agendaHash, `${artifact.viewport.width}px accepted worker transitions must change the authoritative state hash`)
     const openSection = async (name) => {
       if (await menu.isVisible()) {
         await menu.click()
         await page.locator('nav[role="dialog"]').waitFor()
       }
       await page.getByRole('button', { name: `Otevřít sekci ${name}` }).click()
     }
     await openSection('Přehled')
     const sequenceStatus = page.locator('.overview-status')
     await sequenceStatus.waitFor()
     const sequence = Number.parseInt((await sequenceStatus.innerText()).match(/sekvence (\d+)/)?.[1] ?? '-1', 10)
     assert.ok(sequence >= 2, `${artifact.viewport.width}px overview must expose the accepted typed projection sequence`)
     const beforeResume = await page.locator('.replay-badge').textContent()
     await page.getByRole('button', { name: 'Pokračovat v jednání', exact: true }).click()
     await page.locator('h2#coalition-heading').waitFor()
     assert.equal(await page.locator('.replay-badge').textContent(), beforeResume, 'resuming from overview dispatched a new command')
     const checkboxes = page.locator('input[type="checkbox"]')
     for (let index = 0; index < await checkboxes.count(); index++) await checkboxes.nth(index).check()
     await page.getByRole('button', { name: /Uzavřít dohodu/ }).click()
     await page.locator('h2#legislation-heading').waitFor()
      await page.getByRole('button', { name: /Vyhlásit a naplánovat zavedení/ }).click()
      await page.locator('#implementation-heading').waitFor()
      await page.getByRole('button', { name: 'Potvrdit nebo zobrazit zavedení' }).click()
      await page.locator('h2#media-heading').waitFor()
      await page.getByRole('button', { name: /Odeslat zprávu do voleb/ }).click()
      await page.locator('h2#media-heading').waitFor()
      await page.getByRole('button', { name: /Vyhlásit volební výsledek/ }).click()
      await page.locator('h2#election-heading').waitFor()
      await page.waitForTimeout(100)
      const navigationFrames = await page.evaluate(() => ({ supported: 'requestAnimationFrame' in window, gaps: /** @type {any} */ (window).__korytoFrameGaps ?? [] }))
      assert.equal(navigationFrames.supported, true, `${artifact.viewport.width}px requestAnimationFrame performance evidence is unavailable`)
      assert.ok(navigationFrames.gaps.length > 1, `${artifact.viewport.width}px navigation produced no frame evidence`)
      assert.deepEqual(navigationFrames.gaps.filter((duration) => duration > 50), [], `${artifact.viewport.width}px navigation frame gaps exceeded the 50ms long-task budget: ${navigationFrames.gaps.join(', ')}`)
      if (artifact.viewport.width >= 768) assert.ok(Math.max(...navigationFrames.gaps) <= 34, `${artifact.viewport.width}px desktop navigation missed the 60 FPS target by more than one frame: ${Math.max(...navigationFrames.gaps).toFixed(1)}ms`)
      assert.equal(await page.getByRole('button', { name: 'Spustit znovu' }).count(), 1)
      await page.getByRole('button', { name: 'Spustit znovu' }).click()
      await page.getByRole('heading', { name: 'Stav republiky na jednom místě.' }).waitFor()
      await page.locator('button[aria-label="Otevřít agendu"]').waitFor()
      await waitForHydratedBriefing()
      assert.equal((await readUiState()).briefing, 1, 'completed viewport flow must reset to briefing before next viewport')
   }
   assert.deepEqual(behaviorFailures, [], `viewport behavior failures: ${behaviorFailures.join('; ')}`)
  const longTaskState = await page.evaluate(() => ({ supported: 'PerformanceObserver' in window && PerformanceObserver.supportedEntryTypes?.includes('longtask'), entries: /** @type {any} */ (window).__korytoLongTasks ?? [] }))
  if (longTaskState.supported) assert.deepEqual(longTaskState.entries.filter((duration) => duration > 50), [], `long tasks exceeded 50ms: ${longTaskState.entries.join(', ')}`)
  const frameBudget = await page.evaluate(() => new Promise((resolveFrame) => { if (!('requestAnimationFrame' in window)) return resolveFrame({ supported: false, gaps: [] }); const times = []; const started = performance.now(); const sample = (time) => { times.push(time); if (time - started >= 500) return resolveFrame({ supported: times.length > 1, gaps: times.slice(1).map((value, index) => value - times[index]) }); requestAnimationFrame(sample) }; requestAnimationFrame(sample) }))
   assert.equal(frameBudget.supported, true, 'requestAnimationFrame observation unavailable')
   assert.ok(Math.max(...frameBudget.gaps) <= 34, `desktop 60 FPS target missed by more than one frame: max-gap=${Math.max(...frameBudget.gaps).toFixed(1)}ms`)

  if (visual) {
    const artifacts = artifactPaths(fixture, root)
    const before = snapshotArtifacts(artifacts)
    removeExpectedArtifacts(artifacts)
    const startedAt = Date.now()
    for (const artifact of fixture.artifacts) {
      await page.setViewportSize(artifact.viewport)
      await page.evaluate(() => window.scrollTo(0, 0))
      await page.waitForTimeout(50)
      await auditPaintedContrast(page)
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

  if (pwaRuntime.state === 'READY' && pwaRuntime.controlled) {
    try {
      await page.locator('button[aria-label="Otevřít agendu"]').click()
      await page.locator('h2#agenda-heading').waitFor()
      await waitForSaveReady('Save připraven · 1 akcí')
      const readSaveRevision = () => page.evaluate(() => new Promise((resolveRevision, rejectRevision) => {
        const request = indexedDB.open('koryto26-game-save-v1')
        request.onerror = () => rejectRevision(request.error ?? new Error('IndexedDB open failed'))
        request.onsuccess = () => {
          const database = request.result
          try {
            const transaction = database.transaction('metadata', 'readonly')
            const headRequest = transaction.objectStore('metadata').get('head')
            headRequest.onerror = () => rejectRevision(headRequest.error ?? new Error('Save metadata read failed'))
            headRequest.onsuccess = () => resolveRevision(headRequest.result?.revision ?? -1)
            transaction.oncomplete = () => database.close()
          } catch (error) {
            database.close()
            rejectRevision(error)
          }
        }
      }))
      const revisionBeforeUpdate = await readSaveRevision()
      assert.ok(Number.isSafeInteger(revisionBeforeUpdate) && revisionBeforeUpdate >= 1, 'save revision before PWA update is unavailable')
      const controllerBeforeUpdate = await page.evaluate(() => navigator.serviceWorker.controller)
      assert.notEqual(controllerBeforeUpdate, null, 'PWA update rehearsal requires an active controller')

      serviceWorkerRevision += 1
      await page.evaluate(async () => {
        const registration = await navigator.serviceWorker.ready
        await registration.update()
      })
      const updateBanner = page.locator('.pwa-update-banner')
      await updateBanner.getByText('Je připravená nová verze.').waitFor()
      assert.equal(await page.evaluate(async () => (await navigator.serviceWorker.ready).waiting !== null), true, 'updated worker must wait for explicit save confirmation')
      await page.evaluate(() => {
        /** @type {any} */ (window).__korytoControllerChanged = false
        navigator.serviceWorker.addEventListener('controllerchange', () => {
          /** @type {any} */ (window).__korytoControllerChanged = true
        }, { once: true })
      })
      await updateBanner.getByRole('button', { name: 'Uložit a aktualizovat' }).click()
      await page.waitForFunction(() => /** @type {any} */ (window).__korytoControllerChanged === true)
      const revisionAfterUpdate = await readSaveRevision()
      assert.ok(revisionAfterUpdate > revisionBeforeUpdate, `save revision must commit before worker activation (${revisionBeforeUpdate} -> ${revisionAfterUpdate})`)
      await page.reload({ waitUntil: 'networkidle' })
      await page.locator('h2#agenda-heading').waitFor()
      await waitForSaveReady('Save připraven · 1 akcí')
      assert.equal(await page.evaluate(() => navigator.serviceWorker.controller !== null), true, 'updated worker must control the reloaded page')
      console.log('PASS browser PWA save-before-update activation and reload rehearsal')
    } catch (error) { runtimeFailures.push(`PWA update rehearsal: ${error instanceof Error ? error.message : String(error)}`) }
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
  consoleErrors.push(...await Promise.all(consoleErrorDetails))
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
