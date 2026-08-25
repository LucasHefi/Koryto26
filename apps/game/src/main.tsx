import { StrictMode, useEffect, useReducer, useRef, useState, type RefObject } from 'react'
import { createRoot } from 'react-dom/client'
import { createVerticalSliceAdapter, MVP_SEED, type ElectionOutcome, type VerticalSliceAdapter } from './integration-adapter'
import { createInitialGameState, gameReducer, replayMarker, type GameState } from './game-model'
import { createSaveForUpdate } from './pwa-save'
import { createPwaUpdateController, registerPwaServiceWorker, type PwaUpdateController, type PwaUpdateState } from './pwa-update'
import { createWorkerBackedRuntime, type WorkerBackedRuntime, type WorkerRuntimeState } from './worker-runtime'
import { GameSaveRuntime } from './game-save'
import { SAVE_RESOURCE_LIMITS } from '../../../packages/save-io/src/index.ts'
import type { ProjectionMetric, ProjectionSnapshot } from '../../../packages/app-integration/src/projection.ts'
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
      <p>Ověřuji deterministický plán událostí a připravuji podklady pro rozhodnutí.</p>
      <div className="skeleton-line" aria-hidden="true" />
      <div className="skeleton-line short" aria-hidden="true" />
    </section>
  )
}

function ErrorState({ message, onRetry }: { readonly message: string; readonly onRetry: () => void }) {
  return (
    <section className="state-card state-card-error" role="alert">
      <span className="state-kicker">INTEGRACE NEDOSTUPNÁ</span>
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
      <div className="overview-kpi-head"><span className="kpi-label">{definition.label}</span><span className="kpi-status">{overviewStatus}</span></div>
      <strong className="kpi-value">{unavailable || metric?.value === undefined ? 'Nedostupné' : `${new Intl.NumberFormat('cs-CZ').format(metric.value)} ${presentationUnit}`}</strong>
      <p className="kpi-meta">Jednotka: {presentationUnit} · období: {period} · platnost: {validity} · {direction}</p>
      <p className="kpi-provenance">Původ metriky: {metricProvenance} · původ projekce: {snapshot?.provenance ?? 'unavailable'} · nejistota: {snapshot?.uncertainty ?? 'unavailable'}</p>
      <details id={detailId} className="overview-kpi-detail">
        <summary>Vysvětlit indikátor</summary>
        <dl>
          <div><dt>Co se změnilo?</dt><dd>{unavailable ? 'Ověřená hodnota není k dispozici.' : `${direction}.`}</dd></div>
          <div><dt>Proč se to změnilo?</dt><dd>{cause}</dd></div>
          <div><dt>Kdy se projeví další dopad?</dt><dd>Další dopad není poskytnut projekcí.</dd></div>
          <div><dt>Jak jistý je výpočet?</dt><dd>{snapshot?.uncertainty ?? 'Nejistota není k dispozici.'}</dd></div>
          <div><dt>Co může hráč udělat?</dt><dd>{unavailable ? 'Počkat na typed projekci; UI hodnotu nedopočítává. stale snapshot se nevydává za aktuální.' : 'Rozhodnutí v Agendě může ovlivnit další worker tick.'}</dd></div>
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
      <div className="section-heading"><span className="section-index">01</span><div><p className="eyebrow">PŘEHLED / STAV REPUBLIKY</p><h1 id="projection-overview-heading">Česká republika na první pohled.</h1><p className="section-copy">Živá projekce z workeru. Hodnoty nejsou dopočítávané ve frontendu.</p></div></div>
      <div className={`overview-status overview-status-${status}`} role="status" aria-live="polite">{status === 'pending' ? (snapshot ? `Čekám na novou projekci · zachován snapshot ${snapshot.date}` : 'Čekám na worker projekci…') : status === 'stale' ? `Zobrazuji poslední platný snapshot · ${snapshot?.date}` : snapshot ? `Nová projekce · ${snapshot.date} · sekvence ${snapshot.sequence}` : runtimeStatus === 'error' ? 'Projekce je v chybě.' : 'Projekce zatím není k dispozici.'}</div>
      {status === 'stale' && workerError !== undefined && <p className="overview-worker-error" role="alert">Worker: {workerError}</p>}
      <div className="overview-grid">{OVERVIEW_KPIS.map((definition) => <OverviewMetric key={definition.id} definition={definition} metric={metrics?.find((metric) => metric.id === definition.id)} snapshot={snapshot} runtimeStatus={runtimeStatus} />)}</div>
    </section>
  )
}

function WorkerStatus({ state }: { readonly state: WorkerRuntimeState }) {
  if (state.status === 'idle') return <span className="worker-status" role="status">Worker čeká na první akci</span>
  if (state.status === 'dispatching') return <span className="worker-status is-busy" role="status" aria-live="polite">Worker ověřuje agendu…</span>
  if (state.status === 'error') return <span className="worker-status is-error" role="alert">Worker: {state.message}</span>
  return <span className="worker-status is-ready" role="status" title={`State hash: ${state.stateHash}`}>Worker ready · {state.date}</span>
}

function WorkerErrorNotice({ state }: { readonly state: WorkerRuntimeState }) {
  if (state.status !== 'error') return null
  return <div className="inline-error" role="alert">Workerová akce se nepodařila: {state.message}</div>
}

function PwaUpdateBanner({ state, onActivate }: { readonly state: PwaUpdateState; readonly onActivate: () => void }) {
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
      {state.status === 'available' && <button type="button" className="button button-secondary" onClick={onActivate}>Uložit a aktualizovat</button>}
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

function ShellNavigation({ active, open, onNavigate, onClose, navRef }: { readonly active: NavigationId; readonly open: boolean; readonly onNavigate: (id: NavigationId) => void; readonly onClose: () => void; readonly navRef: RefObject<HTMLElement | null> }) {
  return (
    <>
      <nav id="main-navigation" ref={navRef} className={open ? 'shell-nav is-open' : 'shell-nav'} aria-label="Hlavní navigace" role={open ? 'dialog' : undefined} aria-modal={open ? true : undefined}>
      <div className="shell-nav-heading">
        <span className="eyebrow">COMMAND CENTRUM</span>
        <span className="shell-nav-status">Lokální MVP</span>
      </div>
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
                  <span>{item.label}</span>
                </button>
              </li>
        ))}
      </ul>
      <p className="shell-nav-note">Sekce zobrazují pouze ověřené podklady aktuální simulace.</p>
      </nav>
      {open && <div className="shell-nav-backdrop" aria-hidden="true" tabIndex={-1} onClick={onClose} style={{ position: 'fixed', inset: 0, zIndex: 9, border: 0, background: 'transparent' }} />}
    </>
  )
}

function TopBar({ state, seed, workerState, saveState, pwaState, onMenuToggle, menuOpen, menuButtonRef }: { readonly state: GameState; readonly seed: number; readonly workerState: WorkerRuntimeState; readonly saveState: GameSaveUiState; readonly pwaState: PwaUpdateState; readonly onMenuToggle: () => void; readonly menuOpen: boolean; readonly menuButtonRef: RefObject<HTMLButtonElement | null> }) {
  const workerDate = workerState.status === 'ready' ? workerState.date : null
  const saveLabel = saveState.status === 'loading' ? 'Save se načítá' : saveState.status === 'saving' ? 'Save se ukládá' : saveState.status === 'error' ? 'Save chyba' : 'Save připraven'
  const updateLabel = pwaState.status === 'available' ? 'Nová verze' : pwaState.status === 'error' ? 'Update chyba' : 'Aktuální verze'
  return (
    <header className="topbar">
      <button ref={menuButtonRef} type="button" className="menu-toggle button button-secondary" aria-expanded={menuOpen} aria-controls="main-navigation" onClick={onMenuToggle}>
        <span aria-hidden="true">☰</span> Menu
      </button>
      <div className="brand-lockup">
        <span className="brand-mark" aria-hidden="true">K</span>
        <div>
          <p className="eyebrow">KORYTO26 / PRVNÍ MANDÁT</p>
          <p className="brand-name">Kormidlo republiky</p>
        </div>
      </div>
      <div className="topbar-meta">
        <span className="utility-date">{workerDate === null ? 'Datum se načítá' : formatDate(workerDate)}</span>
        <PhaseLabel phase={state.phase} />
        <WorkerStatus state={workerState} />
        <span className="utility-status" role="status">{saveLabel}</span>
        <span className="utility-status">{updateLabel}</span>
        <span className="replay-badge" title="Deterministický marker pro opakování stejné sekvence">
          <span aria-hidden="true">↻</span> {replayMarker(seed, state.actions)}
        </span>
      </div>
    </header>
  )
}

type GameSaveUiState =
  | { readonly status: 'loading' | 'ready' | 'saving' }
  | { readonly status: 'error'; readonly message: string }

function SaveControls({
  state,
  saveRuntime,
  saveState,
  onSave,
  onExport,
  onImport,
}: {
  readonly state: GameState
  readonly saveRuntime: GameSaveRuntime | null
  readonly saveState: GameSaveUiState
  readonly onSave: () => void
  readonly onExport: () => void
  readonly onImport: (file: File) => void
}) {
  const busy = saveState.status === 'loading' || saveState.status === 'saving' || saveRuntime === null
  const statusLabel = saveState.status === 'loading'
    ? 'Načítám save…'
    : saveState.status === 'saving'
      ? 'Ukládám do IndexedDB…'
      : saveState.status === 'error'
        ? `Save chyba: ${saveState.message}`
        : `Save připraven · ${state.actions.length} akcí`
  return (
    <section className="save-controls" aria-label="Uložení hry">
      <div className="save-controls-copy">
        <span className="eyebrow">SAVE / INDEXEDDB</span>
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

function OverviewView({ adapter, state, onContinue, opening }: { readonly adapter: VerticalSliceAdapter; readonly state: GameState; readonly onContinue: () => void; readonly opening: boolean }) {
  const nextAction = state.phase === 'briefing' ? 'Otevřít agendu' : state.phase === 'agenda' ? 'Vybrat variantu rozhodnutí' : `Pokračovat: ${PHASE_LABELS[state.phase]}`
  return <section className="content-section command-view" aria-labelledby="overview-heading">
    <div className="section-heading"><span className="section-index">01</span><div><p className="eyebrow">PŘEHLED / COMMAND CENTRUM</p><h1 id="overview-heading">Stav republiky na jednom místě.</h1><p className="section-copy">{formatDate(adapter.scenario.startDate)} · {PHASE_LABELS[state.phase]} · provenance: synthetic-test</p></div></div>
    <div className="overview-grid"><article className="overview-next"><span className="eyebrow">DALŠÍ KROK</span><h2>{nextAction}</h2><p>{adapter.scenario.situation}</p>{state.phase === 'briefing' && <button type="button" className="button button-primary" aria-label="Otevřít agendu" onClick={onContinue} disabled={opening} aria-busy={opening}>{opening ? 'Ověřuji agendu…' : 'Otevřít agendu'} {!opening && <span aria-hidden="true">→</span>}</button>}<span className="status-pill">simulace</span></article><div className="fact-stack">{adapter.scenario.facts.map((fact) => <article className="fact-card" key={fact.id}><span className="fact-label">{fact.label}</span><strong>{fact.value}</strong><p>{fact.detail}</p></article>)}</div></div>
     <div className="unavailable-grid" aria-label="Nedostupné persistentní ukazatele"><UnavailableCard title="Veřejný dluh" detail="Absolutní dluh ani dluh/HDP nejsou v aktuální projekci." followUp="Čeká na typovanou projekci K26-008." /><UnavailableCard title="HDP a inflace" detail="HDP, růst a inflace se v Reactu nedopočítávají." followUp="Čeká na typovanou projekci K26-008." /><UnavailableCard title="Instituce a služby" detail="Důvěra institucí a stav veřejných služeb zatím nemají zdroj." followUp="Čeká na typovanou projekci K26-008." /></div>
  </section>
}

function StateView({ adapter }: { readonly adapter: VerticalSliceAdapter }) {
  const budget = adapter.scenario.budgetPreview
  return <section className="content-section command-view" aria-labelledby="state-heading"><div className="section-heading"><span className="section-index">02</span><div><p className="eyebrow">STÁT / FINANCE A ROZPOČET</p><h1 id="state-heading">Co je nyní ve státní kase.</h1><p className="section-copy">Dostupná rozpočtová data jsou převzatá ze scénáře. Ostatní ekonomické řady zůstávají přiznaně nedostupné.</p></div></div><div className="finance-card"><span className="eyebrow">ROZPOČTOVÝ NÁHLED · simulace</span><strong>{CZK.format(budget.revenue)}</strong><p>příjmy · výdaje {CZK.format(budget.spending)} · saldo {CZK.format(budget.deficit)}</p></div><div className="unavailable-grid"><UnavailableCard title="Dluh a dluh/HDP" detail="Není součástí aktuální typed projection." /><UnavailableCard title="HDP a inflace" detail="Není součástí aktuální typed projection." /><UnavailableCard title="Instituce a veřejné služby" detail="Není součástí aktuální typed projection." /></div></section>
}

function PoliticsView({ adapter, state }: { readonly adapter: VerticalSliceAdapter; readonly state: GameState }) {
  return <section className="content-section command-view" aria-labelledby="politics-heading"><div className="section-heading"><span className="section-index">03</span><div><p className="eyebrow">POLITIKA / STRANY A KOALICE</p><h1 id="politics-heading">Kdo drží mandát.</h1><p className="section-copy">Strany a jejich postoje jsou scénářová data. Koaliční výsledek se objeví až po typované interakci v průchodu hry.</p></div></div><div className="party-list">{adapter.scenario.parties.map((party) => <article className="party-card" key={party.id}><span className="party-check" aria-hidden="true">{state.selectedPartyIds.includes(party.id) ? '✓' : ''}</span><span className="party-main"><strong>{party.name}</strong><small>{party.position} · priorita: {party.priority}</small></span><span className="party-seats"><b>{party.seats}</b><small>mandátů</small></span></article>)}</div>{state.coalition ? <div className="success-strip" role="status"><strong>{state.coalition.name}</strong> · {state.coalition.supportSeats} mandátů · stav koalice potvrzen</div> : <UnavailableCard title="Kabinet a politické přežití" detail="Podpora a personální rozhodnutí nejsou samostatnou projekcí." followUp="Čeká na samostatnou typovanou politickou projekci." />}</section>
}

function PublicView({ adapter, state }: { readonly adapter: VerticalSliceAdapter; readonly state: GameState }) {
  const media = adapter.scenario.media[0]
  const implementationEvent = adapter.scenario.timeline.find((event) => event.id === 'implementation')
  const electionEvent = adapter.scenario.timeline.find((event) => event.id === 'election')
  return <section className="content-section command-view" aria-labelledby="public-heading"><div className="section-heading"><span className="section-index">04</span><div><p className="eyebrow">MÉDIA A VEŘEJNOST / SIMULACE</p><h1 id="public-heading">Signály, které přicházejí zvenku.</h1><p className="section-copy">Veškeré zobrazené titulky a průzkumy jsou synthetic-test/simulace, nikoli živý feed.</p></div></div><div className="media-grid"><article className="media-card"><span className="media-tag">{media?.verification ?? 'unavailable'}</span><p className="media-outlet">{media?.outlet ?? 'Média'}</p><h3>{media?.headline ?? 'Mediální záznam není k dispozici'}</h3><p>{media?.summary ?? 'Prázdný mediální stav.'}</p></article><article className="poll-card"><div className="poll-head"><div><p className="eyebrow">PRŮZKUM · simulace</p><h3>{adapter.scenario.poll.pollster}</h3></div><span>{adapter.scenario.poll.marginOfError}</span></div><p className="poll-meta">{adapter.scenario.poll.fieldwork}</p><ul className="poll-list">{adapter.scenario.poll.results.map((result) => <li key={result.label}><span>{result.label}</span><b>{result.share}%</b><span className="poll-bar"><i style={{ width: `${result.share}%` }} /></span></li>)}</ul></article></div><article className="campaign-card" aria-label="Kontext kampaně a voleb"><span className="eyebrow">KONTEXT KAMPANĚ A VOLEB</span><h3>{electionEvent?.label ?? 'Volební kontext není k dispozici'}</h3><p>{electionEvent ? `Typovaný termín: ${formatDate(electionEvent.date)}.` : 'Typovaná volební projekce není k dispozici.'}</p><small>Provenance: adapter.scenario.timeline · {state.election ? 'výsledek je k dispozici' : 'výsledek voleb zatím není k dispozici'}</small></article><div className="implementation-callout"><span className="callout-icon" aria-hidden="true">!</span><p><strong>{implementationEvent ? formatDate(implementationEvent.date) : 'Termín není k dispozici'}</strong><br />{state.implementation?.label ?? implementationEvent?.label ?? 'Dopad čeká na zavedení.'}</p></div></section>
}

function MoreView({ adapter, state }: { readonly adapter: VerticalSliceAdapter; readonly state: GameState }) {
  return <section className="content-section command-view" aria-labelledby="more-heading"><div className="section-heading"><span className="section-index">05</span><div><p className="eyebrow">VÍCE / HISTORIE A NÁPOVĚDA</p><h1 id="more-heading">Nástroje mimo hlavní tah.</h1><p className="section-copy">Časová osa pracuje se stejným stavem hry. Save nástroje zůstávají dostupné v globální liště.</p></div></div><Timeline adapter={adapter} state={state} /><UnavailableCard title="Nastavení simulace" detail="Konfigurovatelná rychlost a systémová nastavení přijdou v pozdějším kroku." /></section>
}

function ImplementationView({ adapter, state, onImplement }: { readonly adapter: VerticalSliceAdapter; readonly state: GameState; readonly onImplement: () => void }) {
  const implementationEvent = adapter.scenario.timeline.find((event) => event.id === 'implementation')
  const implementation = state.implementation
  return <section className="content-section command-view" aria-labelledby="implementation-heading"><div className="section-heading"><span className="section-index">06</span><div><p className="eyebrow">ZAVEDENÍ / ODLOŽENÝ DOPAD</p><h1 id="implementation-heading">Rozhodnutí má svůj termín.</h1><p className="section-copy">Zavedení je samostatný krok: účinnost nastává až po potvrzení typované implementační transition.</p></div></div><article className="implementation-panel"><span className="status-pill">{implementation ? 'NAPLÁNOVÁNO' : 'ČEKÁ NA POTVRZENÍ'}</span><h2>{implementationEvent ? formatDate(implementationEvent.date) : 'Účinné datum zatím není dostupné'}</h2><p>{implementation?.label ?? implementationEvent?.label ?? 'Dopad je zpožděný; před potvrzením se nemění canonical state ani mediální výsledek.'}</p><button type="button" className="button button-primary" aria-label="Potvrdit nebo zobrazit zavedení" onClick={onImplement} disabled={implementation !== null}>{implementation ? 'Zavedeno' : 'Potvrdit zavedení'}</button></article></section>
}

function Briefing({ adapter, onContinue, opening }: { readonly adapter: VerticalSliceAdapter; readonly onContinue: () => void; readonly opening: boolean }) {
  return (
    <section className="briefing-grid" aria-labelledby="briefing-heading">
      <div className="briefing-lead">
        <p className="eyebrow">{formatDate(adapter.scenario.startDate)} / {adapter.scenario.roleLabel}</p>
        <h1 id="briefing-heading">Ráno, kdy se rozhoduje o létě.</h1>
        <p className="lead-copy">{adapter.scenario.situation}</p>
        <button type="button" className="button button-primary" aria-label="Otevřít agendu" onClick={onContinue} disabled={opening} aria-busy={opening}>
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

function Agenda({ adapter, onSelect }: { readonly adapter: VerticalSliceAdapter; readonly onSelect: (id: string) => void }) {
  const decision = adapter.scenario.decision
  return (
    <section className="content-section" aria-labelledby="agenda-heading">
      <div className="section-heading">
        <span className="section-index">03</span>
        <div>
          <p className="eyebrow">AGENDA / DECISION SHEET</p>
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
            <button type="button" className="button button-secondary full-width" aria-label={`Zvolit variantu ${option.title}`} onClick={() => onSelect(option.id)}>
              Zvolit tuto variantu <span aria-hidden="true">↗</span>
            </button>
          </article>
        ))}
      </div>
    </section>
  )
}

function Coalition({ adapter, state, onToggle, onNegotiate }: { readonly adapter: VerticalSliceAdapter; readonly state: GameState; readonly onToggle: (id: string) => void; readonly onNegotiate: () => void }) {
  const selectedSeats = adapter.scenario.parties.filter((party) => state.selectedPartyIds.includes(party.id)).reduce((sum, party) => sum + party.seats, 0)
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
              <input type="checkbox" checked={checked} onChange={() => onToggle(party.id)} aria-label={`Přizvat stranu ${party.name}`} />
              <span className="party-check" aria-hidden="true">{checked ? '✓' : ''}</span>
              <span className="party-main"><strong>{party.name}</strong><small>{party.position} · priorita: {party.priority}</small></span>
              <span className="party-seats"><b>{party.seats}</b><small>mandátů</small></span>
            </label>
          )
        })}
      </fieldset>
      <div className="coalition-toolbar">
        <p><strong>{selectedSeats} / 150</strong> mandátů u stolu</p>
        <button type="button" className="button button-primary" onClick={onNegotiate}>Uzavřít dohodu <span aria-hidden="true">→</span></button>
      </div>
      {state.coalition && <div className="success-strip" role="status"><strong>{state.coalition.name}</strong> · {state.coalition.supportSeats} mandátů · {state.coalition.supportPercent}% sněmovny · kabinet {state.coalition.cabinetSeats} míst</div>}
    </section>
  )
}

function Legislation({ adapter, state, onEnact }: { readonly adapter: VerticalSliceAdapter; readonly state: GameState; readonly onEnact: () => void }) {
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
      <button type="button" className="button button-primary" onClick={onEnact}>Vyhlásit a naplánovat zavedení <span aria-hidden="true">→</span></button>
    </section>
  )
}

function Media({ adapter, state, onPublish }: { readonly adapter: VerticalSliceAdapter; readonly state: GameState; readonly onPublish: () => void }) {
  const implementationEvent = adapter.scenario.timeline.find((event) => event.id === 'implementation')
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
      <button type="button" className="button button-primary" onClick={onPublish}>Odeslat zprávu do voleb <span aria-hidden="true">→</span></button>
    </section>
  )
}

function Election({ outcome, onRestart }: { readonly outcome: ElectionOutcome | null; readonly onRestart: () => void }) {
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
  const [runtimeGeneration, setRuntimeGeneration] = useState(0)
  const [activeNavigation, setActiveNavigation] = useState<NavigationId>('overview')
  const [mobileNavOpen, setMobileNavOpen] = useState(false)
  const [state, dispatch] = useReducer(gameReducer, undefined, createInitialGameState)
  const gameStateRef = useRef(state)
  const pwaUpdateControllerRef = useRef<PwaUpdateController | null>(null)
  const saveRuntimeRef = useRef<GameSaveRuntime | null>(null)
  const saveLoadedRef = useRef(false)
  const saveQueueRef = useRef<Promise<void>>(Promise.resolve())
  const menuButtonRef = useRef<HTMLButtonElement | null>(null)
  const navRef = useRef<HTMLElement | null>(null)
  const shellMainRef = useRef<HTMLDivElement | null>(null)
  gameStateRef.current = state

  useEffect(() => {
    setActiveNavigation(state.phase === 'briefing' ? 'overview' : 'agenda')
  }, [state.phase])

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
    const runtime = new GameSaveRuntime()
    saveRuntimeRef.current = runtime
    saveLoadedRef.current = false
    setSaveState({ status: 'loading' })
    void runtime.load().then((saved) => {
      if (!mounted) return
      if (saved !== null) dispatch({ type: 'hydrate', state: saved })
      saveLoadedRef.current = true
      setSaveState({ status: 'ready' })
    }).catch((error: unknown) => {
      if (!mounted) return
      setSaveState({ status: 'error', message: error instanceof Error ? error.message : 'Save se nepodařilo načíst.' })
    })
    return () => {
      mounted = false
      if (saveRuntimeRef.current === runtime) saveRuntimeRef.current = null
      saveLoadedRef.current = false
      runtime.close()
    }
  }, [runtimeGeneration])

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
    if (!saveLoadedRef.current) return
    persistState(state)
  }, [state, runtimeGeneration])

  useEffect(() => {
    let mounted = true
    const runtime = createWorkerBackedRuntime({
      seed: MVP_SEED,
      initialDate: '2026-04-01',
      issuedAt: '2026-08-13T00:00:00.000Z',
    })
    const unsubscribe = runtime.subscribe((next) => {
      if (mounted) setWorkerState(next)
    })
    const unsubscribeProjection = runtime.subscribeProjection((next) => {
      if (mounted) setProjection(next)
    })
    setWorkerRuntime(runtime)
    setWorkerState(runtime.getState())
    setProjection(runtime.getProjection())
    try {
      setAdapter(createVerticalSliceAdapter())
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
            const runtime = saveRuntimeRef.current
            if (runtime === null) throw new Error('Save runtime není připravený.')
            await runtime.save(currentState)
          },
        }),
      })
      controller = createdController
      pwaUpdateControllerRef.current = createdController
      unsubscribe = createdController.subscribe((next) => {
        if (mounted) setPwaUpdateState(next)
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
    dispatch({ type: 'retry' })
    setRuntimeGeneration((generation) => generation + 1)
  }

  const reset = () => dispatch({ type: 'reset' })
  const openAgenda = () => {
    if (workerRuntime === null || workerState.status === 'dispatching') return
    void workerRuntime.openAgenda().then((opened) => {
      if (!opened) return
      dispatch({ type: 'start-briefing' })
      setActiveNavigation('agenda')
    })
  }
  const startBriefing = openAgenda

  const workerError = workerState.status === 'error' ? workerState.message : undefined
  const integrationError = loadError ?? (workerError !== undefined && projection === undefined ? workerError : null)
  const confirmPwaUpdate = () => {
    const controller = pwaUpdateControllerRef.current
    if (controller === null) {
      setPwaUpdateState({ status: 'error', message: 'Aktualizace není v tomto browseru dostupná.' })
      return
    }
    void controller.confirmAndActivate()
  }

  const saveNow = () => persistState(gameStateRef.current)
  const exportSave = () => {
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
    if (runtime === null) {
      setSaveState({ status: 'error', message: 'Save runtime není připravený.' })
      return
    }
    if (file.size > SAVE_RESOURCE_LIMITS.encodedBytes) {
      setSaveState({ status: 'error', message: 'Importovaný save překročil bezpečnostní limit zdrojů.' })
      return
    }
    setSaveState({ status: 'saving' })
    void file.arrayBuffer().then((buffer) => runtime.import(new Uint8Array(buffer))).then((imported) => {
      dispatch({ type: 'hydrate', state: imported })
      setSaveState({ status: 'ready' })
    }).catch((error: unknown) => {
      setSaveState({ status: 'error', message: error instanceof Error ? error.message : 'Import se nepodařil.' })
    })
  }

  const closeMobileNav = () => {
    const wasOpen = mobileNavOpen
    setMobileNavOpen(false)
    if (!wasOpen) return
    window.setTimeout(() => menuButtonRef.current?.focus(), 0)
  }

  const navigate = (id: NavigationId) => {
    if (id === 'agenda' && state.phase === 'briefing') {
      openAgenda()
      closeMobileNav()
      return
    }
    if (id === 'agenda') setActiveNavigation('agenda')
    setActiveNavigation(id)
    closeMobileNav()
  }

  return (
    <div className="app-shell">
      <div className="shell-layout">
            <ShellNavigation active={activeNavigation} open={mobileNavOpen} onNavigate={navigate} onClose={closeMobileNav} navRef={navRef} />
        <div ref={shellMainRef} className="shell-main">
          <PwaUpdateBanner state={pwaUpdateState} onActivate={confirmPwaUpdate} />
          {adapter ? <TopBar state={state} seed={adapter.scenario.seed} workerState={workerState} saveState={saveState} pwaState={pwaUpdateState} onMenuToggle={() => setMobileNavOpen((open) => !open)} menuOpen={mobileNavOpen} menuButtonRef={menuButtonRef} /> : <header className="topbar"><button ref={menuButtonRef} type="button" className="menu-toggle button button-secondary" aria-expanded={mobileNavOpen} aria-controls="main-navigation" onClick={() => setMobileNavOpen((open) => !open)}>Menu</button><div className="brand-lockup"><span className="brand-mark" aria-hidden="true">K</span><div><p className="eyebrow">KORYTO26 / PRVNÍ MANDÁT</p><p className="brand-name">Kormidlo republiky</p></div></div></header>}
          <main className="app-content" id="main-content" aria-labelledby="current-view-heading">
            <p className="sr-only" id="current-view-heading">{getCurrentViewLabel(activeNavigation, state.phase)}</p>
             <SaveControls state={state} saveRuntime={saveRuntimeRef.current} saveState={saveState} onSave={saveNow} onExport={exportSave} onImport={importSave} />
             <WorkerErrorNotice state={workerState} />
            {integrationError ? <ErrorState message={integrationError} onRetry={retry} /> : adapter === null ? <LoadingState /> : <>
              {(state.phase === 'briefing' || projection !== undefined) && <Overview snapshot={projection} runtimeStatus={workerState.status} workerError={workerError} />}
              {activeNavigation === 'overview' && <OverviewView adapter={adapter} state={state} onContinue={startBriefing} opening={workerState.status === 'dispatching'} />}
              {activeNavigation === 'state' && <StateView adapter={adapter} />}
              {activeNavigation === 'politics' && <PoliticsView adapter={adapter} state={state} />}
              {activeNavigation === 'media' && <PublicView adapter={adapter} state={state} />}
              {activeNavigation === 'more' && <MoreView adapter={adapter} state={state} />}
              {activeNavigation === 'agenda' && state.phase === 'briefing' && <Briefing adapter={adapter} onContinue={startBriefing} opening={workerState.status === 'dispatching'} />}
              {activeNavigation === 'agenda' && state.phase === 'agenda' && <Agenda adapter={adapter} onSelect={(decisionId) => dispatch({ type: 'select-decision', decisionId })} />}
              {activeNavigation === 'agenda' && state.phase === 'coalition' && <Coalition adapter={adapter} state={state} onToggle={(partyId) => dispatch({ type: 'toggle-party', partyId })} onNegotiate={() => dispatch({ type: 'negotiate', adapter })} />}
              {activeNavigation === 'agenda' && state.phase === 'legislation' && <Legislation adapter={adapter} state={state} onEnact={() => dispatch({ type: 'enact', adapter })} />}
               {activeNavigation === 'agenda' && state.phase === 'implementation' && <ImplementationView adapter={adapter} state={state} onImplement={() => dispatch({ type: 'implement', adapter })} />}
              {activeNavigation === 'agenda' && state.phase === 'media' && <Media adapter={adapter} state={state} onPublish={() => dispatch({ type: 'publish-media' })} />}
              {activeNavigation === 'agenda' && (state.phase === 'election' || state.phase === 'complete') && (state.phase === 'election' ? <Media adapter={adapter} state={state} onPublish={() => dispatch({ type: 'run-election', adapter })} /> : <Election outcome={state.election} onRestart={reset} />)}
              {activeNavigation === 'agenda' && state.phase !== 'complete' && <Timeline adapter={adapter} state={state} />}
          {state.error && <div className="inline-error" role="alert">{state.error}<button type="button" aria-label="Skrýt chybové hlášení" onClick={() => dispatch({ type: 'retry' })}>Skrýt chybu</button></div>}
            </>}
          </main>
          <footer className="app-footer"><span>Lokální MVP · seed {adapter?.scenario.seed ?? '—'}</span><span>Bez tichého fallbacku · data označena jako simulace</span></footer>
        </div>
      </div>
    </div>
  )
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <GameApp />
  </StrictMode>,
)
