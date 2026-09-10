import { useEffect, useRef } from 'react'
import type { CampaignIntent, CampaignProjection, ProjectionSnapshot } from '../../../packages/app-integration/src/projection.ts'
import { TacticalMap, type CommandSection } from './CommandCenter'

type CampaignView = 'overview' | 'agenda' | 'state' | 'politics' | 'public' | 'more'

interface CampaignPanelProps {
  readonly campaign: CampaignProjection
  readonly onAction: (intent: CampaignIntent, choice: string) => void
  readonly busy: boolean
  readonly error?: string
  readonly view: CampaignView
  readonly onRestart: () => void
  readonly snapshot: ProjectionSnapshot
  readonly onNavigate: (id: CommandSection) => void
}

const PHASES: ReadonlyArray<{ id: CampaignProjection['phase']; label: string; description: string }> = [
  { id: 'briefing', label: 'Zadání', description: 'Převezměte vládu za Auroru. Zvolte priority, získejte podporu a obhajte své kroky ve volbách.' },
  { id: 'agenda', label: 'Priority vlády', description: 'Vyberte politiku pro toto kolo. Každá varianta má vlastní náklady a důsledky.' },
  { id: 'negotiation', label: 'Vyjednávání', description: 'Rozhodněte, s kým a za jakých podmínek budete hledat podporu pro svůj návrh.' },
  { id: 'legislation', label: 'Hlasování', description: 'Podpora získaná při jednání určuje, zda návrh projde parlamentem.' },
  { id: 'implementation', label: 'Realizace', description: 'Přijetí zákona a jeho účinnost jsou různé okamžiky. Sledujte termín realizace a stav financí.' },
  { id: 'media', label: 'Veřejná debata', description: 'Zvolte způsob komunikace. Veřejnost reaguje na rozhodnutí i jejich skutečné dopady.' },
  { id: 'election', label: 'Volby', description: 'Průzkum je nejistý odhad. O konečném rozložení mandátů rozhodne vyhodnocení voleb.' },
  { id: 'complete', label: 'Výsledek mandátu', description: 'Kampaň skončila. Projděte si volební výsledek, stav země a historii svých rozhodnutí.' },
]

const VIEW_TITLES: Record<CampaignView, string> = {
  overview: 'Velín vlády', agenda: 'Vládní agenda', state: 'Stát a ekonomika',
  politics: 'Politická scéna', public: 'Média a veřejnost', more: 'O této kampani',
}
const PARTIES = ['Aurora', 'Bříza', 'Jiskra'] as const
const numberFormat = new Intl.NumberFormat('cs-CZ', { maximumFractionDigits: 2 })
const number = (value: number) => numberFormat.format(value)
const percent = (basisPoints: number) => `${number(basisPoints / 100)} %`
const money = (value: number) => `${number(value)} mil. j.`
const date = (value: string) => value.split('-').reverse().join('. ')

function Metric({ label, value, note }: { readonly label: string; readonly value: string; readonly note: string }) {
  return <div className="campaign-metric"><dt>{label}</dt><dd>{value}</dd><small>{note}</small></div>
}

function Economy({ campaign, compact = false }: { readonly campaign: CampaignProjection; readonly compact?: boolean }) {
  const { economy, society } = campaign
  return <section className="campaign-data" aria-labelledby="campaign-economy-heading">
    <div className="campaign-section-title"><h2 id="campaign-economy-heading">{compact ? 'Stav země' : 'Finance, banka a veřejné služby'}</h2><span>Simulace · {date(campaign.date)}</span></div>
    <dl className="campaign-metrics">
      <Metric label="Státní pokladna" value={money(economy.treasury)} note="Dostupné prostředky" />
      <Metric label="Veřejný dluh" value={money(economy.publicDebt)} note="Závazky státu" />
      <Metric label="Dluh vůči HDP" value={percent(economy.debtToGdpBps)} note="Podíl veřejného dluhu na HDP" />
      <Metric label="Inflace" value={percent(economy.inflationBps)} note="Růst cen v modelu" />
      <Metric label="Podpora vlády" value={`${number(society.approval)} %`} note="Hodnocení výkonu vlády" />
      <Metric label="Veřejné služby" value={`${number(society.services)} %`} note="Úroveň služeb v modelu" />
      <Metric label="Důvěra" value={`${number(society.trust)} %`} note="Důvěra veřejnosti v instituce" />
      <Metric label="HDP" value={money(economy.gdp)} note="Roční výkon modelované ekonomiky" />
      {!compact && <>
        <Metric label="Nezaměstnanost" value={percent(economy.unemploymentBps)} note="Modelovaný podíl" />
        <Metric label="Sazba centrální banky" value={percent(economy.rateBps)} note="Nezávislá reakce banky" />
      </>}
    </dl>
    {!compact && <div className="campaign-budget">
      <h3>Poslední rozpočtové období</h3>
      <dl className="campaign-facts">
        <div><dt>Daňové příjmy</dt><dd>{money(economy.taxRevenue)}</dd></div>
        <div><dt>Výdaje</dt><dd>{money(economy.spending)}</dd></div>
        <div><dt>Saldo</dt><dd>{money(economy.balance)}</dd></div>
      </dl>
      <p>Centrální banka reaguje samostatně na vývoj ekonomiky. Její sazbu vláda přímo neurčuje.</p>
    </div>}
    <p className="campaign-footnote">Finanční údaje jsou v milionech fiktivních měnových jednotek (mil. j.). Jde o herní model, nikoli údaje o české ekonomice.</p>
  </section>
}

function Politics({ campaign }: { readonly campaign: CampaignProjection }) {
  const { coalition, legislation, policy } = campaign
  const voteLabel = legislation.status === 'passed' ? 'Návrh přijat' : legislation.status === 'failed' ? 'Návrh neprošel' : 'Hlasování zatím neproběhlo'
  return <section className="campaign-data" aria-labelledby="campaign-politics-heading">
    <div className="campaign-section-title"><h2 id="campaign-politics-heading">Podpora a legislativa</h2><span>Fiktivní parlament</span></div>
    <div className="campaign-two-columns">
      <article className="campaign-detail">
        <p className="campaign-kicker">Aktuální návrh</p>
        <h3>{policy?.title ?? 'Priorita ještě není vybraná'}</h3>
        <p>{policy?.description ?? 'Dostupné vládní priority se objeví v agendě po zahájení kampaně.'}</p>
        <dl className="campaign-facts">
          <div><dt>Koaliční partner</dt><dd>{coalition.partner ?? 'Bez partnera'}</dd></div>
          <div><dt>Stav jednání</dt><dd>{coalition.status}</dd></div>
          <div><dt>Podpora návrhu</dt><dd>{number(coalition.supportSeats)} mandátů</dd></div>
        </dl>
        <p className="campaign-explanation">{coalition.reason}</p>
      </article>
      <article className="campaign-detail">
        <p className="campaign-kicker">Rozhodnutí parlamentu</p>
        <h3>{voteLabel}</h3>
        {legislation.status !== 'idle' && <dl className="campaign-vote">
          <div><dt>Pro</dt><dd>{number(legislation.yes)}</dd></div>
          <div><dt>Proti</dt><dd>{number(legislation.no)}</dd></div>
          <div><dt>Zdrželo se</dt><dd>{number(legislation.abstain)}</dd></div>
        </dl>}
        <p>{legislation.effectiveOn !== null ? <>Termín účinnosti: <strong><time dateTime={legislation.effectiveOn}>{date(legislation.effectiveOn)}</time></strong>. Dopady realizace se projeví po příslušném posunu herního času.</> : legislation.status === 'failed' ? 'Odmítnutý návrh nemá termín účinnosti.' : 'Termín účinnosti zatím není stanoven.'}</p>
      </article>
    </div>
  </section>
}

function Poll({ campaign }: { readonly campaign: CampaignProjection }) {
  const { poll } = campaign
  return <section className="campaign-detail" aria-labelledby="campaign-poll-heading">
    <p className="campaign-kicker">Veřejné mínění</p>
    <h2 id="campaign-poll-heading">Poslední průzkum</h2>
    {poll === null ? <p>Průzkum dosud nebyl zveřejněn. Volební preference zatím nejsou k dispozici.</p> : <>
      <p>Zveřejněno <time dateTime={poll.publishedOn}>{date(poll.publishedOn)}</time> · nejistota ± {number(poll.marginBps / 100)} procentního bodu.</p>
      <dl className="campaign-poll">{PARTIES.map((party, index) => <div key={party}>
        <div className="campaign-poll-label"><dt>{party}{index === 0 ? ' · vaše strana' : ''}</dt><dd>{percent(poll.shares[index]!)}</dd></div>
        <div className="campaign-poll-track" aria-hidden="true"><span style={{ width: `${poll.shares[index]! / 100}%` }} /></div>
      </div>)}</dl>
      <p className="campaign-footnote">Odhad obsahuje nejistotu a může být starší než poslední rozhodnutí. Konečný výsledek určí až volby.</p>
    </>}
  </section>
}

function News({ campaign, compact = false }: { readonly campaign: CampaignProjection; readonly compact?: boolean }) {
  const entries = compact ? campaign.news.slice(-3) : campaign.news
  return <section className="campaign-detail" aria-labelledby="campaign-news-heading">
    <p className="campaign-kicker">Souvislosti rozhodnutí</p>
    <h2 id="campaign-news-heading">{compact ? 'Poslední události' : 'Zprávy z kampaně'}</h2>
    {entries.length === 0 ? <p>Po prvním rozhodnutí se zde objeví zprávy o jeho průběhu a dopadech.</p> : <ol className="campaign-news">
      {[...entries].reverse().map((item, index) => <li key={`${item.date}-${index}`}><time dateTime={item.date}>{date(item.date)}</time><p>{item.text}</p></li>)}
    </ol>}
  </section>
}

function Result({ campaign, onRestart, busy }: Pick<CampaignPanelProps, 'campaign' | 'onRestart' | 'busy'>) {
  const { election } = campaign
  if (election === null) return null
  return <section className="campaign-result" aria-labelledby="campaign-result-heading">
    <p className="campaign-kicker">Volby · konečný výsledek simulace</p>
    <h2 id="campaign-result-heading">{election.winner === 'player' ? 'Mandát jste obhájili' : 'Vládu přebírá opozice'}</h2>
    <p>{election.reason}</p>
    <table className="campaign-results-table">
      <caption>Výsledek fiktivních stran</caption>
      <thead><tr><th scope="col">Strana</th><th scope="col">Hlasy</th><th scope="col">Mandáty</th></tr></thead>
      <tbody>{PARTIES.map((party, index) => <tr key={party}><th scope="row">{party}{index === 0 && <small>Vaše strana</small>}</th><td>{percent(election.votes[index]!)}</td><td>{number(election.seats[index]!)}</td></tr>)}</tbody>
    </table>
    <button type="button" className="campaign-restart" disabled={busy} onClick={onRestart}>Zahájit novou kampaň <span aria-hidden="true">↗</span></button>
  </section>
}

function Decisions({ campaign, onAction, busy }: Pick<CampaignPanelProps, 'campaign' | 'onAction' | 'busy'>) {
  if (campaign.phase === 'complete') return null
  const currentEvent = campaign.actions.some((action) => action.intent === 'respond-event')
    ? [...campaign.news].reverse().find((item) => item.kind === 'event') : undefined
  return <section className="campaign-decisions" aria-labelledby="campaign-decisions-heading" aria-busy={busy}>
    <div className="campaign-section-title"><h2 id="campaign-decisions-heading">{campaign.actions.length > 1 ? 'Vaše rozhodnutí' : 'Další krok'}</h2><span>{busy ? 'Zpracování rozhodnutí…' : 'Vyberte dostupnou akci'}</span></div>
    {currentEvent && <p className="campaign-explanation">{currentEvent.text}</p>}
    {campaign.actions.length === 0 ? <p>Pro tuto fázi nejsou dostupné žádné akce.</p> : <ul className="campaign-choices">
      {campaign.actions.map((action, index) => <li key={`${action.intent}-${action.choice}`}>
        <span className="campaign-choice-number" aria-hidden="true">{String(index + 1).padStart(2, '0')}</span>
        <h3>{action.label}</h3><p id={`campaign-choice-${index}-description`}>{action.description}</p>
        <button type="button" disabled={busy} data-intent={action.intent} data-choice={action.choice} aria-describedby={`campaign-choice-${index}-description`} onClick={() => onAction(action.intent, action.choice)}>{action.label}<span aria-hidden="true">→</span></button>
      </li>)}
    </ul>}
  </section>
}

export function CampaignPanel({ campaign, onAction, busy, error, view, onRestart, snapshot, onNavigate }: CampaignPanelProps) {
  const phase = PHASES.find((item) => item.id === campaign.phase)!
  const continuation = campaign.phase === 'media'
    ? campaign.actions.find((action) => action.intent === 'next' && action.choice === 'continue') : undefined
  const phaseDescription = continuation === undefined ? phase.description
    : `Komunikace s veřejností je dokončena. ${continuation.description}`
  const phaseHeading = useRef<HTMLHeadingElement>(null)
  const previousPhase = useRef(`${campaign.round}-${campaign.phase}`)
  useEffect(() => {
    const next = `${campaign.round}-${campaign.phase}`
    if (previousPhase.current !== next) phaseHeading.current?.focus({ preventScroll: true })
    previousPhase.current = next
  }, [campaign.round, campaign.phase])

  return <div className="campaign-play">
    <header className="campaign-heading">
      <div><p className="campaign-kicker">Koryto 26 · Fiktivní kampaň</p><h1>{VIEW_TITLES[view]}</h1></div>
      <div className="campaign-clock"><time dateTime={campaign.date}>{date(campaign.date)}</time><span>Kolo {campaign.round} / {campaign.totalRounds}</span></div>
    </header>
    <p className="campaign-simulation-note">Fikce / simulace. Hrajete za Auroru ve fiktivní zemi. Strany, události a výsledky této kampaně nejsou historická data.</p>
    <section className="campaign-phase" aria-labelledby="campaign-phase-heading">
      <div><p className="campaign-kicker">{campaign.phase === 'complete' ? 'Kampaň dokončena' : 'Právě teď'}</p><h2 id="campaign-phase-heading" ref={phaseHeading} tabIndex={-1}>{phase.label}</h2><p>{phaseDescription}</p></div>
      <ol className="campaign-phase-list" aria-label="Fáze kampaně">{PHASES.map((item) => <li key={item.id} aria-current={item.id === campaign.phase ? 'step' : undefined}>{item.label}</li>)}</ol>
    </section>
    <p className="campaign-live-status" role="status" aria-live="polite">{busy ? 'Probíhá zpracování rozhodnutí. Počkejte na výsledek.' : `Aktuální stav: ${phase.label}, ${date(campaign.date)}, kolo ${campaign.round}.`}</p>
    {error && <p className="campaign-error" role="alert">{error}</p>}
    <Result campaign={campaign} busy={busy} onRestart={onRestart} />
    {view === 'overview' && <div className="campaign-command-grid"><TacticalMap snapshot={snapshot} fictional pending={busy} stale={error !== undefined} onNavigate={onNavigate} /><div className="campaign-command-actions"><p className="eyebrow">VAŠE VELITELSTVÍ / AKTIVNÍ ÚKOL</p><Decisions campaign={campaign} onAction={onAction} busy={busy} />{campaign.phase === 'complete' && <p>Mandát je uzavřen. Volební výsledek najdete výše.</p>}</div></div>}
    {view === 'agenda' && <Decisions campaign={campaign} onAction={onAction} busy={busy} />}
    {(view === 'overview' || view === 'state') && <Economy campaign={campaign} compact={view === 'overview'} />}
    {(view === 'politics' || view === 'agenda') && <Politics campaign={campaign} />}
    {(view === 'overview' || view === 'public') && <div className="campaign-two-columns"><Poll campaign={campaign} /><News campaign={campaign} compact={view === 'overview'} /></div>}
    {view === 'more' && <section className="campaign-detail" aria-labelledby="campaign-about-heading">
      <p className="campaign-kicker">Jak se rozhodnutí propojují</p><h2 id="campaign-about-heading">Jeden mandát, navazující důsledky</h2>
      <p>V každém kole vybíráte prioritu vlády a vyjednáváte podporu. Parlament návrh přijme nebo odmítne. Přijatá opatření mají termín účinnosti; po posunu času se jejich dopady promítnou do rozpočtu, ekonomiky a veřejných služeb.</p>
      <p>Veřejná debata a průzkumy vám poskytují zpětnou vazbu. Průzkum je odhad s uvedenou nejistotou. Na konci kampaně volby určí výsledek vašeho mandátu.</p>
      <p>U každé dostupné volby najdete její podmínky a důsledky. Výsledek vyjednávání ani hlasování si nevybíráte přímo.</p>
      <p className="campaign-footnote">Tato kampaň pracuje s fiktivními stranami Aurora, Bříza a Jiskra a syntetickými měnovými jednotkami. Historický katalog je samostatný zdroj informací a neurčuje pravidla této simulace.</p>
    </section>}
    {view !== 'overview' && view !== 'agenda' && <Decisions campaign={campaign} onAction={onAction} busy={busy} />}
  </div>
}
