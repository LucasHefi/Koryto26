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
const { createInitialGameState, createRestartPlan, createSyntheticElectionRows, gameReducer, persistedActionSequence, preflightImportedSave, replayMarker, shouldShowScenarioFacts } = await import('./game-model.ts')
const { encodeSave } = await import('../../../packages/save-io/src/index.ts')

function saveBytes(actions: readonly string[]) {
  return encodeSave({
    format: 'koryto-save',
    formatVersion: 1,
    payload: {
      kind: 'GameState',
      schemaVersion: 1,
      state: { actions },
    },
  })
}

test('default scenario is anchored to the founding of the Czech Republic and Havel taking office', () => {
  const scenario = createVerticalSliceAdapter().scenario
  assert.equal(scenario.stateFoundedDate, '1993-01-01')
  assert.equal(scenario.startDate, '1993-02-02')
  assert.equal(scenario.president, 'Václav Havel')
  assert.equal(scenario.historicalPacks[1]?.packId, 'cz-macro-1993-v1')
  assert.equal(scenario.historicalPacks[2]?.packId, 'cz-events-1993-v1')
  assert.equal(scenario.historicalGovernmentMembers.length, 19)
  assert.equal(scenario.historicalGovernmentMembers[0]?.name, 'Václav Klaus')
  assert.equal(scenario.historicalElectionParties.length, 8)
  assert.equal(scenario.historicalElectionParties[0]?.name, 'ODS-KDS')
  assert.equal(scenario.historicalArchiveTopics.length, 14)
  assert.equal(scenario.historicalInternationalEvents.length, 3)
  assert.deepEqual(scenario.historicalInternationalEvents.map((event) => event.date), ['1993-01-01', '1993-01-19', '1993-06-30'])
  assert.equal(scenario.historicalFinancialEvents.length, 2)
  assert.equal(scenario.historicalFinancialEvents.find((event) => event.eventType === 'currency-separation')?.date, '1993-02-08')
  assert.equal(scenario.historicalExchangeRates.length, 12)
  assert.equal(scenario.historicalExchangeRates[0]?.value, 17.89)
  assert.equal(scenario.historicalExchangeRates.at(-1)?.value, 17.407)
  assert.equal(scenario.historicalQuarterlyExchangeRates.length, 4)
  assert.deepEqual(scenario.historicalQuarterlyExchangeRates.map((rate) => rate.period), ['1993-Q1', '1993-Q2', '1993-Q3', '1993-Q4'])
})

test('import preflight rejects unsupported synthetic actions before runtime import', () => {
  assert.throws(() => preflightImportedSave(saveBytes(['briefing:open', 'synthetic-unsupported-action'])), /nepodporovanou syntetickou akci.*synthetic-unsupported-action/)
  assert.doesNotThrow(() => preflightImportedSave(saveBytes(['briefing:open', 'coalition:accepted', 'synthetic-open-agenda'])))
  const mainSource = readFileSync(resolve(sourceRoot, 'main.tsx'), 'utf8')
  assert.match(mainSource, /preflightImportedSave\(bytes\)[\s\S]*return runtime\.import\(bytes\)/)
})

test('legacy presentation markers recover through the trusted worker sequence', async () => {
  const legacyActions = [
    'briefing:open', 'decision:targeted-cuts', 'party:reform:join', 'party:civic:leave',
    'coalition:accepted', 'legislation:enacted', 'implementation:scheduled',
    'media:published', 'election:resolved',
  ] as const
  const mapped = legacyActions.flatMap((action) => persistedActionSequence(action))
  assert.equal(mapped.length, 12)
  assert.equal(persistedActionSequence('party:reform:join').length, 0)

  const runtime = createWorkerBackedRuntime({ transport: createEngineWorkerTransport({ seed: 260426, initialDate: '2026-04-01', issuedAt: '2026-08-13T00:00:00.000Z' }) })
  for (const action of mapped) assert.equal(await runtime.dispatchAction(action), true)
  assert.equal(runtime.getProjection()?.synthetic?.phase, 'complete')
  runtime.close()
})

test('coalition presentation does not locally aggregate selected seats', () => {
  const mainSource = readFileSync(resolve(sourceRoot, 'main.tsx'), 'utf8')
  const coalitionSource = mainSource.slice(mainSource.indexOf('function Coalition'), mainSource.indexOf('function Legislation'))
  assert.doesNotMatch(coalitionSource, /selectedPartyIds[\s\S]*\.filter\(|\.reduce\(/)
  assert.match(coalitionSource, /Nedostupné.*mandátů u stolu/)
})

test('synthetic election presentation keeps vote share and seat-count units distinct', () => {
  const rows = createSyntheticElectionRows({ votes: [42, 35, 23], seats: [84, 70, 46], winner: 'player', reason: 'player plurality' })
  assert.deepEqual(rows, [
    { party: 'Občanská obnova', voteShare: 42, seats: 84 },
    { party: 'Městská dohoda', voteShare: 35, seats: 70 },
    { party: 'Regiony spolu', voteShare: 23, seats: 46 },
  ])
  assert.equal(typeof rows[0]?.seats, 'number')
  const mainSource = readFileSync(resolve(sourceRoot, 'main.tsx'), 'utf8')
  const electionSource = mainSource.slice(mainSource.indexOf('function Election'), mainSource.indexOf('export function GameApp'))
  assert.match(electionSource, /row\.voteShare\}%/)
  assert.match(electionSource, /<b>\{row\.seats\}<\/b>/)
  assert.doesNotMatch(electionSource, /row\.seats\}%/)
})

test('scenario briefing facts disappear once a Worker projection is authoritative', () => {
  assert.equal(shouldShowScenarioFacts(false), true)
  assert.equal(shouldShowScenarioFacts(true), false)
  const mainSource = readFileSync(resolve(sourceRoot, 'main.tsx'), 'utf8')
  assert.match(mainSource, /shouldShowScenarioFacts\(projectionAvailable\)/)
  assert.match(mainSource, /projectionAvailable=\{projection !== undefined\}/)
})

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

test('projection overview remains available on Přehled after agenda transition and preserves pending or stale snapshots', () => {
  const mainSource = readFileSync(resolve(sourceRoot, 'main.tsx'), 'utf8')
  const stylesSource = readFileSync(resolve(sourceRoot, 'styles.css'), 'utf8')
  assert.match(mainSource, /activeNavigation === 'overview' && \(state\.phase === 'briefing' \|\| projection !== undefined\)/)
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
  assert.match(stylesSource, /\.overview-kpi-detail\s*>?\s*summary\s*\{[^}]*display:\s*flex/)
  assert.match(stylesSource, /\.overview-kpi-detail\s*>?\s*summary\s*\{[^}]*align-items:\s*center/)
  assert.match(stylesSource, /\.overview-kpi-detail\s*>?\s*summary\s*\{[^}]*min-height:\s*(?:44px|2\.75rem)/)
})

test('compact shell avoids fixed viewport overflow and keeps utility actions touch sized', () => {
  const stylesSource = readFileSync(resolve(sourceRoot, 'styles.css'), 'utf8')
  assert.match(stylesSource, /html\s*\{[^}]*min-width:\s*0/)
  assert.match(stylesSource, /body\s*\{[^}]*min-width:\s*0/)
  assert.doesNotMatch(stylesSource, /(?:html|body)\s*\{[^}]*min-width:\s*320px/)
  assert.match(stylesSource, /\.button\s*\{[^}]*min-height:\s*2\.75rem/)
  assert.match(stylesSource, /\.pwa-update-banner \.button\s*\{[^}]*flex:\s*0 0 auto/)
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
  assert.match(stylesSource, /--surface:\s*#0d1621/)
  assert.match(stylesSource, /@media \(prefers-reduced-motion: reduce\)/)
  assert.match(stylesSource, /animation:\s*none\s*!important/)
  assert.match(stylesSource, /transition:\s*none\s*!important/)
  assert.match(stylesSource, /@media \(forced-colors: active\)/)
  assert.match(stylesSource, /min-height: 2\.75rem/)
})

test('command-center keeps desktop Menu hidden and gates Agenda transition on worker success', () => {
  const mainSource = readFileSync(resolve(sourceRoot, 'main.tsx'), 'utf8')
  const stylesSource = readFileSync(resolve(sourceRoot, 'styles.css'), 'utf8')
  assert.match(stylesSource, /\.button\.menu-toggle(?:, \.game-mobile-nav)?\s*\{[^}]*display:\s*none/)
  assert.match(stylesSource, /@media \(max-width: 47\.99rem\)[\s\S]*\.button\.menu-toggle\s*\{\s*display:\s*inline-flex/)
  assert.match(mainSource, /if \(id === 'agenda' && state\.phase === 'briefing'\)/)
  const openAgendaSource = mainSource.slice(mainSource.indexOf('const openAgenda'), mainSource.indexOf('const startBriefing'))
  assert.match(openAgendaSource, /createTrustedAction\('campaign-action', 'start', mode\)/)
  assert.match(openAgendaSource, /dispatchSynthetic\(\[action\]\)\.then\(\(opened\) => \{/)
  assert.match(openAgendaSource, /if \(opened\) setActiveNavigation\('agenda'\)/)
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
  assert.match(mainSource, /onClick=\{state\.phase === 'briefing' \? onContinue : \(\) => onNavigate\('agenda'\)\}/)
  assert.match(mainSource, /disabled=\{opening \|\| blocked\}/)
  assert.match(mainSource, /<OverviewView[^>]*onContinue=\{startBriefing\}[^>]*opening=\{workerState\.status === 'dispatching'\}[^>]*blocked=\{gameplayBlocked\}/)
  const commandCenterPosition = mainSource.indexOf("activeNavigation === 'overview' && <OverviewView")
  const kpiPosition = mainSource.indexOf("activeNavigation === 'overview' && (state.phase === 'briefing'")
  const saveControlsPosition = mainSource.lastIndexOf('<SaveControls')
  assert.ok(commandCenterPosition >= 0 && commandCenterPosition < kpiPosition, 'the command center must own the KPI rail')
  assert.ok(saveControlsPosition > commandCenterPosition, 'save controls must not push the primary action below the fold')
  assert.doesNotMatch(mainSource, /Compatibility contract/)
})

test('restart persists through the new generation runtime without a detached save on the closing runtime', () => {
  const mainSource = readFileSync(resolve(sourceRoot, 'main.tsx'), 'utf8')
  const loadEffect = mainSource.slice(mainSource.indexOf('void runtime.load()'), mainSource.indexOf('const persistState'))
  const resetHandler = mainSource.slice(mainSource.indexOf('const reset = () =>'), mainSource.indexOf('const dispatchSynthetic'))
  assert.match(loadEffect, /then\(async \(saved\) =>/)
  assert.match(loadEffect, /await runtime\.save\(createInitialGameState\(\)\)/)
  assert.doesNotMatch(loadEffect, /void runtime\.save\(/)
  assert.doesNotMatch(resetHandler, /saveRuntime(?:Ref)?|\.save\(/)
})

test('playable controls dispatch trusted synthetic actions through the runtime', () => {
  const mainSource = readFileSync(resolve(sourceRoot, 'main.tsx'), 'utf8')
  const dispatchSource = mainSource.slice(mainSource.indexOf('const dispatchSynthetic'), mainSource.indexOf('const openAgenda'))
  assert.match(mainSource, /createTrustedAction\('synthetic-open-agenda'\)/)
  assert.match(dispatchSource, /runtime\.dispatchAction\(action\)/)
  assert.match(mainSource, /synthetic-publish-poll/)
})

test('election phase names the result action truthfully', () => {
  const mainSource = readFileSync(resolve(sourceRoot, 'main.tsx'), 'utf8')
  assert.match(mainSource, /state\.phase === 'election' \? 'Vyhlásit volební výsledek' : 'Odeslat zprávu do voleb'/)
})

test('hydration replays the persisted synthetic action log without mutating the save state', () => {
  const mainSource = readFileSync(resolve(sourceRoot, 'main.tsx'), 'utf8')
  assert.match(mainSource, /replayPersistedSyntheticActions\(/)
  assert.match(mainSource, /createTrustedAction\('synthetic-make-offer', 'offer-budget', 'government', 'budget stability'\)/)
  assert.match(mainSource, /createTrustedAction\('synthetic-respond-offer', 'accepted'\)/)
  assert.match(mainSource, /createTrustedAction\('synthetic-propose-legislation', 'legislation-2026-stability', 'Balíček rozpočtové stability'\)/)
  assert.match(mainSource, /createTrustedAction\('synthetic-publish-media', 'media-2026-stability', 'Vláda získala podporu pro stabilizační balíček'\)/)
  assert.match(mainSource, /createTrustedAction\('synthetic-publish-poll', 'poll-2026-may', 'reform', 38, 2\.8\)/)
  assert.match(mainSource, /createTrustedAction\('synthetic-resolve-election', 42, 35, 23\)/)
  const replaySource = readFileSync(resolve(sourceRoot, 'game-replay.ts'), 'utf8')
  assert.match(replaySource, /saved\.actions\.flatMap\(persistedActionSequence\)/)
  assert.doesNotMatch(replaySource, /gameReducer|dispatch\(/)
})

test('hydration replay gates controls and exposes an explicit reconciliation error', () => {
  const mainSource = readFileSync(resolve(sourceRoot, 'main.tsx'), 'utf8')
  assert.match(mainSource, /replay.*(error|chyba)/i)
  assert.match(mainSource, /replay.*(in progress|probíhá|busy)/i)
  assert.match(readFileSync(resolve(sourceRoot, 'game-replay.ts'), 'utf8'), /Uložená fáze neodpovídá obnovenému Workeru/)
  assert.match(mainSource, /const gameplayBlocked = recoveryStatus !== 'ready'/)
  assert.match(mainSource, /disabled=\{[^}]*blocked[^}]*\}/)
})

test('implementation gates the worker transition on seven synthetic days', () => {
  const mainSource = readFileSync(resolve(sourceRoot, 'main.tsx'), 'utf8')
  assert.match(mainSource, /onImplement=\{\(\) => void dispatchSynthetic\(\[createTrustedAction\('synthetic-advance-time', 7\), createTrustedAction\('synthetic-implement'\)\]\)\}/)
})

test('restart plan resets UI and worker lifecycle, then accepts a fresh agenda action', async () => {
  const firstRuntime = createWorkerBackedRuntime({ transport: createEngineWorkerTransport({ seed: 260426, initialDate: '2026-04-01', issuedAt: '2026-08-13T00:00:00.000Z' }) })
  assert.equal(await firstRuntime.dispatchAction((await import('../../../packages/app-integration/src/index.ts')).createTrustedAction('synthetic-open-agenda')), true)
  assert.equal(firstRuntime.getProjection()?.synthetic?.phase, 'agenda')
  firstRuntime.close()

  const restart = createRestartPlan(12)
  assert.deepEqual(restart.uiState, createInitialGameState())
  assert.equal(restart.runtimeGeneration, 13)
  assert.equal(restart.suppressHydration, true)

  const secondRuntime = createWorkerBackedRuntime({ transport: createEngineWorkerTransport({ seed: 260426, initialDate: '2026-04-01', issuedAt: '2026-08-13T00:00:00.000Z' }) })
  assert.equal(await secondRuntime.dispatchAction((await import('../../../packages/app-integration/src/index.ts')).createTrustedAction('synthetic-open-agenda')), true)
  assert.equal(secondRuntime.getProjection()?.sequence, 1)
  assert.equal(secondRuntime.getProjection()?.synthetic?.phase, 'agenda')
  secondRuntime.close()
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
  assert.match(mainSource, /function ImplementationView\(\{ adapter, state, onImplement, blocked \}/)
  assert.match(mainSource, /adapter\.scenario\.timeline\.find\(\(event\) => event\.id === 'implementation'\)/)
  assert.doesNotMatch(mainSource, /15\. května 2026/)
  assert.match(mainSource, /onImplement=\{\(\) => void dispatchSynthetic\(\[createTrustedAction\('synthetic-advance-time', 7\), createTrustedAction\('synthetic-implement'\)\]\)\}/)
  assert.match(mainSource, /Účinnost|účinnost/)
  assert.match(mainSource, /zpožděn|ZPOŽDĚN/)
})

test('public view exposes typed election context and truthful unavailable result state', () => {
  const mainSource = readFileSync(resolve(sourceRoot, 'main.tsx'), 'utf8')
  assert.match(mainSource, /const electionEvent = adapter\.scenario\.timeline\.find\(\(event\) => event\.id === 'election'\)/)
  assert.match(mainSource, /Kontext kampaně a voleb/)
  assert.match(mainSource, /výsledek voleb zatím není k dispozici/)
  assert.match(mainSource, /Původ dat: <code>adapter\.scenario\.timeline<\/code>/)
})

test('unavailable cards use owner-specific follow-up copy', () => {
  const mainSource = readFileSync(resolve(sourceRoot, 'main.tsx'), 'utf8')
  assert.match(mainSource, /followUp\?: string/)
  assert.match(mainSource, /Čeká na další typovanou projekci\./)
  assert.match(mainSource, /Tento údaj zatím není součástí dostupných herních dat\./)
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
  assert.match(stylesSource, /@media \(max-width: 47\.99rem\)[\s\S]*\.results-row[\s\S]*grid-template-columns/)
  assert.match(stylesSource, /\.app-shell\s*\{[^}]*overflow-wrap:\s*anywhere/)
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
  assert.match(stylesSource, /--faint:\s*#8da0b5/)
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
  assert.equal(state.implementation?.date, '1993-03-18')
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
  assert.match(mainSource, /Čeká na data/)
  assert.match(mainSource, /activeNavigation/)
})

test('user-facing metadata and privacy boundary are Czech and explicit', () => {
  const mainSource = readFileSync(resolve(sourceRoot, 'main.tsx'), 'utf8')
  const htmlSource = readFileSync(resolve(appRoot, 'index.html'), 'utf8')
  assert.match(htmlSource, /lang="cs"/)
  assert.match(htmlSource, /Koryto26 — Kormidlo republiky/)
  assert.match(htmlSource, /lokální offline politická simulace/)
  for (const disclosure of ['Bez účtu', 'Bez telemetrie a analytiky', 'Exportovaný soubor obsahuje', 'Produkční právní a licenční schválení není deklarováno']) {
    assert.match(mainSource, new RegExp(disclosure))
  }
  assert.match(mainSource, /syntetická testovací data/)
})
