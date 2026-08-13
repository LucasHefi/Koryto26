import { StrictMode, useEffect, useReducer, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { createVerticalSliceAdapter, MVP_SEED, type ElectionOutcome, type VerticalSliceAdapter } from './integration-adapter'
import { createInitialGameState, gameReducer, replayMarker, type GameState } from './game-model'
import { createSaveForUpdate } from './pwa-save'
import { createPwaUpdateController, registerPwaServiceWorker, type PwaUpdateController, type PwaUpdateState } from './pwa-update'
import { createWorkerBackedRuntime, type WorkerBackedRuntime, type WorkerRuntimeState } from './worker-runtime'
import './styles.css'

const CZK = new Intl.NumberFormat('cs-CZ', { style: 'currency', currency: 'CZK', maximumFractionDigits: 0 })
const NUMBER = new Intl.NumberFormat('cs-CZ')

function formatDate(date: string): string {
  return new Intl.DateTimeFormat('cs-CZ', { day: 'numeric', month: 'long', year: 'numeric' }).format(new Date(`${date}T12:00:00Z`))
}

function PhaseLabel({ phase }: { readonly phase: GameState['phase'] }) {
  const labels: Record<GameState['phase'], string> = {
    briefing: 'Briefing',
    agenda: 'Agenda',
    coalition: 'Vyjednávání',
    legislation: 'Legislativa',
    implementation: 'Zavedení',
    media: 'Média a průzkumy',
    election: 'Volby',
    complete: 'Výsledek',
  }
  return <span className="phase-label">{labels[phase]}</span>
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

function WorkerStatus({ state }: { readonly state: WorkerRuntimeState }) {
  if (state.status === 'idle') return <span className="worker-status" role="status">Worker čeká na první akci</span>
  if (state.status === 'dispatching') return <span className="worker-status is-busy" role="status" aria-live="polite">Worker ověřuje agendu…</span>
  if (state.status === 'error') return <span className="worker-status is-error" role="alert">Worker: {state.message}</span>
  return <span className="worker-status is-ready" role="status" title={`State hash: ${state.stateHash}`}>Worker ready · {state.date}</span>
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

function TopBar({ state, seed, workerState }: { readonly state: GameState; readonly seed: number; readonly workerState: WorkerRuntimeState }) {
  return (
    <header className="topbar">
      <div className="brand-lockup">
        <span className="brand-mark" aria-hidden="true">K</span>
        <div>
          <p className="eyebrow">KORYTO26 / PRVNÍ MANDÁT</p>
          <p className="brand-name">Kormidlo republiky</p>
        </div>
      </div>
      <div className="topbar-meta">
        <PhaseLabel phase={state.phase} />
        <WorkerStatus state={workerState} />
        <span className="replay-badge" title="Deterministický marker pro opakování stejné sekvence">
          <span aria-hidden="true">↻</span> {replayMarker(seed, state.actions)}
        </span>
      </div>
    </header>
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
        <p><strong>{state.implementation ? formatDate(state.implementation.date) : '15. května 2026'}</strong><br />{state.implementation?.label ?? 'Čeká se na zavedení rozhodnutí.'}</p>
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
  const [pwaUpdateState, setPwaUpdateState] = useState<PwaUpdateState>({ status: 'ready' })
  const [runtimeGeneration, setRuntimeGeneration] = useState(0)
  const [state, dispatch] = useReducer(gameReducer, undefined, createInitialGameState)
  const gameStateRef = useRef(state)
  const pwaUpdateControllerRef = useRef<PwaUpdateController | null>(null)
  gameStateRef.current = state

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
    setWorkerRuntime(runtime)
    setWorkerState(runtime.getState())
    try {
      setAdapter(createVerticalSliceAdapter())
      setLoadError(null)
    } catch (error) {
      if (mounted) setLoadError(error instanceof Error ? error.message : 'Neznámá chyba integrace.')
    }
    return () => {
      mounted = false
      unsubscribe()
      runtime.close()
    }
  }, [runtimeGeneration])

  useEffect(() => {
    let mounted = true
    let unsubscribe: () => void = () => {}
    let controller: PwaUpdateController | null = null
    void registerPwaServiceWorker().then((registration) => {
      if (!mounted || registration === null) return
      controller = createPwaUpdateController(registration, {
        serviceWorker: navigator.serviceWorker,
        saveForUpdate: createSaveForUpdate(() => gameStateRef.current),
      })
      pwaUpdateControllerRef.current = controller
      unsubscribe = controller.subscribe((next) => {
        if (mounted) setPwaUpdateState(next)
      })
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
    dispatch({ type: 'retry' })
    setRuntimeGeneration((generation) => generation + 1)
  }

  const reset = () => dispatch({ type: 'reset' })
  const startBriefing = () => {
    if (workerRuntime === null || workerState.status === 'dispatching') return
    void workerRuntime.openAgenda().then((opened) => {
      if (opened) dispatch({ type: 'start-briefing' })
    })
  }

  const integrationError = loadError ?? (workerState.status === 'error' ? workerState.message : null)
  const confirmPwaUpdate = () => {
    const controller = pwaUpdateControllerRef.current
    if (controller === null) {
      setPwaUpdateState({ status: 'error', message: 'Aktualizace není v tomto browseru dostupná.' })
      return
    }
    void controller.confirmAndActivate()
  }

  return (
    <main className="app-shell">
      <PwaUpdateBanner state={pwaUpdateState} onActivate={confirmPwaUpdate} />
      {adapter ? <TopBar state={state} seed={adapter.scenario.seed} workerState={workerState} /> : <header className="topbar"><div className="brand-lockup"><span className="brand-mark" aria-hidden="true">K</span><div><p className="eyebrow">KORYTO26 / PRVNÍ MANDÁT</p><p className="brand-name">Kormidlo republiky</p></div></div></header>}
      <div className="app-content">
        {integrationError ? <ErrorState message={integrationError} onRetry={retry} /> : adapter === null ? <LoadingState /> : <>
          {state.phase === 'briefing' && <Briefing adapter={adapter} onContinue={startBriefing} opening={workerState.status === 'dispatching'} />}
          {state.phase === 'agenda' && <Agenda adapter={adapter} onSelect={(decisionId) => dispatch({ type: 'select-decision', decisionId })} />}
          {state.phase === 'coalition' && <Coalition adapter={adapter} state={state} onToggle={(partyId) => dispatch({ type: 'toggle-party', partyId })} onNegotiate={() => dispatch({ type: 'negotiate', adapter })} />}
          {state.phase === 'legislation' && <Legislation adapter={adapter} state={state} onEnact={() => dispatch({ type: 'enact', adapter })} />}
          {state.phase === 'implementation' && <Legislation adapter={adapter} state={state} onEnact={() => dispatch({ type: 'implement', adapter })} />}
          {state.phase === 'media' && <Media adapter={adapter} state={state} onPublish={() => dispatch({ type: 'publish-media' })} />}
          {(state.phase === 'election' || state.phase === 'complete') && (state.phase === 'election' ? <Media adapter={adapter} state={state} onPublish={() => dispatch({ type: 'run-election', adapter })} /> : <Election outcome={state.election} onRestart={reset} />)}
          {state.phase !== 'complete' && <Timeline adapter={adapter} state={state} />}
          {state.error && <div className="inline-error" role="alert">{state.error}<button type="button" aria-label="Skrýt chybové hlášení" onClick={() => dispatch({ type: 'retry' })}>Skrýt chybu</button></div>}
        </>}
      </div>
      <footer className="app-footer"><span>Lokální MVP · seed {adapter?.scenario.seed ?? '—'}</span><span>Bez tichého fallbacku · data označena jako simulace</span></footer>
    </main>
  )
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <GameApp />
  </StrictMode>,
)
