import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import test from 'node:test'

const appRoot = resolve(import.meta.dirname, '..')
const sourceRoot = resolve(appRoot, 'src')

const { createVerticalSliceAdapter } = await import('./integration-adapter.ts')
const { createWorkerBackedRuntime } = await import('./worker-runtime.ts')
const { createEngineWorkerTransport } = await import('../../../packages/app-integration/src/index.ts')
const { createErrorEnvelope } = await import('../../../packages/worker-bridge/src/index.ts')
const { createInitialGameState, gameReducer, replayMarker } = await import('./game-model.ts')

test('Přehled exposes the projection-driven Czech KPI registry and honest detail states', () => {
  const mainSource = readFileSync(resolve(sourceRoot, 'main.tsx'), 'utf8')
  const labels = ['Finance a hotovost', 'Veřejný dluh', 'Dluh / HDP', 'HDP', 'Inflace', 'Nezaměstnanost', 'Sazba ČNB', 'Podpora koalice', 'Důvěra v instituce', 'Veřejné služby', 'Volební riziko']
  for (const label of labels) assert.match(mainSource, new RegExp(label))
  assert.match(mainSource, /subscribeProjection/)
  assert.match(mainSource, /getProjection/)
  for (const state of ['loading', 'pending', 'stale', 'unavailable', 'error']) assert.match(mainSource, new RegExp(state))
  assert.match(mainSource, /Co se změnilo\?/)
  assert.match(mainSource, /Co může hráč udělat\?/)
  assert.match(mainSource, /<details|<button/)
})

test('projection overview remains visible after agenda transition and preserves pending or stale snapshots', () => {
  const mainSource = readFileSync(resolve(sourceRoot, 'main.tsx'), 'utf8')
  const stylesSource = readFileSync(resolve(sourceRoot, 'styles.css'), 'utf8')
  assert.match(mainSource, /state\.phase === 'briefing' \|\| projection !== undefined/)
  assert.match(stylesSource, /overview-kpi-pending/)
  assert.match(stylesSource, /overview-kpi-stale/)
  assert.match(mainSource, /workerError !== undefined && projection === undefined/)
  assert.match(mainSource, /Worker: \{workerError\}/)
})

test('every overview KPI visibly identifies its unit, period, validity, and provenance', () => {
  const mainSource = readFileSync(resolve(sourceRoot, 'main.tsx'), 'utf8')
  assert.match(mainSource, /presentationUnit/)
  assert.match(mainSource, /metric\??\.unit/)
  assert.match(mainSource, /metric\??\.validity/)
  assert.match(mainSource, /metric\??\.provenance/)
  assert.match(mainSource, /snapshot\??\.provenance/)
  assert.match(mainSource, /Registry metadata/)
})

test('current overview metrics mark absent or unavailable mappings as unavailable without overriding global precedence', () => {
  const mainSource = readFileSync(resolve(sourceRoot, 'main.tsx'), 'utf8')
  assert.match(mainSource, /const globalStatus = getOverviewStatus\(snapshot, runtimeStatus\)/)
  assert.match(mainSource, /const metricUnavailable = metric === undefined \|\| metric\.status === 'unavailable'/)
  assert.match(mainSource, /globalStatus === 'current' && metricUnavailable \? 'unavailable' : globalStatus/)
})

test('overview detail copy does not borrow global events for unavailable metrics', () => {
  const mainSource = readFileSync(resolve(sourceRoot, 'main.tsx'), 'utf8')
  assert.match(mainSource, /Příčina není poskytnuta projekcí\./)
  assert.match(mainSource, /Další dopad není poskytnut projekcí\./)
  assert.match(mainSource, /definition\.id === 'finance\.treasury' && event\?\.type === 'adjust-treasury'/)
  assert.match(mainSource, /definition\.id === 'finance\.public-debt' && event\?\.type === 'record-fiscal-period'/)
})

test('overview detail causes use localized truthful event copy', () => {
  const mainSource = readFileSync(resolve(sourceRoot, 'main.tsx'), 'utf8')
  assert.match(mainSource, /Projekce uvádí úpravu pokladny\./)
  assert.match(mainSource, /Projekce uvádí uzavření fiskálního období\./)
  assert.doesNotMatch(mainSource, /\{relevantEvent\?\.type\}/)
})

test('overview detail summary has a 44px touch target', () => {
  const stylesSource = readFileSync(resolve(sourceRoot, 'styles.css'), 'utf8')
  assert.match(stylesSource, /\.overview-kpi-detail summary\s*\{[^}]*display:\s*flex/)
  assert.match(stylesSource, /\.overview-kpi-detail summary\s*\{[^}]*align-items:\s*center/)
  assert.match(stylesSource, /\.overview-kpi-detail summary\s*\{[^}]*min-height:\s*44px/)
  assert.match(stylesSource, /\.overview-kpi-detail summary\s*\{[^}]*padding:\s*[^;}]+/)
})

test('game shell exposes a mount point and Czech mobile viewport contract', () => {
  const indexPath = resolve(appRoot, 'index.html')
  assert.equal(existsSync(indexPath), true, 'apps/game/index.html must exist')

  const index = readFileSync(indexPath, 'utf8')
  assert.match(index, /<html lang="cs">/)
  assert.match(index, /<meta name="viewport" content="width=device-width, initial-scale=1\.0"/)
  assert.match(index, /<div id="root"><\/div>/)
  assert.match(index, /<script type="module" src="\/src\/main\.tsx"><\/script>/)
  const mainSource = readFileSync(resolve(sourceRoot, 'main.tsx'), 'utf8')
  assert.match(mainSource, /import ['"]\.\/styles\.css['"]/)
})

test('command-center shell exposes semantic navigation, utility status, and mobile drawer contracts', () => {
  const mainSource = readFileSync(resolve(sourceRoot, 'main.tsx'), 'utf8')
  const stylesSource = readFileSync(resolve(sourceRoot, 'styles.css'), 'utf8')
  for (const label of ['Přehled', 'Agenda', 'Stát', 'Politika', 'Média a veřejnost', 'Více']) assert.match(mainSource, new RegExp(label))
  assert.match(mainSource, /<nav id="main-navigation"[^>]*aria-label="Hlavní navigace"/)
  assert.match(mainSource, /<main className="app-content"/)
  assert.match(mainSource, /<footer className="app-footer"/)
  assert.match(mainSource, /aria-expanded=\{menuOpen\}/)
  assert.match(mainSource, /aria-controls="main-navigation"/)
  assert.match(mainSource, /event.key === 'Escape'/)
  assert.match(mainSource, /menuButtonRef\.current\?\.focus\(\)/)
  assert.match(mainSource, /NEDOSTUPNÉ/)
  assert.match(stylesSource, /backdrop-filter: blur/)
  assert.match(stylesSource, /@media \(prefers-reduced-motion: reduce\)/)
  assert.match(stylesSource, /animation:\s*none\s*!important/)
  assert.match(stylesSource, /transition:\s*none\s*!important/)
  assert.match(stylesSource, /@media \(forced-colors: active\)/)
  assert.match(stylesSource, /min-height: 2\.75rem/)
})

test('command-center keeps desktop Menu hidden and gates Agenda transition on worker success', () => {
  const mainSource = readFileSync(resolve(sourceRoot, 'main.tsx'), 'utf8')
  const stylesSource = readFileSync(resolve(sourceRoot, 'styles.css'), 'utf8')
  assert.match(stylesSource, /\.button\.menu-toggle\s*\{[^}]*display:\s*none/)
  assert.match(stylesSource, /@media \(max-width: 47\.99rem\)[\s\S]*\.button\.menu-toggle\s*\{\s*display:\s*inline-flex/)
  assert.match(mainSource, /if \(id === 'agenda' && state\.phase === 'briefing'\)/)
  assert.match(mainSource, /void workerRuntime\.openAgenda\(\)\.then\(\(opened\) => \{[\s\S]*if \(!opened\) return[\s\S]*dispatch\(\{ type: 'start-briefing' \}\)[\s\S]*setActiveNavigation\('agenda'\)/)
  assert.match(mainSource, /const \[activeNavigation, setActiveNavigation\] = useState<NavigationId>\('overview'\)/)
  assert.doesNotMatch(mainSource, /available: false/)
})

test('command-center navigation follows hydrated and reset game phases', () => {
  const mainSource = readFileSync(resolve(sourceRoot, 'main.tsx'), 'utf8')
  for (const label of ['Agenda', 'Koalice', 'Legislativa', 'Zavedení', 'Média a průzkumy', 'Volby', 'Výsledek']) assert.match(mainSource, new RegExp(label))
  assert.match(mainSource, /PHASE_LABELS\[state\.phase\]/)
  assert.match(mainSource, /setActiveNavigation\(state\.phase === 'briefing' \? 'overview' : 'agenda'\)/)
})

test('main landmark is named by the active command-center navigation', () => {
  const mainSource = readFileSync(resolve(sourceRoot, 'main.tsx'), 'utf8')
  assert.match(mainSource, /function getCurrentViewLabel\(navigation: NavigationId, phase: GameState\['phase'\]\): string \{[\s\S]*if \(navigation === 'agenda'\) return PHASE_LABELS\[phase\][\s\S]*NAV_ITEMS\.find\(\(item\) => item\.id === navigation\)\?\.label/)
  assert.match(mainSource, /<main className="app-content" id="main-content" aria-labelledby="current-view-heading">/)
  assert.match(mainSource, /<p className="sr-only" id="current-view-heading">\{getCurrentViewLabel\(activeNavigation, state\.phase\)\}<\/p>/)
  for (const label of ['Přehled', 'Agenda', 'Stát', 'Politika', 'Média a veřejnost', 'Více']) {
    assert.match(mainSource, new RegExp(`label: '${label}'`))
  }
})

test('overview remains an enabled truthful view after briefing', () => {
  const mainSource = readFileSync(resolve(sourceRoot, 'main.tsx'), 'utf8')
  assert.match(mainSource, /activeNavigation === 'overview' && <OverviewView/)
  assert.doesNotMatch(mainSource, /if \(id === 'overview' && state\.phase !== 'briefing'\)/)
})

test('briefing overview exposes the worker-gated agenda CTA', () => {
  const mainSource = readFileSync(resolve(sourceRoot, 'main.tsx'), 'utf8')
  assert.match(mainSource, /state\.phase === 'briefing' && <button[^>]*aria-label="Otevřít agendu"[^>]*onClick=\{onContinue\}/)
  assert.match(mainSource, /<OverviewView adapter=\{adapter\} state=\{state\} onContinue=\{startBriefing\} opening=\{workerState\.status === 'dispatching'\} \/>/)
})

test('command-center completes the primary screen inventory with truthful views', () => {
  const mainSource = readFileSync(resolve(sourceRoot, 'main.tsx'), 'utf8')
  for (const view of ['OverviewView', 'StateView', 'PoliticsView', 'PublicView', 'MoreView', 'ImplementationView']) {
    assert.match(mainSource, new RegExp(`function ${view}\\(`), `${view} must be a concrete view`)
  }
  assert.match(mainSource, /unavailable|NEDOSTUPNÉ/)
  assert.match(mainSource, /pozdějším|coming later/i)
  assert.match(mainSource, /Debt|Dluh/)
  assert.match(mainSource, /GDP|HDP/)
  assert.match(mainSource, /inflation|inflace/i)
  assert.match(mainSource, /setActiveNavigation\(id\)/)
  assert.doesNotMatch(mainSource, /available: false/)
})

test('worker action errors stay visible without replacing read-only navigation', () => {
  const mainSource = readFileSync(resolve(sourceRoot, 'main.tsx'), 'utf8')
  assert.match(mainSource, /function WorkerErrorNotice\(/)
  assert.match(mainSource, /status === 'error'/)
  assert.match(mainSource, /const integrationError = loadError/)
  assert.match(mainSource, /<WorkerErrorNotice state=\{workerState\} \/>/)
  assert.match(mainSource, /activeNavigation === 'state' && <StateView/)
  assert.match(mainSource, /activeNavigation === 'politics' && <PoliticsView/)
  assert.match(mainSource, /activeNavigation === 'media' && <PublicView/)
  assert.match(mainSource, /activeNavigation === 'more' && <MoreView/)
})

test('implementation has its own delayed-impact view and typed transition', () => {
  const mainSource = readFileSync(resolve(sourceRoot, 'main.tsx'), 'utf8')
  assert.match(mainSource, /<ImplementationView/)
  assert.match(mainSource, /function ImplementationView\(\{ adapter, state, onImplement \}/)
  assert.match(mainSource, /adapter\.scenario\.timeline\.find\(\(event\) => event\.id === 'implementation'\)/)
  assert.doesNotMatch(mainSource, /15\. května 2026/)
  assert.match(mainSource, /onImplement=\{\(\) => dispatch\(\{ type: 'implement', adapter \}\)\}/)
  assert.match(mainSource, /Účinnost|účinnost/)
  assert.match(mainSource, /zpožděn|ZPOŽDĚN/)
})

test('public view exposes typed election context and truthful unavailable result state', () => {
  const mainSource = readFileSync(resolve(sourceRoot, 'main.tsx'), 'utf8')
  assert.match(mainSource, /const electionEvent = adapter\.scenario\.timeline\.find\(\(event\) => event\.id === 'election'\)/)
  assert.match(mainSource, /Kontext kampaně a voleb/)
  assert.match(mainSource, /výsledek voleb zatím není k dispozici/)
  assert.match(mainSource, /Provenance: adapter\.scenario\.timeline/)
})

test('unavailable cards use owner-specific follow-up copy', () => {
  const mainSource = readFileSync(resolve(sourceRoot, 'main.tsx'), 'utf8')
  assert.match(mainSource, /followUp\?: string/)
  assert.match(mainSource, /Čeká na další typovanou projekci\./)
  assert.match(mainSource, /Čeká na typovanou projekci K26-008\./)
  assert.match(mainSource, /Čeká na samostatnou typovanou politickou projekci\./)
})

test('mobile drawer has an explicit close path and keyboard focus containment', () => {
  const mainSource = readFileSync(resolve(sourceRoot, 'main.tsx'), 'utf8')
  assert.match(mainSource, /aria-label="Zavřít menu"/)
  assert.match(mainSource, /open && <button[\s\S]*autoFocus=\{open\}/)
  assert.match(mainSource, /className="shell-nav-backdrop"/)
  assert.match(mainSource, /role=\{open \? 'dialog' : undefined\}/)
  assert.match(mainSource, /aria-modal=\{open \? true : undefined\}/)
  assert.match(mainSource, /shellMain\.inert = mobileNavOpen/)
  assert.match(mainSource, /shellMain\.setAttribute\('aria-hidden', 'true'\)/)
  assert.match(mainSource, /shellMain\.removeAttribute\('aria-hidden'\)/)
  assert.match(mainSource, /window\.addEventListener\('keydown'/)
  assert.match(mainSource, /window\.addEventListener\('focusin'/)
  assert.match(mainSource, /const transitionDuration = Number\.parseFloat\(getComputedStyle\(nav\)\.transitionDuration\)/)
  assert.match(mainSource, /const focusTimer = window\.setTimeout\(focusFirst, transitionDuration \+ 16\)/)
  assert.match(mainSource, /window\.clearTimeout\(focusTimer\)/)
  assert.match(mainSource, /nav\.addEventListener\('transitionend'/)
  assert.match(mainSource, /nav\.removeEventListener\('transitionend'/)
  assert.match(mainSource, /event\.key (?:===|!==) 'Tab'/)
  assert.match(mainSource, /controls\.at\(-1\)/)
  assert.match(mainSource, /controls\[0\]/)
  assert.match(mainSource, /:not\(\[hidden\]\)/)
  assert.match(mainSource, /getComputedStyle\(control\)/)
  assert.match(mainSource, /style\.display !== 'none'/)
  assert.match(mainSource, /tabIndex=\{-1\}/)
  assert.match(mainSource, /aria-hidden="true"/)
})

test('mobile close only returns focus when the drawer was open', () => {
  const mainSource = readFileSync(resolve(sourceRoot, 'main.tsx'), 'utf8')
  assert.match(mainSource, /const closeMobileNav = \(\) => \{[\s\S]*const wasOpen = mobileNavOpen[\s\S]*setMobileNavOpen\(false\)[\s\S]*if \(!wasOpen\) return[\s\S]*menuButtonRef\.current\?\.focus\(\)/)
})

test('PWA update banner is inside the drawer-protected shell main', () => {
  const mainSource = readFileSync(resolve(sourceRoot, 'main.tsx'), 'utf8')
  assert.match(mainSource, /<div ref=\{shellMainRef\} className="shell-main">[\s\S]*<PwaUpdateBanner state=\{pwaUpdateState\}/)
})

test('campaign context has a distinct truthful responsive and forced-colors treatment', () => {
  const mainSource = readFileSync(resolve(sourceRoot, 'main.tsx'), 'utf8')
  const stylesSource = readFileSync(resolve(sourceRoot, 'styles.css'), 'utf8')
  assert.match(mainSource, /className="campaign-card"[^>]*aria-label="Kontext kampaně a voleb"/)
  assert.match(mainSource, /Typovaný termín|Typovaná volební projekce/)
  assert.match(stylesSource, /\.campaign-card\s*\{[^}]*border-left/)
  assert.match(stylesSource, /@media \(max-width: 34rem\)[\s\S]*\.campaign-card/)
  assert.match(stylesSource, /@media \(forced-colors: active\)[\s\S]*\.campaign-card/)
})

test('narrow command-center surfaces wrap without page overflow', () => {
  const stylesSource = readFileSync(resolve(sourceRoot, 'styles.css'), 'utf8')
  assert.match(stylesSource, /\.app-shell\s*\{[^}]*overflow-wrap:\s*anywhere/)
  assert.match(stylesSource, /\.pwa-update-banner\s+\.(?:button|pwa-update-banner)/)
  assert.match(stylesSource, /@media \(max-width: 34rem\)[\s\S]*\.pwa-update-banner[\s\S]*flex-direction:\s*column/)
  assert.match(stylesSource, /@media \(max-width: 34rem\)[\s\S]*\.results-row[\s\S]*grid-template-columns/)
  assert.match(stylesSource, /\.utility-date, \.utility-status[\s\S]*overflow-wrap:\s*anywhere/)
})

test('runtime coalesces concurrent agenda requests and permits a later request', async () => {
  const requests: Array<{ readonly requestId: string; readonly sequence: number }> = []
  const listeners = new Set<(message: unknown) => void>()
  const pending: Array<() => void> = []
  const transport = {
    postMessage(message: { readonly requestId: string; readonly sequence: number }) {
      requests.push(message)
      pending.push(() => {
        for (const listener of listeners) listener({
          protocolVersion: 1,
          kind: 'ViewModelEnvelope',
          requestId: message.requestId,
          sequence: message.sequence,
          stateHash: `fnv1a64:${message.sequence}`,
          viewModel: {
            date: message.sequence === 1 ? '2026-04-02' : '2026-04-03',
            dayIndex: message.sequence,
            month: 4,
            year: 2026,
            paused: false,
            treasury: 0,
          },
          projection: {
            sequence: message.sequence,
            tick: message.sequence,
            dayIndex: message.sequence,
            stateHash: `fnv1a64:${message.sequence}`,
            date: message.sequence === 1 ? '2026-04-02' : '2026-04-03',
            kpis: { treasury: 0 },
            deltas: { treasury: 0 },
            changedDomains: [],
            uncertainty: 'known',
            provenance: 'simulated',
          },
        })
      })
    },
    subscribe(listener: (message: unknown) => void) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
  }
  const runtime = createWorkerBackedRuntime({ transport })
  const first = runtime.openAgenda()
  const second = runtime.openAgenda()
  assert.equal(first, second)
  assert.equal(requests.length, 1)
  pending.shift()?.()
  assert.equal(await first, true)
  assert.equal(await second, true)
  const firstSnapshot = runtime.getState()
  assert.equal(firstSnapshot.status, 'ready')
  if (firstSnapshot.status === 'ready') assert.equal(firstSnapshot.date, '2026-04-02')
  const later = runtime.openAgenda()
  assert.equal(requests.length, 2)
  pending.shift()?.()
  assert.equal(await later, true)
  const laterSnapshot = runtime.getState()
  assert.equal(laterSnapshot.status, 'ready')
  if (laterSnapshot.status === 'ready') assert.equal(laterSnapshot.date, '2026-04-03')
  runtime.close()
})

test('small secondary copy uses the verified faint token without disabled opacity loss', () => {
  const stylesSource = readFileSync(resolve(sourceRoot, 'styles.css'), 'utf8')
  assert.match(stylesSource, /--faint:\s*#7f8b87/)
  assert.doesNotMatch(stylesSource, /\.nav-item:disabled[^}]*opacity:/)
})

test('browser PWA shell exposes manifest, service worker, and safe registration boundary', () => {
  const index = readFileSync(resolve(appRoot, 'index.html'), 'utf8')
  assert.match(index, /<link rel="manifest" href="\.\/manifest\.webmanifest"\s*\/>/)

  const manifestPath = resolve(appRoot, 'public', 'manifest.webmanifest')
  assert.equal(existsSync(manifestPath), true, 'apps/game/public/manifest.webmanifest must exist')
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8')) as {
    readonly id: string
    readonly start_url: string
    readonly scope: string
    readonly display: string
    readonly icons: readonly { readonly src: string; readonly sizes: string }[]
  }
  assert.equal(manifest.id, 'com.koryto26.game')
  assert.equal(manifest.start_url, './')
  assert.equal(manifest.scope, './')
  assert.equal(manifest.display, 'standalone')
  assert.deepEqual(manifest.icons.map((icon) => icon.sizes), ['192x192', '512x512'])

  const serviceWorkerPath = resolve(appRoot, 'public', 'sw.js')
  assert.equal(existsSync(serviceWorkerPath), true, 'apps/game/public/sw.js must exist')
  const serviceWorker = readFileSync(serviceWorkerPath, 'utf8')
  assert.match(serviceWorker, /koryto26-app-shell-v1/)
  assert.match(serviceWorker, /addEventListener\(['"]install['"],/)
  assert.match(serviceWorker, /addEventListener\(['"]fetch['"],/)
  assert.match(serviceWorker, /activate-after-save/)
  assert.match(serviceWorker, /skipWaiting\s*\(/, 'updates activate only after explicit save confirmation')

  const mainSource = readFileSync(resolve(sourceRoot, 'main.tsx'), 'utf8')
  assert.match(mainSource, /registerPwaServiceWorker/)
  assert.match(mainSource, /createPwaUpdateController/)
  assert.match(mainSource, /createSaveForUpdate/)
  assert.match(mainSource, /Uložit a aktualizovat/)
  assert.match(mainSource, /registration === null\) \{[\s\S]*setPwaUpdateState\(\{ status: 'error'/)
})

test('real user actions traverse briefing → agenda → coalition → legislation → implementation → media → election', () => {
  const adapter = createVerticalSliceAdapter()
  let state = createInitialGameState()

  state = gameReducer(state, { type: 'start-briefing' })
  assert.equal(state.phase, 'agenda')
  state = gameReducer(state, { type: 'select-decision', decisionId: adapter.scenario.decision.options[0]!.id })
  assert.equal(state.phase, 'coalition')
  state = gameReducer(state, { type: 'negotiate', adapter })
  assert.equal(state.phase, 'legislation')
  assert.equal(state.coalition?.supportSeats, 110)
  state = gameReducer(state, { type: 'enact', adapter })
  assert.equal(state.phase, 'implementation')
  assert.equal(state.legislation?.events.at(-1)?.phase, 'enacted')
  state = gameReducer(state, { type: 'implement', adapter })
  assert.equal(state.phase, 'media')
  assert.equal(state.implementation?.date, '2026-05-15')
  state = gameReducer(state, { type: 'publish-media' })
  assert.equal(state.phase, 'election')
  state = gameReducer(state, { type: 'run-election', adapter })
  assert.equal(state.phase, 'complete')
  assert.equal(state.election?.seats, 20)
  assert.deepEqual(state.actions, [
    'briefing:open',
    'decision:targeted-cuts',
    'coalition:accepted',
    'legislation:enacted',
    'implementation:scheduled',
    'media:published',
    'election:resolved',
  ])
})

test('worker-backed agenda action advances through app-integration before UI can open agenda', async () => {
  const transport = createEngineWorkerTransport({
    seed: 260426,
    initialDate: '2026-04-01',
    issuedAt: '2026-08-13T00:00:00.000Z',
  })
  const runtime = createWorkerBackedRuntime({ transport })

  assert.equal(await runtime.openAgenda(), true)
  const request = runtime.receivedRequests()[0] as { readonly command: { readonly type: string; readonly payload: Record<string, unknown> } }
  assert.equal(request.command.type, 'advance')
  assert.deepEqual(request.command.payload, { unit: 'day', amount: 1 })

  const snapshot = runtime.getState()
  assert.equal(snapshot.status, 'ready')
  if (snapshot.status === 'ready') {
    assert.equal(snapshot.date, '2026-04-02')
    assert.match(snapshot.stateHash, /^fnv1a64:/)
    assert.equal('seed' in snapshot, false)
    assert.equal('treasury' in snapshot, false)
  }
  runtime.close()
})

test('worker error remains explicit and never opens agenda through a fallback', async () => {
  const listeners = new Set<(message: unknown) => void>()
  const requests: unknown[] = []
  const transport = {
    postMessage(message: { readonly requestId: string; readonly sequence: number }) {
      requests.push(message)
      const response = createErrorEnvelope({
        requestId: message.requestId,
        sequence: message.sequence,
        error: { code: 'WORKER_UNAVAILABLE', message: 'Worker odmítl posun agendy.' },
      })
      for (const listener of listeners) listener(response)
    },
    subscribe(listener: (message: unknown) => void) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
  }
  const runtime = createWorkerBackedRuntime({ transport })

  assert.equal(await runtime.openAgenda(), false)
  assert.equal(requests.length, 1)
  const snapshot = runtime.getState()
  assert.equal(snapshot.status, 'error')
  if (snapshot.status === 'error') {
    assert.equal(snapshot.code, 'REMOTE_ERROR')
    assert.match(snapshot.message, /odmítl posun/i)
  }
  runtime.close()
})

test('error and empty paths remain explicit instead of silently falling back', () => {
  const adapter = createVerticalSliceAdapter()
  let state = createInitialGameState()
  state = gameReducer(state, { type: 'start-briefing' })
  state = gameReducer(state, { type: 'select-decision', decisionId: 'decision-budget-2026' })
  state = gameReducer(state, { type: 'toggle-party', partyId: 'civic' })
  state = gameReducer(state, { type: 'negotiate', adapter })
  assert.equal(state.status, 'error')
  assert.match(state.error ?? '', /alespoň dvě/i)

  const mainSource = readFileSync(resolve(sourceRoot, 'main.tsx'), 'utf8')
  const runtimeSource = readFileSync(resolve(sourceRoot, 'worker-runtime.ts'), 'utf8')
  assert.match(mainSource, /createWorkerBackedRuntime/)
  assert.match(mainSource, /onContinue=\{startBriefing\}/)
  assert.match(runtimeSource, /createEngineWorkerTransport/)
  assert.match(runtimeSource, /createApplicationIntegration/)
  assert.match(runtimeSource, /advance-requested/)
  assert.doesNotMatch(runtimeSource, /setTimeout/)
  assert.match(mainSource, /function LoadingState\(\)/)
  assert.match(mainSource, /aria-busy="true"/)
  assert.match(mainSource, /function ErrorState\(/)
  assert.match(mainSource, /role="alert"/)
  assert.match(mainSource, /function EmptyState\(/)
  assert.match(mainSource, /role="status"/)
})

test('deterministic replay marker is stable for the same action log and changes for a new action', () => {
  const first = replayMarker(260426, ['briefing:open', 'decision:targeted-cuts'])
  const second = replayMarker(260426, ['briefing:open', 'decision:targeted-cuts'])
  const different = replayMarker(260426, ['briefing:open', 'decision:broad-tax'])
  assert.equal(first, second)
  assert.notEqual(first, different)
  assert.match(first, /^MVP-[0-9A-F]{8}$/)
})

test('interactive controls have accessible labels and deterministic integration is documented', () => {
  const mainSource = readFileSync(resolve(sourceRoot, 'main.tsx'), 'utf8')
  const adapterSource = readFileSync(resolve(sourceRoot, 'integration-adapter.ts'), 'utf8')
  assert.match(mainSource, /aria-label={`Přizvat stranu \$\{party\.name\}`}/)
  assert.match(mainSource, /aria-label="Klíčové ukazatele briefingu"/)
  assert.match(mainSource, /aria-label="Výsledky voleb"/)
  assert.match(adapterSource, /OPEN boundary/)
  assert.match(adapterSource, /createScheduler/)
})

test('legislation preview stays explicit until the real pipeline is enacted', () => {
  const mainSource = readFileSync(resolve(sourceRoot, 'main.tsx'), 'utf8')
  assert.match(mainSource, /status-pill">\{state\.legislation \? 'ENACTED' : 'NÁVRH'\}/)
  assert.match(mainSource, /Pipeline čeká na potvrzení návrhu\./)
  assert.doesNotMatch(mainSource, /\{ label: 'drafted', phase: 'draft', rulePackId: 'ordinary-default' \}/)
  assert.doesNotMatch(mainSource, /budget\.deficit \?\? 28_000_000/)
})

test('command-center navigation has concrete views and explicit unavailable KPI states', () => {
  const mainSource = readFileSync(resolve(sourceRoot, 'main.tsx'), 'utf8')
  for (const label of ['Přehled', 'Agenda', 'Stát', 'Politika', 'Média a veřejnost', 'Více']) {
    assert.match(mainSource, new RegExp(label))
  }
  assert.match(mainSource, /function Overview\(/)
  assert.match(mainSource, /function StateView\(/)
  assert.match(mainSource, /function PoliticsView\(/)
  assert.match(mainSource, /function MoreView\(/)
  assert.match(mainSource, /function ImplementationView\(/)
  assert.match(mainSource, /NEDOSTUPNÉ|NEDOSTUPNÁ/)
  assert.match(mainSource, /Čeká na typovanou projekci K26-008/)
  assert.match(mainSource, /activeNavigation/)
})
