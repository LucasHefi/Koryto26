import { StrictMode, useEffect, useReducer, useRef, useState, type ReactNode, type RefObject } from 'react'
import { createRoot } from 'react-dom/client'
import { createVerticalSliceAdapter, MVP_SEED, type ElectionOutcome, type VerticalSliceAdapter } from './integration-adapter'
import { createInitialGameState, createRestartPlan, createSyntheticElectionRows, gameReducer, persistedActionSequence, preflightImportedSave, replayMarker, shouldShowScenarioFacts, type GameState } from './game-model'
import { createSaveForUpdate } from './pwa-save'
import { createPwaUpdateController, registerPwaServiceWorker, type PwaUpdateController, type PwaUpdateState } from './pwa-update'
import { createWorkerBackedRuntime, type WorkerBackedRuntime, type WorkerRuntimeState } from './worker-runtime'
import { createTrustedAction, createTrustedExpandedAction, decodeExpandedSave, runSimulation2, serializeTrustedAction, type AppAction, type SimulationReport2, type SimulationPlan2, type TrustedExpandedAction } from '../../../packages/app-integration/src/index.ts'
import { GameSaveRuntime } from './game-save'
import { ExpandedGameSaveRuntime } from './expanded-game-save.ts'
import { SAVE_RESOURCE_LIMITS } from '../../../packages/save-io/src/index.ts'
import type { ProjectionMetric, ProjectionSnapshot, SyntheticProjection } from '../../../packages/app-integration/src/projection.ts'
import { ResearchEconomyPanel, ResearchMediaPanel, ResearchPoliticsPanel } from './ResearchRegistryPanels.tsx'
import { HISTORICAL_RESEARCH_CATALOG } from './historical-catalog.ts'
import { CampaignPanel } from './CampaignPanel.tsx'
import { MandatePanel } from './MandatePanel.tsx'
import { NewGamePanel, type NewGameChoice } from './NewGamePanel.tsx'
import { replaySavedGame } from './game-replay.ts'
import { CommandIcon, GameProgress, TacticalMap } from './CommandCenter'
import { ExpandedCampaignPanel } from './ExpandedCampaignPanel.tsx'
import './styles.css'

const CZK = new Intl.NumberFormat('cs-CZ', { style: 'currency', currency: 'CZK', maximumFractionDigits: 0 })
const NUMBER = new Intl.NumberFormat('cs-CZ')

function formatDate(date: string): string {
  return new Intl.DateTimeFormat('cs-CZ', { day: 'numeric', month: 'long', year: 'numeric' }).format(new Date(`${date}T12:00:00Z`))
}

const PHASE_LABELS: Record<GameState['phase'], string> = {
  briefing: 'Briefing',
  agenda: 'Agenda',
  coalition: 'Koalice',
  legislation: 'Legislativa',
  implementation: 'Zavedení',
  media: 'Média a průzkumy',
  election: 'Volby',
  complete: 'Výsledek',
}

function PhaseLabel({ phase }: { readonly phase: GameState['phase'] }) {
  return <span className="phase-label">{PHASE_LABELS[phase]}</span>
}

function LoadingState() {
  return (
    <section className="state-card" role="status" aria-live="polite" aria-busy="true">
      <span className="state-kicker">PŘÍPRAVA SCÉNÁŘE</span>
      <h2>Načítám jednací sál…</h2>
      <p>Připravuji republiku, vaše první rozhodnutí a uložený postup.</p>
      <div className="skeleton-line" aria-hidden="true" />
      <div className="skeleton-line short" aria-hidden="true" />
    </section>
  )
}

function ErrorState({ message, onRetry }: { readonly message: string; readonly onRetry: () => void }) {
  return (
    <section className="state-card state-card-error" role="alert">
      <span className="state-kicker">HRA NENÍ PŘIPRAVENA</span>
      <h2>Scénář se nepodařilo připravit.</h2>
      <p>{message}</p>
      <button type="button" className="button button-secondary" onClick={onRetry}>Zkusit znovu</button>
    </section>
  )
}

function EmptyState({ onReset }: { readonly onReset: () => void }) {
  return (
    <section className="state-card" role="status">
      <span className="state-kicker">ŽÁDNÉ ROZHODNUTÍ</span>
      <h2>Agenda je prázdná.</h2>
      <p>Vyberte nejdřív jednu variantu, aby bylo možné otevřít koaliční jednání.</p>
      <button type="button" className="button button-secondary" onClick={onReset}>Zpět na briefing</button>
    </section>
  )
}

const OVERVIEW_KPIS = [
  { id: 'finance.treasury', label: 'Finance a hotovost', unit: 'Kč', period: 'stav k datu', validity: 'čeká na datum typed projekce', explanation: 'Hotovost státní pokladny podle poslední ověřené projekce.' },
  { id: 'finance.public-debt', label: 'Veřejný dluh', unit: 'Kč', period: 'stav k datu', validity: 'čeká na datum typed projekce', explanation: 'Absolutní veřejný dluh zatím nemá typed projekci.' },
  { id: 'finance.debt-to-gdp', label: 'Dluh / HDP', unit: '%', period: 'stav k datu', validity: 'čeká na datum typed projekce', explanation: 'Poměr dluhu k HDP zatím nemá typed projekci.' },
  { id: 'economy.gdp', label: 'HDP', unit: 'Kč', period: 'stav k datu', validity: 'čeká na datum typed projekce', explanation: 'HDP zatím nemá typed projekci.' },
  { id: 'economy.inflation', label: 'Inflace', unit: '%', period: 'stav k datu', validity: 'čeká na datum typed projekce', explanation: 'Inflace zatím nemá typed projekci.' },
  { id: 'economy.unemployment', label: 'Nezaměstnanost', unit: '%', period: 'stav k datu', validity: 'čeká na datum typed projekce', explanation: 'Trh práce zatím nemá typed projekci.' },
  { id: 'institutions.central-bank-rate', label: 'Sazba ČNB', unit: '%', period: 'stav k datu', validity: 'čeká na datum typed projekce', explanation: 'Rozhodnutí centrální banky zatím nemá typed projekci.' },
  { id: 'politics.coalition-support', label: 'Podpora koalice', unit: '%', period: 'stav k datu', validity: 'čeká na datum typed projekce', explanation: 'Podpora koalice zatím nemá typed projekci.' },
  { id: 'institutions.trust', label: 'Důvěra v instituce', unit: '%', period: 'stav k datu', validity: 'čeká na datum typed projekce', explanation: 'Důvěra v instituce zatím nemá typed projekci.' },
  { id: 'services.public-services', label: 'Veřejné služby', unit: '%', period: 'stav k datu', validity: 'čeká na datum typed projekce', explanation: 'Stav veřejných služeb zatím nemá typed projekci.' },
  { id: 'politics.election-risk', label: 'Volební riziko', unit: '%', period: 'stav k datu', validity: 'čeká na datum typed projekce', explanation: 'Volební riziko zatím nemá typed projekci.' },
] as const

type OverviewKpi = (typeof OVERVIEW_KPIS)[number]

function getOverviewStatus(snapshot: ProjectionSnapshot | undefined, runtimeStatus: WorkerRuntimeState['status']): 'current' | 'pending' | 'stale' | 'error' | 'unavailable' {
  if (snapshot !== undefined && runtimeStatus === 'dispatching') return 'pending'
  if (snapshot !== undefined && runtimeStatus === 'error') return 'stale'
  if (snapshot !== undefined) return 'current'
  if (runtimeStatus === 'dispatching') return 'pending'
  if (runtimeStatus === 'error') return 'error'
  return 'unavailable'
}

function OverviewMetric({ definition, metric, snapshot, runtimeStatus }: { readonly definition: OverviewKpi; readonly metric: ProjectionMetric | undefined; readonly snapshot: ProjectionSnapshot | undefined; readonly runtimeStatus: WorkerRuntimeState['status'] }) {
  const globalStatus = getOverviewStatus(snapshot, runtimeStatus)
  const metricUnavailable = metric === undefined || metric.status === 'unavailable'
  const overviewStatus = globalStatus === 'current' && metricUnavailable ? 'unavailable' : globalStatus
  const unavailable = metricUnavailable || snapshot === undefined
  const presentationUnit = metric?.unit === 'currency' ? 'Kč' : metric?.unit === 'percent' ? '%' : definition.unit
  const period = metric?.period === 'as-of' ? 'stav k datu' : definition.period
  const validity = metric === undefined ? definition.validity : `${metric.validity.from}–${metric.validity.to ?? 'otevřená'}`
  const metricProvenance = metric?.provenance ?? 'Registry metadata'
  const delta = metric?.delta
  const direction = delta === undefined ? 'Směr změny není k dispozici.' : delta === 0 ? 'Beze změny' : delta > 0 ? 'Roste' : 'Klesá'
  const event = snapshot?.events?.at(-1)
  const relevantEvent = definition.id === 'finance.treasury' && event?.type === 'adjust-treasury' ? event : definition.id === 'finance.public-debt' && event?.type === 'record-fiscal-period' ? event : undefined
  const cause = unavailable ? 'Příčina není poskytnuta projekcí.' : relevantEvent?.type === 'adjust-treasury' ? 'Projekce uvádí úpravu pokladny.' : relevantEvent?.type === 'record-fiscal-period' ? 'Projekce uvádí uzavření fiskálního období.' : 'Příčina není poskytnuta projekcí.'
  const detailId = `overview-detail-${definition.id.replaceAll('.', '-')}`
  return (
    <article className={`overview-kpi overview-kpi-${overviewStatus}`}>
      <div className="overview-kpi-head"><span className="kpi-label">{definition.label}</span><span className="kpi-status">{({ current: 'Potvrzeno', pending: 'Přepočet', stale: 'Starší stav', error: 'Chyba', unavailable: 'Nedostupné' })[overviewStatus]}</span></div>
      <strong className="kpi-value">{unavailable || metric?.value === undefined ? '—' : `${new Intl.NumberFormat('cs-CZ').format(metric.value)} ${presentationUnit}`}</strong>
      <p className="kpi-caption">{unavailable ? `Čeká na data · ${presentationUnit}` : `${delta !== undefined && delta !== 0 ? (delta > 0 ? '↑ ' : '↓ ') : ''}${direction} · simulace`}</p>
      <details id={detailId} className="overview-kpi-detail">
        <summary>Vysvětlit indikátor</summary>
        <p className="kpi-meta">Jednotka: {presentationUnit} · období: {period} · platnost: {validity} · {direction}</p>
        <p className="kpi-provenance">Původ metriky: {metricProvenance} · původ projekce: {snapshot?.provenance ?? 'unavailable'} · nejistota: {snapshot?.uncertainty ?? 'unavailable'}</p>
        <dl>
          <div><dt>Co se změnilo?</dt><dd>{unavailable ? 'Ověřená hodnota není k dispozici.' : `${direction}.`}</dd></div>
          <div><dt>Proč se to změnilo?</dt><dd>{cause}</dd></div>
          <div><dt>Kdy se projeví další dopad?</dt><dd>Další dopad není poskytnut projekcí.</dd></div>
          <div><dt>Jak jistý je výpočet?</dt><dd>{snapshot?.uncertainty ?? 'Nejistota není k dispozici.'}</dd></div>
          <div><dt>Co může hráč udělat?</dt><dd>{unavailable ? 'Pokračovat v agendě. Tento údaj zatím není součástí dostupných herních dat.' : 'Otevřít agendu a rozhodnout o dalším postupu.'}</dd></div>
        </dl>
        {snapshot && <small>tick {snapshot.tick} · sekvence {snapshot.sequence} · marker {snapshot.stateHash.slice(0, 18)}</small>}
      </details>
    </article>
  )
}

function Overview({ snapshot, runtimeStatus, workerError }: { readonly snapshot: ProjectionSnapshot | undefined; readonly runtimeStatus: WorkerRuntimeState['status']; readonly workerError?: string }) {
  const metrics = snapshot?.metrics
  const status = getOverviewStatus(snapshot, runtimeStatus)
  return (
    <section className="overview-section" aria-labelledby="projection-overview-heading">
      <div className="telemetry-heading"><h2 id="projection-overview-heading">Stav republiky</h2><span>HERNÍ UKAZATELE / SIMULACE</span></div>
      <div className={`overview-status overview-status-${status}`} role="status" aria-live="polite">{status === 'pending' ? (snapshot ? `Čekám na novou projekci · zachován snapshot ${snapshot.date}` : 'Čekám na worker projekci…') : status === 'stale' ? `Zobrazuji poslední platný snapshot · ${snapshot?.date}` : snapshot ? `Nová projekce · ${snapshot.date} · sekvence ${snapshot.sequence}` : runtimeStatus === 'error' ? 'Projekce je v chybě.' : 'Projekce zatím není k dispozici.'}</div>
      {status === 'stale' && workerError !== undefined && <p className="overview-worker-error" role="alert">Worker: {workerError}</p>}
      <div className="overview-grid">{OVERVIEW_KPIS.slice(0, 5).map((definition) => <OverviewMetric key={definition.id} definition={definition} metric={metrics?.find((metric) => metric.id === definition.id)} snapshot={snapshot} runtimeStatus={runtimeStatus} />)}</div>
      <details className="telemetry-extra"><summary>Další ukazatele · společnost, instituce a volební riziko</summary><div className="overview-grid">{OVERVIEW_KPIS.slice(5).map((definition) => <OverviewMetric key={definition.id} definition={definition} metric={metrics?.find((metric) => metric.id === definition.id)} snapshot={snapshot} runtimeStatus={runtimeStatus} />)}</div></details>
    </section>
  )
}

function WorkerStatus({ state }: { readonly state: WorkerRuntimeState }) {
  if (state.status === 'idle') return <span className="worker-status" role="status">Worker čeká na první akci</span>
  if (state.status === 'dispatching') return <span className="worker-status is-busy" role="status" aria-live="polite">Worker ověřuje agendu…</span>
  if (state.status === 'error') return <span className="worker-status is-error" role="alert">Worker: {state.message}</span>
  return <span className="worker-status is-ready" role="status" title={`Otisk stavu: ${state.stateHash}`}>Výpočetní modul připraven · {state.date}</span>
}

function WorkerErrorNotice({ state }: { readonly state: WorkerRuntimeState }) {
  if (state.status !== 'error') return null
  return <div className="inline-error" role="alert">Workerová akce se nepodařila: {state.message}</div>
}

function PwaUpdateBanner({ state, onActivate, blocked }: { readonly state: PwaUpdateState; readonly onActivate: () => void; readonly blocked: boolean }) {
  if (state.status === 'ready' || state.status === 'activated') return null
  return (
    <section className="pwa-update-banner" role={state.status === 'error' ? 'alert' : 'status'} aria-live="polite">
      <div>
        <strong>{state.status === 'error' ? 'Aktualizaci se nepodařilo připravit.' : 'Je připravená nová verze.'}</strong>
        {state.status === 'available' && <p>Nejdřív uložím aktuální stav hry a teprve potom aktivuji novou verzi.</p>}
        {state.status === 'saving' && <p>Ukládám aktuální stav hry před aktualizací…</p>}
        {state.status === 'activating' && <p>Uloženo. Aktivuje se nová verze…</p>}
        {state.status === 'error' && <p>{state.message}</p>}
      </div>
      {state.status === 'available' && <button type="button" className="button button-secondary" onClick={onActivate} disabled={blocked}>Uložit a aktualizovat</button>}
    </section>
  )
}

const NAV_ITEMS = [
  { id: 'overview', label: 'Přehled' },
  { id: 'agenda', label: 'Agenda' },
  { id: 'state', label: 'Stát' },
  { id: 'politics', label: 'Politika' },
  { id: 'media', label: 'Média a veřejnost' },
  { id: 'more', label: 'Více' },
] as const
type NavigationId = (typeof NAV_ITEMS)[number]['id']

function getCurrentViewLabel(navigation: NavigationId, phase: GameState['phase']): string {
  if (navigation === 'agenda') return PHASE_LABELS[phase]
  return NAV_ITEMS.find((item) => item.id === navigation)?.label ?? NAV_ITEMS[0].label
}

function expandedCampaignName(expanded: ProjectionSnapshot['expanded']): string {
  if (expanded === undefined) return 'Nová hra'
  return ({ mandate: 'Vládní mandát', crisis: 'Země v krizi', career: 'Politická kariéra', sandbox: 'Volná hra' })[expanded.simulation.mode]
}

function displayPhase(state: GameState, expanded: ProjectionSnapshot['expanded']): GameState['phase'] {
  if (expanded === undefined) return state.phase
  return expanded.phase === 'negotiation' ? 'coalition' : expanded.phase
}

function campaignName(campaign: ProjectionSnapshot['campaign'], expanded?: ProjectionSnapshot['expanded']): string {
  if (expanded !== undefined) return expandedCampaignName(expanded)
  if (campaign === undefined) return 'Nová hra'
  if (campaign.schemaVersion === 1) return 'Krátký úvod'
  return ({ mandate: 'Vládní mandát', crisis: 'Země v krizi', career: 'Politická kariéra', sandbox: 'Volná hra' })[campaign.mode]
}

function ShellNavigation({ active, open, onNavigate, onClose, navRef, campaign, expanded }: { readonly active: NavigationId; readonly open: boolean; readonly onNavigate: (id: NavigationId) => void; readonly onClose: () => void; readonly navRef: RefObject<HTMLElement | null>; readonly campaign: ProjectionSnapshot['campaign']; readonly expanded?: ProjectionSnapshot['expanded'] }) {
  const currentPhase = expanded === undefined ? campaign?.phase : expanded.phase
  const currentRound = expanded === undefined ? campaign?.round : expanded.simulation.round
  const totalRounds = expanded === undefined ? campaign?.totalRounds : expanded.simulation.totalRounds
  return (
    <>
      <nav id="main-navigation" ref={navRef} className={open ? 'shell-nav is-open' : 'shell-nav'} aria-label="Hlavní navigace" role={open ? 'dialog' : undefined} aria-modal={open ? true : undefined}>
      <div className="shell-nav-brand"><span className="brand-mark" aria-hidden="true">K<span>26</span></span><div><p className="brand-name">KORYTO<span>26</span></p><span className="shell-nav-status">POLITICKÁ STRATEGIE</span></div></div>
      <div className="shell-nav-heading"><span className="eyebrow">VELITELSTVÍ</span><span className="shell-nav-status">Váš tah. Vaše důsledky.</span></div>
      {open && <button type="button" className="button button-secondary shell-nav-close" aria-label="Zavřít menu" onClick={onClose} autoFocus={open}>Zavřít</button>}
      <ul className="shell-nav-list">
            {NAV_ITEMS.map((item) => (
              <li key={item.id}>
                <button
              type="button"
              className={active === item.id ? 'nav-item is-active' : 'nav-item'}
              aria-label={`Otevřít sekci ${item.label}`}
              aria-current={active === item.id ? 'page' : undefined}
                  onClick={() => onNavigate(item.id)}
                >
                  <CommandIcon name={item.id} /><span className="nav-label">{item.label}</span><span className="nav-shortcut" aria-hidden="true">{String(NAV_ITEMS.indexOf(item) + 1).padStart(2, '0')}</span>
                </button>
              </li>
        ))}
      </ul>
      <div className="shell-nav-campaign"><span className="eyebrow">{expanded !== undefined ? `OPERACE / ${expanded.operationId}` : campaign?.schemaVersion === 2 ? `OBDOBÍ / ${String(campaign.term).padStart(2, '0')}` : 'VAŠE KAMPAŇ'}</span><h3>{campaignName(campaign, expanded)}</h3><p>{campaign === undefined && expanded === undefined ? 'Vyberte příběh a začněte rozhodovat.' : <>Měsíc {currentRound} / {totalRounds}<br />{currentPhase === 'complete' ? 'Příběh dokončen' : expanded !== undefined ? 'Vedete fiktivní republiku' : campaign?.schemaVersion === 2 && campaign.career.role === 'opposition' ? 'Působíte v opozici' : 'Vedete vládu'}</>}</p><span className="status-pill">HERNÍ SIMULACE</span></div>
      <div className="sidebar-footer"><span className="shell-nav-status">FIKTIVNÍ REPUBLIKA</span><p className="shell-nav-note">Politická simulace<br />Rozhodnutí mají důsledky</p></div>
      </nav>
      {open && <div className="shell-nav-backdrop" aria-hidden="true" tabIndex={-1} onClick={onClose} style={{ position: 'fixed', inset: 0, zIndex: 9, border: 0, background: 'transparent' }} />}
    </>
  )
}

function TopBar({ state, seed, scenarioDate, snapshot, workerState, saveState, pwaState, onMenuToggle, menuOpen, menuButtonRef }: { readonly state: GameState; readonly seed: number; readonly scenarioDate: string; readonly snapshot: ProjectionSnapshot | undefined; readonly workerState: WorkerRuntimeState; readonly saveState: GameSaveUiState; readonly pwaState: PwaUpdateState; readonly onMenuToggle: () => void; readonly menuOpen: boolean; readonly menuButtonRef: RefObject<HTMLButtonElement | null> }) {
  const expanded = snapshot?.expanded
  const workerDate = snapshot?.date ?? (workerState.status === 'ready' ? workerState.date : null)
  const saveLabel = saveState.status === 'loading' ? 'Save se načítá' : saveState.status === 'saving' ? 'Save se ukládá' : saveState.status === 'error' ? 'Save chyba' : 'Save připraven'
  const updateLabel = pwaState.status === 'available' ? 'Nová verze' : pwaState.status === 'error' ? 'Update chyba' : 'Aktuální verze'
  return (
    <header className="topbar">
      <button ref={menuButtonRef} type="button" className="menu-toggle button button-secondary" aria-expanded={menuOpen} aria-controls="main-navigation" onClick={onMenuToggle}>
        <span aria-hidden="true">☰</span> Menu
      </button>
      <div className="brand-lockup">
        <span className="czech-flag" aria-hidden="true" />
        <div>
        <p className="eyebrow">KORYTO26 / {campaignName(snapshot?.campaign, expanded)}</p>
          <p className="brand-name">{state.campaign !== undefined || state.actions.length === 0 ? 'Fiktivní republika' : 'Česká republika'}</p>
        </div>
      </div>
      <div className="topbar-meta">
        <span className="utility-date">{workerDate === null ? `Scénář: ${formatDate(scenarioDate)}` : formatDate(workerDate)}</span>
        <PhaseLabel phase={displayPhase(state, expanded)} />
        <details className="system-details"><summary>Stav systému</summary><div className="system-details-body"><WorkerStatus state={workerState} /><span className="utility-status" role="status">{saveLabel}</span><span className="utility-status">{updateLabel}</span><span className="replay-badge" title="Deterministický marker pro opakování stejné sekvence"><span aria-hidden="true">↻</span> {expanded?.operationId ?? replayMarker(seed, state.actions)}</span></div></details>
      </div>
    </header>
  )
}

type GameSaveUiState =
  | { readonly status: 'loading' | 'ready' | 'saving' }
  | { readonly status: 'error'; readonly message: string }

type RecoveryStatus = 'loading' | 'replaying' | 'ready' | 'error'

const replayPersistedSyntheticActions = replaySavedGame

async function validateImportedState(saved: GameState): Promise<void> {
  const verifier = createWorkerBackedRuntime({ seed: MVP_SEED, initialDate: '1993-02-02' })
  try { await replaySavedGame(verifier, saved) } finally { verifier.close() }
}

async function replayExpandedPlan(runtime: WorkerBackedRuntime, plan: SimulationPlan2): Promise<void> {
  for (const action of plan.actions) {
    const accepted = await runtime.dispatchAction(createTrustedExpandedAction(action))
    if (!accepted) throw new Error('Obnova v3 save odmítla ověřenou akci.')
  }
}

function SaveControls({
  state,
  saveRuntime,
  expandedReport,
  expandedSaveRuntime,
  saveState,
  onSave,
  onExport,
  onImport,
  blocked,
}: {
  readonly state: GameState
  readonly saveRuntime: GameSaveRuntime | null
  readonly expandedReport?: SimulationReport2 | null
  readonly expandedSaveRuntime: ExpandedGameSaveRuntime | null
  readonly saveState: GameSaveUiState
  readonly onSave: () => void
  readonly onExport: () => void
  readonly onImport: (file: File) => void
  readonly blocked: boolean
}) {
  const expanded = expandedReport !== undefined && expandedReport !== null
  const busy = blocked || saveState.status === 'loading' || saveState.status === 'saving' || (expanded ? expandedSaveRuntime === null : saveRuntime === null)
  const statusLabel = saveState.status === 'loading'
    ? 'Načítám save…'
    : saveState.status === 'saving'
      ? 'Ukládám do IndexedDB…'
      : saveState.status === 'error'
        ? `Save chyba: ${saveState.message}`
        : expanded ? `V3 save připraven · ${expandedReport.plan.actions.length} akcí` : `Save připraven · ${state.actions.length} akcí`
  return (
    <section className="save-controls" aria-label="Uložení hry">
      <div className="save-controls-copy">
        <span className="eyebrow">VAŠE HERNÍ POZICE</span>
        <span className={saveState.status === 'error' ? 'save-status is-error' : 'save-status'} role="status" aria-live="polite">{statusLabel}</span>
      </div>
      <div className="save-controls-actions">
        <button type="button" className="button button-secondary" onClick={onSave} disabled={busy}>Uložit nyní</button>
        <button type="button" className="button button-secondary" onClick={onExport} disabled={busy}>Exportovat</button>
        <label className={busy ? 'button button-secondary is-disabled' : 'button button-secondary'}>
          Importovat
          <input
            className="sr-only"
            type="file"
            aria-label="Vybrat save soubor k importu"
            accept="application/json,.json"
            disabled={busy}
            onChange={(event) => {
              const file = event.currentTarget.files?.[0]
              event.currentTarget.value = ''
              if (file !== undefined) onImport(file)
            }}
          />
        </label>
      </div>
    </section>
  )
}

function Timeline({ adapter, state }: { readonly adapter: VerticalSliceAdapter; readonly state: GameState }) {
  return (
    <section className="timeline-panel" aria-labelledby="timeline-heading">
      <div className="section-heading compact">
        <span className="section-index">02</span>
        <div>
          <p className="eyebrow">ČASOVÁ OSA</p>
          <h2 id="timeline-heading">Každé rozhodnutí má datum.</h2>
        </div>
      </div>
      <ol className="timeline-list">
        {adapter.scenario.timeline.map((event) => {
          const complete = event.id === 'implementation' ? state.implementation !== null : event.id === 'election' ? state.election !== null : state.phase === 'complete'
          return (
            <li key={event.id} className={complete ? 'timeline-item is-complete' : 'timeline-item'}>
              <span className="timeline-dot" aria-hidden="true">{complete ? '✓' : ''}</span>
              <div>
                <time dateTime={event.date}>{formatDate(event.date)}</time>
                <strong>{event.label}</strong>
              </div>
            </li>
          )
        })}
      </ol>
    </section>
  )
}

function UnavailableCard({ title, detail, followUp }: { readonly title: string; readonly detail: string; readonly followUp?: string }) {
  return <article className="unavailable-card"><span className="status-pill">NEDOSTUPNÉ</span><h3>{title}</h3><p>{detail}</p><small>{followUp ?? 'Čeká na další typovanou projekci.'}</small></article>
}

function OverviewView({ adapter, state, onContinue, onNavigate, opening, blocked, projectionAvailable, snapshot, stale, children }: {
  readonly adapter: VerticalSliceAdapter; readonly state: GameState; readonly onContinue: () => void
  readonly onNavigate: (id: NavigationId) => void; readonly opening: boolean; readonly blocked: boolean
  readonly projectionAvailable: boolean; readonly snapshot: ProjectionSnapshot | undefined; readonly stale: boolean; readonly children: ReactNode
}) {
  const mission = {
    briefing: { title: 'Váš první tah.', objective: 'Seznamte se s rozpočtovým balíčkem a otevřete první rozhodnutí.', action: 'Otevřít agendu' },
    agenda: { title: 'Zvolte svůj směr.', objective: 'Vyberte variantu rozpočtového rozhodnutí. Každá cesta má své důsledky.', action: 'Vybrat rozhodnutí' },
    coalition: { title: 'Najděte spojence.', objective: 'Přizvěte partnery k jednání a uzavřete koaliční dohodu.', action: 'Pokračovat v jednání' },
    legislation: { title: 'Získejte většinu.', objective: 'Dotáhněte návrh k hlasování a naplánujte jeho zavedení.', action: 'Přejít k hlasování' },
    implementation: { title: 'Od slov k činům.', objective: 'Potvrďte zavedení opatření a sledujte jeho první dopady.', action: 'Zavést rozhodnutí' },
    media: { title: 'Přesvědčte veřejnost.', objective: 'Představte výsledky své práce a otevřete volební kampaň.', action: 'Otevřít kampaň' },
    election: { title: 'Rozhodnou voliči.', objective: 'Uzavřete volby a zjistěte, jak dopadl váš mandát.', action: 'Přejít k volbám' },
    complete: { title: 'Mandát uzavřen.', objective: 'Prohlédněte si volební výsledek nebo začněte nový průchod.', action: 'Zobrazit výsledek' },
  }[state.phase]
  return <section className="content-section command-view command-center" aria-labelledby="overview-heading">
    <header className="command-heading"><div><p className="eyebrow">SITUAČNÍ CENTRUM / PRVNÍ MANDÁT</p><h1 id="overview-heading">Stav republiky na jednom místě.</h1><p className="command-subtitle">Republika je na tahu. A vy držíte kormidlo.</p></div><span className="status-pill">TAHOVÁ STRATEGIE · SIMULACE</span></header>
    {children}
    <div className="command-grid">
      <TacticalMap snapshot={snapshot} pending={opening} stale={stale} onNavigate={onNavigate} />
      <aside className="mission-panel" aria-labelledby="mission-heading">
        <div className="mission-topline"><span className="eyebrow">AKTIVNÍ ÚKOL</span><span className="status-pill">{state.phase === 'complete' ? 'DOKONČENO' : 'ČEKÁ NA VÁS'}</span></div>
        <div className="mission-symbol"><CommandIcon name="agenda" /></div>
        <p className="mission-kicker">OPERACE: PRVNÍ MANDÁT</p><h2 id="mission-heading">{mission.title}</h2>
        <p className="mission-objective">{mission.objective}</p>
        <dl className="mission-meta"><div><dt>Aktuální fáze</dt><dd>{PHASE_LABELS[state.phase]}</dd></div><div><dt>Váš úkol</dt><dd>Rozpočet a politická podpora</dd></div><div><dt>Herní režim</dt><dd>Syntetický scénář</dd></div></dl>
        <button type="button" className="button button-primary full-width" aria-label={mission.action} onClick={state.phase === 'briefing' ? onContinue : () => onNavigate('agenda')} disabled={opening || blocked} aria-busy={opening}>{opening ? 'Ověřuji agendu…' : mission.action}<span aria-hidden="true">→</span></button>
        <p className="mission-footnote">{blocked && !opening ? 'Připravuji uloženou pozici a herní stav…' : 'Čas postupuje vašimi rozhodnutími.'}</p>
      </aside>
    </div>
    <div className="command-bottom">
      <section className="intel-feed" aria-labelledby="intel-heading"><header className="panel-heading"><div><CommandIcon name="media" /><h2 id="intel-heading">Zpravodajský přehled</h2></div><span>BRIEFING</span></header>
        <article className="intel-entry"><span className="intel-entry-number">01</span><div><span className="eyebrow">SITUACE / SCÉNÁŘ</span><h3>Republika potřebuje směr.</h3><p>{adapter.scenario.situation}</p></div></article>
        <article className="intel-entry"><span className="intel-entry-number">02</span><div><span className="eyebrow">VAŠE ROZHODNUTÍ</span><h3>{adapter.scenario.decision.title}</h3><p>{adapter.scenario.decision.question}</p></div></article>
        <div className="command-quicklinks"><button className="button button-secondary" type="button" onClick={() => onNavigate('politics')}>Koaliční partneři <span aria-hidden="true">↗</span></button><button className="button button-secondary" type="button" onClick={() => onNavigate('media')}>Média a průzkumy <span aria-hidden="true">↗</span></button></div>
      </section>
      <section className="campaign-panel" aria-labelledby="campaign-heading"><header className="panel-heading"><div><CommandIcon name="politics" /><h2 id="campaign-heading">Cesta mandátem</h2></div><span>KAMPAŇ 01</span></header><GameProgress phase={state.phase} compact /></section>
    </div>
    <details className="scenario-dossier"><summary>Spis scénáře · historické podklady a původ dat</summary>
      <p className="section-copy">Vznik ČR: {formatDate(adapter.scenario.stateFoundedDate)} · prezident: {adapter.scenario.president} · začátek scénáře: {formatDate(adapter.scenario.startDate)}. Historický rámec je oddělený od syntetických herních rozhodnutí.</p>
      <p className="kpi-provenance">Historický základ: {adapter.scenario.historicalPackId} (cutoff {formatDate(adapter.scenario.historicalDataCutoff)}) · mediální registr: {adapter.scenario.historicalMediaRegistryId} · makro pack: {adapter.scenario.historicalPacks[1]?.packId ?? 'nedostupný'} · event pack: {adapter.scenario.historicalPacks[2]?.packId ?? 'nedostupný'} · ověřené události a archivní témata: {adapter.scenario.historicalVerifiedEventCount}</p>
      {shouldShowScenarioFacts(projectionAvailable) && <div className="fact-stack" aria-label="Vstupní syntetické podklady"><p className="eyebrow">VSTUPNÍ SYNTETICKÉ PODKLADY</p>{adapter.scenario.facts.map((fact) => <article className="fact-card" key={fact.id}><span className="fact-label">{fact.label}</span><strong>{fact.value}</strong><p>{fact.detail}</p></article>)}</div>}
    </details>
  </section>
}

function StateView({ adapter }: { readonly adapter: VerticalSliceAdapter }) {
  const budget = adapter.scenario.budgetPreview
  return <section className="content-section command-view" aria-labelledby="state-heading"><div className="section-heading"><span className="section-index">02</span><div><p className="eyebrow">STÁT / FINANCE A ROZPOČET</p><h1 id="state-heading">Co je nyní ve státní kase.</h1><p className="section-copy">Rozpočtový náhled je syntetická herní projekce; historické makro hodnoty níže jsou načtené z ověřeného packu s cutoffem 31. 12. 1993.</p></div></div><div className="finance-card"><span className="eyebrow">ROZPOČTOVÝ NÁHLED · simulace</span><strong>{CZK.format(budget.revenue)}</strong><p>příjmy · výdaje {CZK.format(budget.spending)} · saldo {CZK.format(budget.deficit)}</p></div><div className="fact-stack" aria-label="Ověřené historické makro ukazatele"><p className="eyebrow">HISTORICKÁ DATA · 1993 · ověřený pack</p>{adapter.scenario.historicalMacroFacts.map((fact) => <article className="fact-card" key={fact.id}><span className="fact-label">{fact.label}</span><strong>{fact.value}</strong><p>{fact.detail} · zdroj {fact.sourceId}</p></article>)}</div><article className="campaign-card" aria-label="Měsíční průměr kurzu koruny k německé marce v roce 1993"><span className="eyebrow">KURZOVÁ ŘADA · ČNB · 1993</span><p>Ověřené měsíční průměry CZK za 1 DEM; datum pozorování odpovídá konci měsíce.</p><ul className="poll-list">{adapter.scenario.historicalExchangeRates.map((rate) => <li key={rate.id}><span>{rate.period}</span><b>{rate.value.toFixed(3).replace('.', ',')}</b><small>{rate.sourceId}</small></li>)}</ul></article><article className="campaign-card" aria-label="Kvartální průměr kurzu koruny k německé marce v roce 1993"><span className="eyebrow">KVARTÁLNÍ ŘADA · ČNB · 1993</span><p>Ověřené kvartální průměry CZK za 1 DEM.</p><ul className="poll-list">{adapter.scenario.historicalQuarterlyExchangeRates.map((rate) => <li key={rate.id}><span>{rate.period}</span><b>{rate.value.toFixed(3).replace('.', ',')}</b><small>{rate.sourceId}</small></li>)}</ul></article><article className="campaign-card" aria-label="Ověřené finanční události roku 1993"><span className="eyebrow">FINANČNÍ UDÁLOSTI · ČNB · 1993</span><p>Historické milníky jsou zobrazené jako ověřená metadata bez automatického herního dopadu.</p><ul className="poll-list">{adapter.scenario.historicalFinancialEvents.map((event) => <li key={event.id}><span>{event.date ? formatDate(event.date) : event.year ?? 'Rok neuveden'}</span><b>{event.eventType}</b><small>{event.note} · zdroj {event.sourceId}</small></li>)}</ul></article><div className="unavailable-grid"><UnavailableCard title="Dluh a dluh/HDP" detail="Dluhové řady nejsou součástí aktuální typované projekce." /><UnavailableCard title="Čtvrtletní HDP, ceny a sektorové účty" detail="Detailní HDP, ceny, obchod a sektorové účty zůstávají OPEN." /><UnavailableCard title="Instituce a veřejné služby" detail="Důvěra institucí a stav služeb zatím nemají zdroj." /></div><ResearchEconomyPanel catalog={adapter.scenario.researchCatalog} /></section>
}

function PoliticsView({ adapter, state }: { readonly adapter: VerticalSliceAdapter; readonly state: GameState }) {
  return <section className="content-section command-view" aria-labelledby="politics-heading"><div className="section-heading"><span className="section-index">03</span><div><p className="eyebrow">POLITIKA / STRANY A KOALICE</p><h1 id="politics-heading">Kdo drží mandát.</h1><p className="section-copy">Strany a jejich postoje jsou scénářová data. Koaliční výsledek se objeví až po typované interakci v průchodu hry.</p></div></div><div className="party-list">{adapter.scenario.parties.map((party) => <article className="party-card" key={party.id}><span className="party-check" aria-hidden="true">{state.selectedPartyIds.includes(party.id) ? '✓' : ''}</span><span className="party-main"><strong>{party.name}</strong><small>{party.position} · priorita: {party.priority}</small></span><span className="party-seats"><b>{party.seats}</b><small>mandátů</small></span></article>)}</div><div className="fact-stack" aria-label="Ověřená vláda České republiky 1993"><p className="eyebrow">HISTORICKÝ ROSTER VLÁDY · 1993 · ověřený zdroj</p>{adapter.scenario.historicalGovernmentMembers.map((member) => <article className="fact-card" key={member.id}><span className="fact-label">{member.name}</span><strong>{member.office}</strong><p>zdroj {member.sourceId}</p></article>)}</div><div className="fact-stack" aria-label="Ověřené výsledky voleb ČNR 1992"><p className="eyebrow">HISTORICKÉ STRANY · VOLBY ČNR 1992 · ověřený zdroj</p>{adapter.scenario.historicalElectionParties.map((party) => <article className="fact-card" key={party.id}><span className="fact-label">{party.name}</span><strong>{party.seats} mandátů · {party.share}%</strong><p>{party.votes.toLocaleString("cs-CZ")} hlasů · zdroj {party.sourceId}</p></article>)}</div>{state.coalition ? <div className="success-strip" role="status"><strong>{state.coalition.name}</strong> · {state.coalition.supportSeats} mandátů · stav koalice potvrzen</div> : <UnavailableCard title="Kabinet a politické přežití" detail="Podpora a personální rozhodnutí nejsou samostatnou projekcí." followUp="Čeká na samostatnou typovanou politickou projekci." />}<ResearchPoliticsPanel catalog={adapter.scenario.researchCatalog} /></section>
}

function PublicView({ adapter, state }: { readonly adapter: VerticalSliceAdapter; readonly state: GameState }) {
  const media = adapter.scenario.media[0]
  const implementationEvent = adapter.scenario.timeline.find((event) => event.id === 'implementation')
  const electionEvent = adapter.scenario.timeline.find((event) => event.id === 'election')
  return <section className="content-section command-view" aria-labelledby="public-heading"><div className="section-heading"><span className="section-index">04</span><div><p className="eyebrow">MÉDIA A VEŘEJNOST / SIMULACE</p><h1 id="public-heading">Signály, které přicházejí zvenku.</h1><p className="section-copy">Veškeré zobrazené titulky a průzkumy jsou syntetická testovací simulace, nikoli živý informační kanál.</p></div></div><div className="media-grid"><article className="media-card"><span className="media-tag">{media?.verification === 'simulace' ? 'syntetická testovací data' : 'nedostupné'}</span><p className="media-outlet">{media?.outlet ?? 'Média'}</p><h3>{media?.headline ?? 'Mediální záznam není k dispozici'}</h3><p>{media?.summary ?? 'Prázdný mediální stav.'}</p></article><article className="poll-card"><div className="poll-head"><div><p className="eyebrow">PRŮZKUM · simulace</p><h3>{adapter.scenario.poll.pollster}</h3></div><span>{adapter.scenario.poll.marginOfError}</span></div><p className="poll-meta">{adapter.scenario.poll.fieldwork}</p><ul className="poll-list">{adapter.scenario.poll.results.map((result) => <li key={result.label}><span>{result.label}</span><b>{result.share}%</b><span className="poll-bar"><i style={{ width: `${result.share}%` }} /></span></li>)}</ul></article></div><article className="campaign-card" aria-label="Archivní témata roku 1993"><span className="eyebrow">ARCHIVNÍ TÉMATA · ČT24 · 1993</span><p>Ověřené tematické záznamy bez domýšlení přesných titulků nebo dat:</p><ul>{adapter.scenario.historicalArchiveTopics.map((topic) => <li key={topic}>{topic}</li>)}</ul><article className="campaign-card" aria-label="Ověřené mezinárodní události roku 1993"><span className="eyebrow">MEZINÁRODNÍ KONTEXT · OVĚŘENO</span><p>Události jsou zobrazovány jako historická metadata; herní dopady zůstávají syntetické.</p><ul>{adapter.scenario.historicalInternationalEvents.map((event) => <li key={event.id}><strong>{event.organization}</strong> · {formatDate(event.date)} · {event.status}<small> Zdroj: <code>{event.sourceId}</code></small></li>)}</ul></article></article><article className="campaign-card" aria-label="Kontext kampaně a voleb"><span className="eyebrow">KONTEXT KAMPANĚ A VOLEB</span><h3>{electionEvent?.label ?? 'Volební kontext není k dispozici'}</h3><p>{electionEvent ? `Typovaný termín: ${formatDate(electionEvent.date)}.` : 'Typovaná volební projekce není k dispozici.'}</p><small>Původ dat: <code>adapter.scenario.timeline</code> · {state.election ? 'výsledek je k dispozici' : 'výsledek voleb zatím není k dispozici'}</small></article><div className="implementation-callout"><span className="callout-icon" aria-hidden="true">!</span><p><strong>{implementationEvent ? formatDate(implementationEvent.date) : 'Termín není k dispozici'}</strong><br />{state.implementation?.label ?? implementationEvent?.label ?? 'Dopad čeká na zavedení.'}</p></div><ResearchMediaPanel catalog={adapter.scenario.researchCatalog} /></section>
}

function MoreView({ adapter, state }: { readonly adapter: VerticalSliceAdapter; readonly state: GameState }) {
  return <section className="content-section command-view" aria-labelledby="more-heading"><div className="section-heading"><span className="section-index">05</span><div><p className="eyebrow">VÍCE / HISTORIE A NÁPOVĚDA</p><h1 id="more-heading">Nástroje mimo hlavní tah.</h1><p className="section-copy">Časová osa pracuje se stejným stavem hry. Nástroje uložení jsou dostupné v globální liště.</p></div></div><div className="transparency-grid" aria-label="Soukromí, uložená data a licence"><article className="transparency-card"><span className="eyebrow">SOUKROMÍ A DATA</span><h2>Lokálně a bez účtu.</h2><ul><li>Bez účtu, polohy, kontaktů a uživatelského politického profilu.</li><li>Bez telemetrie a analytiky; uložená hra se nikam neodesílá.</li><li>Stav hry je uložený v tomto zařízení. Export vznikne pouze po výslovné akci uživatele.</li></ul></article><article className="transparency-card"><span className="eyebrow">OBSAH EXPORTU</span><h2>Přenositelný herní stav.</h2><p>Exportovaný soubor obsahuje identitu verze enginu, scénáře a pravidel, datum hry, kořenový seed, průběh rozhodnutí a kontrolní součet. Při sdílení proto může odhalit vaše herní volby.</p></article><article className="transparency-card"><span className="eyebrow">OBSAH A LICENCE</span><h2>Historický základ, syntetická simulace.</h2><p>Ústavní kotvy, Václav Havel a výsledky voleb 1992 jsou načtené z ověřeného ScenarioPacku. Rozpočtové volby, média a herní dopady zůstávají explicitně syntetickou simulací.</p><small>Produkční právní a licenční schválení není deklarováno.</small></article><article className="transparency-card"><span className="eyebrow">SPRÁVA DAT</span><h2>Uživatel má kontrolu.</h2><p>Export a import jsou ruční. Místní data lze odstranit vymazáním dat webu v prohlížeči nebo dat aplikace v systému Android.</p></article></div><Timeline adapter={adapter} state={state} /><UnavailableCard title="Nastavení simulace" detail="Konfigurovatelná rychlost a systémová nastavení přijdou v pozdějším kroku." /></section>
}

function ImplementationView({ adapter, state, onImplement, blocked }: { readonly adapter: VerticalSliceAdapter; readonly state: GameState; readonly onImplement: () => void; readonly blocked: boolean }) {
  const implementationEvent = adapter.scenario.timeline.find((event) => event.id === 'implementation')
  const implementation = state.implementation
  return <section className="content-section command-view" aria-labelledby="implementation-heading"><div className="section-heading"><span className="section-index">06</span><div><p className="eyebrow">ZAVEDENÍ / ODLOŽENÝ DOPAD</p><h1 id="implementation-heading">Rozhodnutí má svůj termín.</h1><p className="section-copy">Zavedení je samostatný krok: účinnost nastává až po potvrzení typovaného přechodu implementace.</p></div></div><article className="implementation-panel"><span className="status-pill">{implementation ? 'NAPLÁNOVÁNO' : 'ČEKÁ NA POTVRZENÍ'}</span><h2>{implementationEvent ? formatDate(implementationEvent.date) : 'Účinné datum zatím není dostupné'}</h2><p>{implementation?.label ?? implementationEvent?.label ?? 'Dopad je zpožděný; před potvrzením se nemění kanonický stav ani mediální výsledek.'}</p><button type="button" className="button button-primary" aria-label="Potvrdit nebo zobrazit zavedení" onClick={onImplement} disabled={implementation !== null || blocked}>{implementation ? 'Zavedeno' : 'Potvrdit zavedení'}</button></article></section>
}

function Briefing({ adapter, onContinue, opening, blocked }: { readonly adapter: VerticalSliceAdapter; readonly onContinue: () => void; readonly opening: boolean; readonly blocked: boolean }) {
  return (
    <section className="briefing-grid" aria-labelledby="briefing-heading">
      <div className="briefing-lead">
        <p className="eyebrow">{formatDate(adapter.scenario.startDate)} / {adapter.scenario.roleLabel}</p><p className="section-copy">Česká republika vznikla {formatDate(adapter.scenario.stateFoundedDate)} · prezident: {adapter.scenario.president} · historický zdroj {adapter.scenario.historicalPackId}</p>
        <h1 id="briefing-heading">Ráno, kdy se rozhoduje o létě.</h1>
        <p className="lead-copy">{adapter.scenario.situation}</p>
        <button type="button" className="button button-primary" aria-label="Otevřít agendu" onClick={onContinue} disabled={opening || blocked} aria-busy={opening}>
          {opening ? 'Ověřuji agendu…' : 'Otevřít agendu'} {!opening && <span aria-hidden="true">→</span>}
        </button>
      </div>
      <div className="fact-stack" aria-label="Klíčové ukazatele briefingu">
        {adapter.scenario.facts.map((fact) => (
          <article className="fact-card" key={fact.id}>
            <span className="fact-label">{fact.label}</span>
            <strong>{fact.value}</strong>
            <p>{fact.detail}</p>
          </article>
        ))}
      </div>
    </section>
  )
}

function Agenda({ adapter, onSelect, blocked }: { readonly adapter: VerticalSliceAdapter; readonly onSelect: (id: string) => void; readonly blocked: boolean }) {
  const decision = adapter.scenario.decision
  return (
    <section className="content-section" aria-labelledby="agenda-heading">
      <div className="section-heading">
        <span className="section-index">03</span>
        <div>
          <p className="eyebrow">AGENDA / ROZHODOVACÍ LIST</p>
          <h2 id="agenda-heading">{decision.title}</h2>
          <p className="section-copy">{decision.question} Vyberte jednu cestu. Důsledky se objeví až po zavedení.</p>
        </div>
      </div>
      <div className="option-grid" role="list" aria-label="Varianty rozhodnutí">
        {decision.options.map((option) => (
          <article className="option-card" key={option.id} role="listitem">
            <span className="option-number">0{decision.options.indexOf(option) + 1}</span>
            <h3>{option.title}</h3>
            <p>{option.summary}</p>
            <div className="card-detail"><span>Důsledek</span>{option.consequence}</div>
            <button type="button" className="button button-secondary full-width" aria-label={`Zvolit variantu ${option.title}`} onClick={() => onSelect(option.id)} disabled={blocked}>
              Zvolit tuto variantu <span aria-hidden="true">↗</span>
            </button>
          </article>
        ))}
      </div>
    </section>
  )
}

function Coalition({ adapter, state, onToggle, onNegotiate, blocked }: { readonly adapter: VerticalSliceAdapter; readonly state: GameState; readonly onToggle: (id: string) => void; readonly onNegotiate: () => void; readonly blocked: boolean }) {
  // Coalition support is a worker-owned projection, not a frontend aggregation.
  return (
    <section className="content-section" aria-labelledby="coalition-heading">
      <div className="section-heading">
        <span className="section-index">04</span>
        <div>
          <p className="eyebrow">KOALICE / VYJEDNÁVÁNÍ</p>
          <h2 id="coalition-heading">Kdo ponese balíček s vámi?</h2>
          <p className="section-copy">Nabídněte místo u stolu. Většina je 76 ze 150 mandátů.</p>
        </div>
      </div>
      <fieldset className="party-list">
        <legend className="sr-only">Vyberte koaliční partnery</legend>
        {adapter.scenario.parties.map((party) => {
          const checked = state.selectedPartyIds.includes(party.id)
          return (
            <label key={party.id} className={checked ? 'party-card is-selected' : 'party-card'}>
              <input type="checkbox" checked={checked} onChange={() => onToggle(party.id)} aria-label={`Přizvat stranu ${party.name}`} disabled={blocked} />
              <span className="party-check" aria-hidden="true">{checked ? '✓' : ''}</span>
              <span className="party-main"><strong>{party.name}</strong><small>{party.position} · priorita: {party.priority}</small></span>
              <span className="party-seats"><b>{party.seats}</b><small>mandátů</small></span>
            </label>
          )
        })}
      </fieldset>
      <div className="coalition-toolbar">
        <p><strong aria-label="Počet mandátů není k dispozici">Nedostupné</strong> mandátů u stolu</p>
        <button type="button" className="button button-primary" onClick={onNegotiate} disabled={blocked}>Uzavřít dohodu <span aria-hidden="true">→</span></button>
      </div>
      {state.coalition && <div className="success-strip" role="status"><strong>{state.coalition.name}</strong> · {state.coalition.supportSeats} mandátů · {state.coalition.supportPercent}% sněmovny · kabinet {state.coalition.cabinetSeats} míst</div>}
    </section>
  )
}

function Legislation({ adapter, state, onEnact, blocked }: { readonly adapter: VerticalSliceAdapter; readonly state: GameState; readonly onEnact: () => void; readonly blocked: boolean }) {
  const budget = state.legislation?.budget ?? adapter.scenario.budgetPreview
  const events = state.legislation?.events ?? []
  return (
    <section className="content-section" aria-labelledby="legislation-heading">
      <div className="section-heading">
        <span className="section-index">05</span>
        <div>
          <p className="eyebrow">LEGISLATIVA / ROZPOČET</p>
          <h2 id="legislation-heading">Papír je připravený. Teď hlasování.</h2>
          <p className="section-copy">Projděte výbor, sněmovnu, senát a podpis. Rozpočtová část zůstává oddělená a bez senátní fáze.</p>
        </div>
      </div>
      <div className="legislation-grid">
        <article className="ledger-card">
          <div className="ledger-head"><span>Balíček rozpočtové stability</span><span className="status-pill">{state.legislation ? 'ENACTED' : 'NÁVRH'}</span></div>
          <div className="legislation-steps">
            {events.length > 0
              ? events.map((event) => <span key={`${event.phase}-${event.label}`} className="legislation-step"><i aria-hidden="true">✓</i>{event.label}</span>)
              : <span className="legislation-pending" role="status">Pipeline čeká na potvrzení návrhu.</span>}
          </div>
          <p className="integration-note">{state.legislation ? <>Deterministická pipeline: <code>{state.legislation.events.at(-1)?.rulePackId ?? 'ordinary-default'}</code></> : 'Návrh je připraven; výbor, komora, Senát a podpis se vyhodnotí po potvrzení.'}</p>
        </article>
        <article className="budget-card">
          <p className="eyebrow">ROZPOČTOVÝ NÁHLED</p>
          <strong>{CZK.format(budget.deficit)}</strong>
          <p>plánovaný schodek</p>
          <dl>
            <div><dt>Výdaje</dt><dd>{CZK.format(budget.spending)}</dd></div>
            <div><dt>Příjmy</dt><dd>{CZK.format(budget.revenue)}</dd></div>
          </dl>
        </article>
      </div>
      <button type="button" className="button button-primary" onClick={onEnact} disabled={blocked}>Vyhlásit a naplánovat zavedení <span aria-hidden="true">→</span></button>
    </section>
  )
}

function Media({ adapter, state, onPublish, blocked }: { readonly adapter: VerticalSliceAdapter; readonly state: GameState; readonly onPublish: () => void; readonly blocked: boolean }) {
  const implementationEvent = adapter.scenario.timeline.find((event) => event.id === 'implementation')
  const primaryActionLabel = state.phase === 'election' ? 'Vyhlásit volební výsledek' : 'Odeslat zprávu do voleb'
  return (
    <section className="content-section" aria-labelledby="media-heading">
      <div className="section-heading">
        <span className="section-index">06</span>
        <div>
          <p className="eyebrow">DOPAD / MÉDIA A PRŮZKUMY</p>
          <h2 id="media-heading">Co se stane, když se politika potká s lidmi?</h2>
          <p className="section-copy">Událost se zavede se zpožděním. Teprve potom se objeví první titulky a průzkum.</p>
        </div>
      </div>
      <div className="media-grid">
        <article className="media-card">
          <span className="media-tag">{adapter.scenario.media[0]?.verification ?? 'simulace'}</span>
          <p className="media-outlet">{adapter.scenario.media[0]?.outlet ?? 'Média'}</p>
          <h3>{adapter.scenario.media[0]?.headline ?? 'Mediální výstup není k dispozici'}</h3>
          <p>{adapter.scenario.media[0]?.summary ?? 'Žádný mediální záznam.'}</p>
          <small>Zdroj je součástí simulace MVP, nikoli ověřený živý feed.</small>
        </article>
        <article className="poll-card">
          <div className="poll-head"><div><p className="eyebrow">PRŮZKUM</p><h3>{adapter.scenario.poll.pollster}</h3></div><span>{adapter.scenario.poll.marginOfError}</span></div>
          <p className="poll-meta">{adapter.scenario.poll.fieldwork}</p>
          <ul className="poll-list">
            {adapter.scenario.poll.results.map((result) => <li key={result.label}><span>{result.label}</span><b>{result.share}%</b><span className="poll-bar"><i style={{ width: `${result.share}%` }} /></span></li>)}
          </ul>
        </article>
      </div>
      <div className="implementation-callout">
        <span className="callout-icon" aria-hidden="true">!</span>
            <p><strong>{implementationEvent ? formatDate(implementationEvent.date) : 'Termín není k dispozici'}</strong><br />{state.implementation?.label ?? implementationEvent?.label ?? 'Čeká se na zavedení rozhodnutí.'}</p>
      </div>
      <button type="button" className="button button-primary" onClick={onPublish} disabled={blocked}>{primaryActionLabel} <span aria-hidden="true">→</span></button>
    </section>
  )
}

function Election({ outcome, synthetic, onRestart }: { readonly outcome: ElectionOutcome | null; readonly synthetic?: SyntheticProjection | null; readonly onRestart: () => void }) {
  const election = synthetic?.election
  if (outcome === null && (election === undefined || election === null)) return <EmptyState onReset={onRestart} />
  if (outcome === null && election !== undefined && election !== null) {
    const rows = createSyntheticElectionRows(election)
    return <section className="content-section result-section" aria-labelledby="election-heading"><div className="section-heading"><span className="section-index">07</span><div><p className="eyebrow">VOLBY / VÝSLEDEK</p><h2 id="election-heading">Mandát se vrací voličům.</h2><p className="section-copy">Výsledek z neměnné projekce výpočetního modulu · syntetická testovací data · vítěz: {election.winner === 'player' ? 'Občanská obnova' : 'jiná strana'}.</p></div></div><div className="results-table" role="table" aria-label="Výsledky syntetických voleb"><div className="results-row results-header" role="row"><span>Strana</span><span>Podíl</span><span>Mandáty</span></div>{rows.map((row) => <div className="results-row" role="row" key={row.party}><span><strong>{row.party}</strong></span><span>{row.voteShare}%</span><b>{row.seats}</b></div>)}</div><div className="result-footer"><p><strong>Původ dat</strong><br /><code>synthetic-test</code> · projekce výpočetního modulu</p><button type="button" className="button button-secondary" onClick={onRestart}>Spustit znovu</button></div></section>
  }
  if (outcome === null) return <EmptyState onReset={onRestart} />
  return (
    <section className="content-section result-section" aria-labelledby="election-heading">
      <div className="section-heading">
        <span className="section-index">07</span>
        <div>
          <p className="eyebrow">VOLBY / VÝSLEDEK</p>
          <h2 id="election-heading">Mandát se vrací voličům.</h2>
          <p className="section-copy">{formatDate(outcome.date)} · {NUMBER.format(outcome.totalVotes)} hlasů · simulovaný přepočet {outcome.seats} mandátů.</p>
        </div>
      </div>
      <div className="results-table" role="table" aria-label="Výsledky voleb">
        <div className="results-row results-header" role="row"><span>Strana</span><span>Hlasy</span><span>Mandáty</span></div>
        {outcome.results.map((result) => <div className="results-row" role="row" key={result.label}><span><strong>{result.label}</strong>{!result.eligible && <small>pod prahem</small>}</span><span>{NUMBER.format(result.votes)}</span><b>{result.seats}</b></div>)}
      </div>
      <div className="result-footer"><p><strong>Replay marker</strong><br /><code>{replayMarker(MVP_SEED, ['election:resolved'])}</code></p><button type="button" className="button button-secondary" onClick={onRestart}>Spustit znovu</button></div>
    </section>
  )
}

export function GameApp() {
  const [adapter, setAdapter] = useState<VerticalSliceAdapter | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [workerRuntime, setWorkerRuntime] = useState<WorkerBackedRuntime | null>(null)
  const [workerState, setWorkerState] = useState<WorkerRuntimeState>({ status: 'idle' })
  const [projection, setProjection] = useState<ProjectionSnapshot | undefined>(undefined)
  const [pwaUpdateState, setPwaUpdateState] = useState<PwaUpdateState>({ status: 'ready' })
  const [saveState, setSaveState] = useState<GameSaveUiState>({ status: 'loading' })
  const [recoveryStatus, setRecoveryStatus] = useState<RecoveryStatus>('loading')
  const [recoveryError, setRecoveryError] = useState<string | null>(null)
  const [runtimeGeneration, setRuntimeGeneration] = useState(0)
  const [activeNavigation, setActiveNavigation] = useState<NavigationId>('overview')
  const [mobileNavOpen, setMobileNavOpen] = useState(false)
  const [state, dispatch] = useReducer(gameReducer, undefined, createInitialGameState)
  const gameStateRef = useRef(state)
  const pwaUpdateControllerRef = useRef<PwaUpdateController | null>(null)
  const saveRuntimeRef = useRef<GameSaveRuntime | null>(null)
  const expandedSaveRuntimeRef = useRef<ExpandedGameSaveRuntime | null>(null)
  const expandedReportRef = useRef<SimulationReport2 | null>(null)
  const expandedSaveLoadedRef = useRef(false)
  const saveLoadedRef = useRef(false)
  const hydratedStateRef = useRef<GameState | null>(null)
  const resetGenerationRef = useRef<number | null>(null)
  const recoveryGenerationRef = useRef(-1)
  const saveQueueRef = useRef<Promise<void>>(Promise.resolve())
  const menuButtonRef = useRef<HTMLButtonElement | null>(null)
  const navRef = useRef<HTMLElement | null>(null)
  const shellMainRef = useRef<HTMLDivElement | null>(null)
  const gameplayBusyRef = useRef(false)
  const updateBusyRef = useRef(false)
  const recoveryReadyRef = useRef(false)
  recoveryReadyRef.current = recoveryStatus === 'ready'
  gameStateRef.current = state

  useEffect(() => {
    setActiveNavigation(state.phase === 'briefing' ? 'overview' : 'agenda')
  }, [state.phase])

  useEffect(() => {
    window.scrollTo({ top: 0, left: 0, behavior: 'instant' })
  }, [activeNavigation])

  useEffect(() => {
    const shellMain = shellMainRef.current
    if (shellMain === null) return
    shellMain.inert = mobileNavOpen
    if (mobileNavOpen) shellMain.setAttribute('aria-hidden', 'true')
    else shellMain.removeAttribute('aria-hidden')
    return () => {
      shellMain.inert = false
      shellMain.removeAttribute('aria-hidden')
    }
  }, [mobileNavOpen])

  useEffect(() => {
    if (!mobileNavOpen) return
    const nav = navRef.current
    if (nav === null) return
    const focusable = () => Array.from(nav.querySelectorAll<HTMLButtonElement>('button:not(:disabled):not([hidden])')).filter((control) => {
      const style = getComputedStyle(control)
      return control.getAttribute('aria-hidden') !== 'true' && style.display !== 'none' && style.visibility !== 'hidden'
    })
    const focusFirst = () => focusable()[0]?.focus()
    const focusLast = () => focusable().at(-1)?.focus()
    const transitionDuration = Number.parseFloat(getComputedStyle(nav).transitionDuration) * 1000 || 0
    const focusTimer = window.setTimeout(focusFirst, transitionDuration + 16)
    const focusAfterTransition = (event: TransitionEvent) => {
      if (event.propertyName === 'transform') focusFirst()
    }
    const closeOnEscapeAndTrap = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setMobileNavOpen(false)
        window.setTimeout(() => menuButtonRef.current?.focus(), 0)
        return
      }
      if (event.key !== 'Tab') return
      const controls = focusable()
      if (controls.length === 0) return
      const first = controls[0]
      const last = controls.at(-1)
      if (!nav.contains(document.activeElement)) {
        event.preventDefault()
        if (event.shiftKey) focusLast()
        else focusFirst()
      } else if (event.shiftKey && document.activeElement === first) {
        event.preventDefault()
        focusLast()
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault()
        focusFirst()
      }
    }
    const redirectEscapedFocus = (event: FocusEvent) => {
      if (event.target instanceof Node && !nav.contains(event.target)) focusFirst()
    }
    nav.addEventListener('transitionend', focusAfterTransition)
    window.addEventListener('keydown', closeOnEscapeAndTrap)
    window.addEventListener('focusin', redirectEscapedFocus)
    return () => {
      window.clearTimeout(focusTimer)
      nav.removeEventListener('transitionend', focusAfterTransition)
      window.removeEventListener('keydown', closeOnEscapeAndTrap)
      window.removeEventListener('focusin', redirectEscapedFocus)
    }
  }, [mobileNavOpen])

  useEffect(() => {
    let mounted = true
    const runtime = new GameSaveRuntime({ validateImportedState })
    const expandedRuntime = new ExpandedGameSaveRuntime()
    saveRuntimeRef.current = runtime
    expandedSaveRuntimeRef.current = expandedRuntime
    saveLoadedRef.current = false
    expandedReportRef.current = null
    hydratedStateRef.current = null
    setRecoveryStatus('loading')
    setRecoveryError(null)
    setSaveState({ status: 'loading' })
    void runtime.load().then(async (saved) => {
      const expandedSaved = await expandedRuntime.load()
      if (!mounted) return
      const resetRequested = resetGenerationRef.current === runtimeGeneration
      expandedReportRef.current = resetRequested ? null : expandedSaved
      hydratedStateRef.current = resetRequested || expandedSaved !== null ? null : saved
      if (resetRequested) {
        dispatch({ type: 'reset' })
        await runtime.save(createInitialGameState())
      } else if (expandedSaved === null && saved !== null) {
        dispatch({ type: 'hydrate', state: saved })
      }
      if (!mounted) return
      saveLoadedRef.current = true
      expandedSaveLoadedRef.current = true
      setSaveState({ status: 'ready' })
    }).catch((error: unknown) => {
      if (!mounted) return
      setSaveState({ status: 'error', message: error instanceof Error ? error.message : 'Save se nepodařilo načíst.' })
      setRecoveryStatus('error')
      setRecoveryError(error instanceof Error ? error.message : 'Save se nepodařilo načíst.')
    })
    return () => {
      mounted = false
      if (saveRuntimeRef.current === runtime) saveRuntimeRef.current = null
      if (expandedSaveRuntimeRef.current === expandedRuntime) expandedSaveRuntimeRef.current = null
      saveLoadedRef.current = false
      expandedSaveLoadedRef.current = false
      expandedReportRef.current = null
      hydratedStateRef.current = null
      runtime.close()
      expandedRuntime.close()
    }
  }, [runtimeGeneration])

  useEffect(() => {
    if (!saveLoadedRef.current || !expandedSaveLoadedRef.current || workerRuntime === null || recoveryGenerationRef.current === runtimeGeneration) return
    recoveryGenerationRef.current = runtimeGeneration
    const saved = hydratedStateRef.current
    const expandedSaved = expandedReportRef.current
    if (saved === null && expandedSaved === null) {
      setRecoveryStatus('ready')
      return
    }
    setRecoveryStatus('replaying')
    // Controls are blocked while replay is in progress; a replay error is explicit.
    const replay = expandedSaved === null
      ? replayPersistedSyntheticActions(workerRuntime, saved!)
      : replayExpandedPlan(workerRuntime, expandedSaved.plan)
    void replay.then(() => {
      setRecoveryStatus('ready')
    }).catch((error: unknown) => {
      setRecoveryStatus('error')
      setRecoveryError(error instanceof Error ? error.message : 'Obnova save se nepodařila.')
    })
  }, [workerRuntime, runtimeGeneration, saveState])

  const persistState = (nextState: GameState): void => {
    const runtime = saveRuntimeRef.current
    if (runtime === null) {
      setSaveState({ status: 'error', message: 'Save runtime není připravený.' })
      return
    }
    setSaveState({ status: 'saving' })
    const operation = saveQueueRef.current.then(() => runtime.save(nextState))
    saveQueueRef.current = operation.then(() => undefined, () => undefined)
    void operation.then(() => {
      setSaveState({ status: 'ready' })
    }).catch((error: unknown) => {
      setSaveState({ status: 'error', message: error instanceof Error ? error.message : 'Save se nepodařil.' })
    })
  }

  useEffect(() => {
    if (!saveLoadedRef.current || recoveryStatus !== 'ready') return
    persistState(state)
  }, [state, runtimeGeneration])

  const persistExpandedReport = (report: SimulationReport2): void => {
    const runtime = expandedSaveRuntimeRef.current
    if (runtime === null || !expandedSaveLoadedRef.current) {
      setSaveState({ status: 'error', message: 'V3 save runtime není připravený.' })
      return
    }
    setSaveState({ status: 'saving' })
    const operation = saveQueueRef.current.then(() => runtime.save(report))
    saveQueueRef.current = operation.then(() => undefined, () => undefined)
    void operation.then(() => {
      setSaveState({ status: 'ready' })
    }).catch((error: unknown) => {
      setSaveState({ status: 'error', message: error instanceof Error ? error.message : 'V3 save se nepodařil.' })
    })
  }

  useEffect(() => {
    let mounted = true
    const runtime = createWorkerBackedRuntime({
      seed: MVP_SEED,
      initialDate: '1993-02-02',
      issuedAt: '2026-08-13T00:00:00.000Z',
    })
    const unsubscribe = runtime.subscribe((next) => {
      if (mounted) setWorkerState(next)
    })
    const unsubscribeProjection = runtime.subscribeProjection((next) => {
      if (mounted) {
        setProjection(next)
      }
    })
    setWorkerRuntime(runtime)
    setWorkerState(runtime.getState())
    setProjection(runtime.getProjection())
    try {
      setAdapter(createVerticalSliceAdapter(HISTORICAL_RESEARCH_CATALOG))
      setLoadError(null)
    } catch (error) {
      if (mounted) setLoadError(error instanceof Error ? error.message : 'Neznámá chyba integrace.')
    }
    return () => {
      mounted = false
      unsubscribe()
      unsubscribeProjection()
      runtime.close()
    }
  }, [runtimeGeneration])

  useEffect(() => {
    let mounted = true
    let unsubscribe: () => void = () => {}
    let controller: PwaUpdateController | null = null
    void registerPwaServiceWorker().then((registration) => {
      if (!mounted) return
      if (registration === null) {
        setPwaUpdateState({ status: 'error', message: 'PWA není v tomto browseru dostupná.' })
        return
      }
      const createdController = createPwaUpdateController(registration, {
        serviceWorker: navigator.serviceWorker,
        saveForUpdate: createSaveForUpdate(() => gameStateRef.current, undefined, {
          save: async (currentState) => {
            if (!recoveryReadyRef.current || gameplayBusyRef.current) throw new Error('Nejdřív dokončete probíhající herní akci nebo import.')
            const expandedReport = expandedReportRef.current
            const expandedRuntime = expandedSaveRuntimeRef.current
            if (expandedReport !== null && expandedRuntime !== null) {
              await expandedRuntime.save(expandedReport)
              return
            }
            const runtime = saveRuntimeRef.current
            if (runtime === null) throw new Error('Save runtime není připravený.')
            await runtime.save(currentState)
          },
        }),
      })
      controller = createdController
      pwaUpdateControllerRef.current = createdController
      unsubscribe = createdController.subscribe((next) => {
        if (mounted) {
          updateBusyRef.current = next.status === 'saving' || next.status === 'activating'
          setPwaUpdateState(next)
        }
      })
    }).catch(() => {
      if (mounted) setPwaUpdateState({ status: 'error', message: 'PWA se nepodařilo aktivovat.' })
    })
    return () => {
      mounted = false
      unsubscribe()
      controller?.dispose()
      pwaUpdateControllerRef.current = null
    }
  }, [])

  const retry = () => {
    setAdapter(null)
    setLoadError(null)
    setWorkerRuntime(null)
    setWorkerState({ status: 'idle' })
    setProjection(undefined)
    recoveryGenerationRef.current = -1
    setRecoveryStatus('loading')
    setRecoveryError(null)
    dispatch({ type: 'retry' })
    setRuntimeGeneration((generation) => generation + 1)
  }

  const reset = () => {
    if (gameplayBusyRef.current || updateBusyRef.current) return
    recoveryReadyRef.current = false
    const plan = createRestartPlan(runtimeGeneration)
    resetGenerationRef.current = plan.runtimeGeneration
    hydratedStateRef.current = null
    expandedReportRef.current = null
    setWorkerRuntime(null)
    setWorkerState({ status: 'idle' })
    setProjection(undefined)
    setRecoveryStatus('loading')
    setRecoveryError(null)
    dispatch({ type: 'reset' })
    setRuntimeGeneration(plan.runtimeGeneration)
  }
  const dispatchSynthetic = async (actions: readonly (AppAction | TrustedExpandedAction)[]): Promise<boolean> => {
    const runtime = workerRuntime
    if (recoveryStatus !== 'ready' || runtime === null || workerState.status === 'dispatching' || gameplayBusyRef.current || updateBusyRef.current || pwaUpdateState.status === 'saving' || pwaUpdateState.status === 'activating') return false
    gameplayBusyRef.current = true
    try {
      for (const action of actions) {
        const accepted = await runtime.dispatchAction(action)
        if (!accepted) return false
        const committed = runtime.getProjection()
        if (committed?.campaign !== undefined && action.type !== 'expanded-action') {
          const update = { type: 'campaign-commit' as const, projection: committed.campaign, action }
          gameStateRef.current = gameReducer(gameStateRef.current, update)
          dispatch(update)
        } else if (committed?.synthetic !== undefined && action.type !== 'expanded-action') {
          const update = { type: 'worker-commit' as const, projection: committed.synthetic, action: `action-v1:${serializeTrustedAction(action)}` }
          gameStateRef.current = gameReducer(gameStateRef.current, update)
          dispatch(update)
        } else if (committed?.expanded !== undefined && action.type === 'expanded-action') {
          const previous = expandedReportRef.current
          const plan: SimulationPlan2 = previous === null
            ? { schemaVersion: 2, provenance: 'simulated', origin: { seed: MVP_SEED, initialDate: '1993-02-02', mode: committed.expanded.simulation.mode }, identity: committed.expanded.identity, actions: [action] }
            : { ...previous.plan, actions: [...previous.plan.actions, action] }
          const replay = runSimulation2(plan)
          if (replay.status === 'rejected') return false
          expandedReportRef.current = replay
          persistExpandedReport(replay)
        }
      }
      return true
    } finally {
      gameplayBusyRef.current = false
    }
  }
  const openAgenda = (mode: NewGameChoice = 'mandate') => {
    const legacyStartAction = mode === 'standard' ? createTrustedAction('campaign-action', 'start', mode) : undefined
    const action = mode !== 'standard'
      ? createTrustedExpandedAction({ type: 'expanded-action', schemaVersion: 1, rulesId: 'fictional-republic-3.0.0', action: { kind: 'start', mode, scenarioId: `fictional-expanded-3.0.0-${mode}` } })
      : state.actions.length === 0 ? legacyStartAction! : createTrustedAction('synthetic-open-agenda')
    void dispatchSynthetic([action]).then((opened) => {
      if (opened) setActiveNavigation('agenda')
    })
  }
  const startBriefing = () => openAgenda()

  const workerError = workerState.status === 'error' ? workerState.message : undefined
  const integrationError = loadError ?? recoveryError ?? (workerError !== undefined && projection === undefined ? workerError : null)
  const gameplayBlocked = recoveryStatus !== 'ready' || workerState.status === 'dispatching' || pwaUpdateState.status === 'saving' || pwaUpdateState.status === 'activating'
  const confirmPwaUpdate = () => {
    if (gameplayBlocked || gameplayBusyRef.current || saveState.status === 'loading' || saveState.status === 'saving') return
    const controller = pwaUpdateControllerRef.current
    if (controller === null) {
      setPwaUpdateState({ status: 'error', message: 'Aktualizace není v tomto browseru dostupná.' })
      return
    }
    updateBusyRef.current = true
    void controller.confirmAndActivate()
  }

  const saveNow = () => {
    const expandedReport = expandedReportRef.current
    if (expandedReport !== null) persistExpandedReport(expandedReport)
    else persistState(gameStateRef.current)
  }
  const exportSave = () => {
    const expandedReport = expandedReportRef.current
    const expandedRuntime = expandedSaveRuntimeRef.current
    if (expandedReport !== null && expandedRuntime !== null) {
      try {
        const bytes = expandedRuntime.export(expandedReport)
        const blob = new Blob([new Uint8Array(bytes)], { type: 'application/json' })
        const url = URL.createObjectURL(blob)
        const anchor = document.createElement('a')
        anchor.href = url
        anchor.download = 'koryto26-save-v3.json'
        anchor.click()
        URL.revokeObjectURL(url)
        setSaveState({ status: 'ready' })
      } catch (error: unknown) {
        setSaveState({ status: 'error', message: error instanceof Error ? error.message : 'V3 export se nepodařil.' })
      }
      return
    }
    const runtime = saveRuntimeRef.current
    if (runtime === null) {
      setSaveState({ status: 'error', message: 'Save runtime není připravený.' })
      return
    }
    try {
      const bytes = runtime.export(gameStateRef.current)
      const blob = new Blob([new Uint8Array(bytes)], { type: 'application/json' })
      const url = URL.createObjectURL(blob)
      const anchor = document.createElement('a')
      anchor.href = url
      anchor.download = 'koryto26-save.json'
      anchor.click()
      URL.revokeObjectURL(url)
      setSaveState({ status: 'ready' })
    } catch (error: unknown) {
      setSaveState({ status: 'error', message: error instanceof Error ? error.message : 'Export se nepodařil.' })
    }
  }
  const importSave = (file: File) => {
    const runtime = saveRuntimeRef.current
    const expandedRuntime = expandedSaveRuntimeRef.current
    if (runtime === null && expandedRuntime === null) {
      setSaveState({ status: 'error', message: 'Save runtime není připravený.' })
      return
    }
    if (file.size > SAVE_RESOURCE_LIMITS.encodedBytes) {
      setSaveState({ status: 'error', message: 'Importovaný save překročil bezpečnostní limit zdrojů.' })
      return
    }
    if (gameplayBusyRef.current || updateBusyRef.current || recoveryStatus !== 'ready') return
    gameplayBusyRef.current = true
    setRecoveryStatus('replaying')
    setSaveState({ status: 'saving' })
    type ImportedSave = { readonly kind: 'expanded'; readonly report: SimulationReport2 } | { readonly kind: 'legacy'; readonly state: GameState }
    void file.arrayBuffer().then((buffer): Promise<ImportedSave> => {
      const bytes = new Uint8Array(buffer)
      let expanded = false
      if (expandedRuntime !== null) {
        try { decodeExpandedSave(bytes); expanded = true } catch { expanded = false }
      }
      if (expanded && expandedRuntime !== null) return expandedRuntime.import(bytes).then((report) => ({ kind: 'expanded' as const, report }))
      if (runtime === null) throw new Error('Legacy save runtime není připravený.')
      preflightImportedSave(bytes)
      return runtime.import(bytes).then((state) => ({ kind: 'legacy' as const, state }))
    }).then((imported) => {
      if (imported.kind === 'expanded') {
        expandedReportRef.current = imported.report
        hydratedStateRef.current = null
        dispatch({ type: 'reset' })
      } else {
        expandedReportRef.current = null
        gameStateRef.current = imported.state
        dispatch({ type: 'hydrate', state: imported.state })
      }
      setWorkerRuntime(null)
      setWorkerState({ status: 'idle' })
      setProjection(undefined)
      recoveryGenerationRef.current = -1
      setRecoveryStatus('loading')
      setRuntimeGeneration((generation) => generation + 1)
      setSaveState({ status: 'ready' })
    }).catch((error: unknown) => {
      setSaveState({ status: 'error', message: error instanceof Error ? error.message : 'Import se nepodařil.' })
      setRecoveryStatus('ready')
    }).finally(() => { gameplayBusyRef.current = false })
  }

  const closeMobileNav = () => {
    const wasOpen = mobileNavOpen
    setMobileNavOpen(false)
    if (!wasOpen) return
    window.setTimeout(() => menuButtonRef.current?.focus(), 0)
  }

  const navigate = (id: NavigationId) => {
    if (id === 'agenda' && state.phase === 'briefing') {
      if (projection === undefined) {
        openAgenda()
        closeMobileNav()
        return
      }
    }
    if (id === 'agenda') setActiveNavigation('agenda')
    setActiveNavigation(id)
    closeMobileNav()
  }

  return (
    <div className="app-shell">
      <div className="shell-layout">
            <ShellNavigation active={activeNavigation} open={mobileNavOpen} onNavigate={navigate} onClose={closeMobileNav} navRef={navRef} campaign={projection?.campaign} expanded={projection?.expanded} />
        <div ref={shellMainRef} className="shell-main">
          <PwaUpdateBanner state={pwaUpdateState} onActivate={confirmPwaUpdate} blocked={gameplayBlocked || saveState.status === 'loading' || saveState.status === 'saving'} />
          {adapter ? <TopBar state={state} seed={adapter.scenario.seed} scenarioDate={adapter.scenario.startDate} snapshot={projection} workerState={workerState} saveState={saveState} pwaState={pwaUpdateState} onMenuToggle={() => setMobileNavOpen((open) => !open)} menuOpen={mobileNavOpen} menuButtonRef={menuButtonRef} /> : <header className="topbar"><button ref={menuButtonRef} type="button" className="menu-toggle button button-secondary" aria-expanded={mobileNavOpen} aria-controls="main-navigation" onClick={() => setMobileNavOpen((open) => !open)}>Menu</button><div className="brand-lockup"><span className="brand-mark" aria-hidden="true">K</span><div><p className="eyebrow">KORYTO26 / PRVNÍ MANDÁT</p><p className="brand-name">Kormidlo republiky</p></div></div></header>}
          <main className="app-content" id="main-content" aria-labelledby="current-view-heading">
            <p className="sr-only" id="current-view-heading">{getCurrentViewLabel(activeNavigation, state.phase)}</p>
             <WorkerErrorNotice state={workerState} />
            {integrationError ? <ErrorState message={integrationError} onRetry={retry} /> : adapter === null ? <LoadingState /> : <>
              {projection?.expanded !== undefined ? <ExpandedCampaignPanel projection={projection.expanded} snapshot={projection} activeView={activeNavigation} busy={gameplayBlocked} error={workerError} onNavigate={navigate} onAction={(action) => { void dispatchSynthetic([action]) }} onRestart={reset} /> : projection?.campaign !== undefined ? <>{projection.campaign.schemaVersion === 2 ? <MandatePanel campaign={projection.campaign} snapshot={projection} onNavigate={navigate} view={activeNavigation === 'media' ? 'public' : activeNavigation} busy={gameplayBlocked} error={workerError} onAction={(intent, choice) => { void dispatchSynthetic([createTrustedAction('campaign-action', intent, choice)]) }} onRestart={reset} /> : <CampaignPanel campaign={projection.campaign} snapshot={projection} onNavigate={navigate} view={activeNavigation === 'media' ? 'public' : activeNavigation} busy={gameplayBlocked} error={workerError} onAction={(intent, choice) => { void dispatchSynthetic([createTrustedAction('campaign-action', intent, choice)]) }} onRestart={reset} />}{activeNavigation === 'more' && <details className="campaign-detail"><summary>Historické podklady · oddělené od fiktivní kampaně</summary><p>Tento katalog uchovává zdrojované české historické údaje. Neurčuje pravidla ani výsledky právě hrané fiktivní kampaně.</p><ResearchPoliticsPanel catalog={adapter.scenario.researchCatalog} /><ResearchEconomyPanel catalog={adapter.scenario.researchCatalog} /><ResearchMediaPanel catalog={adapter.scenario.researchCatalog} /></details>}</> : state.actions.length === 0 ? <section className="content-section campaign-intro" aria-labelledby="campaign-intro-heading">
                <div className="intro-briefing"><p className="eyebrow">OPERAČNÍ CENTRUM / NOVÁ KAMPAŇ</p><div className="intro-wordmark" aria-hidden="true">KORYTO<span>26</span></div>
                  <p className="intro-tagline">Moc je jen začátek.</p>
                  <h1 id="campaign-intro-heading">Váš mandát. Vaše rozhodnutí.</h1>
                  <p>Vyberte si krátký úvod, roční mandát, krizový scénář nebo několik volebních období. Získejte spojence, prosazujte své priority a ustůjte následky.</p>
                  <a className="button button-primary intro-play" href="#new-game-selection">Vybrat hru <span aria-hidden="true">→</span></a>
                  {recoveryStatus !== 'ready' && <p role="status">Obnovuji ověřenou herní pozici…</p>}
                  <p className="intro-disclaimer">Fiktivní republika · tahová strategie · ukládání do zařízení</p>
                </div>
                <div className="intro-map"><TacticalMap snapshot={undefined} fictional pending={false} stale={false} /><div className="intro-objectives"><div><CommandIcon name="politics" /><span>01 / SPOJENCI</span><strong>Sestavte většinu</strong></div><div><CommandIcon name="state" /><span>02 / ROZHODNUTÍ</span><strong>Veďte republiku</strong></div><div><CommandIcon name="media" /><span>03 / VOLBY</span><strong>Obhajte mandát</strong></div></div><p className="intro-map-note">Strany i ekonomika jsou fiktivní. Vaše rozhodnutí ovlivňují průběh kampaně; výhra není předem daná.</p></div>
                <div className="intro-mode-selection" id="new-game-selection"><NewGamePanel busy={gameplayBlocked} onStart={openAgenda} embedded /></div>
              </section> : <>
              {activeNavigation === 'agenda' && <div className="agenda-telemetry"><Overview snapshot={projection} runtimeStatus={workerState.status} workerError={workerError} /></div>}
              <aside className="situation-panel" aria-labelledby="situation-heading">
                <div className="situation-copy"><p className="eyebrow">AKTUÁLNÍ SITUACE</p><h2 id="situation-heading">Nová propojená kampaň</h2><p>Tato pozice pochází ze starší ukázky. Nová kampaň propojuje vaše rozhodnutí s financemi, podporou obyvatel a volbami. Původní pozici si můžete exportovat.</p><button type="button" className="button button-primary" onClick={reset} disabled={gameplayBlocked}><span aria-hidden="true">▶</span>Nová propojená kampaň<span aria-hidden="true">›</span></button></div>
                <div className="situation-map"><TacticalMap snapshot={projection} fictional pending={workerState.status === 'dispatching'} stale={workerState.status === 'error'} /></div>
              </aside>
              {activeNavigation === 'overview' && <OverviewView adapter={adapter} state={state} onContinue={startBriefing} onNavigate={navigate} opening={workerState.status === 'dispatching'} blocked={gameplayBlocked} projectionAvailable={projection !== undefined} snapshot={projection} stale={workerState.status === 'error'}>
                {activeNavigation === 'overview' && (state.phase === 'briefing' || projection !== undefined) && <Overview snapshot={projection} runtimeStatus={workerState.status} workerError={workerError} />}
              </OverviewView>}
              {activeNavigation === 'agenda' && <GameProgress phase={state.phase} />}
              {activeNavigation === 'state' && <StateView adapter={adapter} />}
              {activeNavigation === 'politics' && <PoliticsView adapter={adapter} state={state} />}
              {activeNavigation === 'media' && <PublicView adapter={adapter} state={state} />}
              {activeNavigation === 'more' && <MoreView adapter={adapter} state={state} />}
                  {activeNavigation === 'agenda' && state.phase === 'briefing' && <Briefing adapter={adapter} onContinue={startBriefing} opening={workerState.status === 'dispatching'} blocked={gameplayBlocked} />}
                  {activeNavigation === 'agenda' && state.phase === 'agenda' && <Agenda adapter={adapter} blocked={gameplayBlocked} onSelect={(decisionId) => { dispatch({ type: 'select-decision-pending', decisionId }); void dispatchSynthetic([createTrustedAction('synthetic-open-negotiation')]) }} />}
                  {activeNavigation === 'agenda' && state.phase === 'coalition' && <Coalition adapter={adapter} state={state} blocked={gameplayBlocked} onToggle={(partyId) => dispatch({ type: 'toggle-party', partyId })} onNegotiate={() => void dispatchSynthetic([createTrustedAction('synthetic-make-offer', 'offer-budget', 'government', 'budget stability'), createTrustedAction('synthetic-respond-offer', 'accepted')])} />}
                  {activeNavigation === 'agenda' && state.phase === 'legislation' && <Legislation adapter={adapter} state={state} blocked={gameplayBlocked} onEnact={() => void dispatchSynthetic([createTrustedAction('synthetic-propose-legislation', 'legislation-2026-stability', 'Balíček rozpočtové stability'), createTrustedAction('synthetic-approve-legislation')])} />}
                  {activeNavigation === 'agenda' && state.phase === 'implementation' && <ImplementationView adapter={adapter} state={state} blocked={gameplayBlocked} onImplement={() => void dispatchSynthetic([createTrustedAction('synthetic-advance-time', 7), createTrustedAction('synthetic-implement')])} />}
                    {activeNavigation === 'agenda' && state.phase === 'media' && <Media adapter={adapter} state={state} blocked={gameplayBlocked} onPublish={() => void dispatchSynthetic([createTrustedAction('synthetic-publish-media', 'media-2026-stability', 'Vláda získala podporu pro stabilizační balíček'), createTrustedAction('synthetic-publish-poll', 'poll-2026-may', 'reform', 38, 2.8), createTrustedAction('synthetic-start-election')])} />}
                    {activeNavigation === 'agenda' && (state.phase === 'election' || state.phase === 'complete') && (state.phase === 'election' ? <Media adapter={adapter} state={state} blocked={gameplayBlocked} onPublish={() => void dispatchSynthetic([createTrustedAction('synthetic-resolve-election', 42, 35, 23)])} /> : <Election outcome={state.election} synthetic={projection?.synthetic} onRestart={reset} />)}
              {activeNavigation === 'agenda' && state.phase !== 'complete' && <Timeline adapter={adapter} state={state} />}
              </>}
          {state.error && <div className="inline-error" role="alert">{state.error}<button type="button" aria-label="Skrýt chybové hlášení" onClick={() => dispatch({ type: 'retry' })}>Skrýt chybu</button></div>}
            </>}
            <SaveControls state={state} saveRuntime={saveRuntimeRef.current} expandedReport={expandedReportRef.current} expandedSaveRuntime={expandedSaveRuntimeRef.current} saveState={saveState} onSave={saveNow} onExport={exportSave} onImport={importSave} blocked={gameplayBlocked} />
          </main>
          <footer className="app-footer"><span>KORYTO26 · Politická strategie</span><span>Fiktivní kampaň · herní simulace</span></footer>
          <nav className="game-mobile-nav" aria-label="Rychlá herní navigace">{NAV_ITEMS.filter((item) => item.id !== 'state').map((item) => <button type="button" key={item.id} aria-label={`Rychle otevřít: ${item.label}`} aria-current={activeNavigation === item.id ? 'page' : undefined} onClick={() => navigate(item.id)}><CommandIcon name={item.id} /><span>{item.id === 'media' ? 'Média' : item.label}</span></button>)}</nav>
        </div>
      </div>
    </div>
  )
}

type KorytoGlobal = typeof globalThis & { __KORYTO26_REACT_ROOT__?: ReturnType<typeof createRoot> }
const korytoGlobal = globalThis as KorytoGlobal
const reactRoot = korytoGlobal.__KORYTO26_REACT_ROOT__ ?? createRoot(document.getElementById('root')!)
korytoGlobal.__KORYTO26_REACT_ROOT__ = reactRoot
reactRoot.render(
  <StrictMode>
    <GameApp />
  </StrictMode>,
)
