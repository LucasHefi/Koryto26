import { useEffect, useRef } from 'react'
import { createTrustedExpandedAction, type TrustedExpandedAction } from '../../../packages/app-integration/src/index.ts'
import type { ProjectionSnapshot } from '../../../packages/app-integration/src/projection.ts'
import type { ExpandedProjection } from '../../../packages/engine-core/src/expanded/index.ts'
import { CommandIcon, TacticalMap, type CommandSection } from './CommandCenter'

const NUMBER = new Intl.NumberFormat('cs-CZ')
const MONEY = new Intl.NumberFormat('cs-CZ', { maximumFractionDigits: 0 })
const DATE = new Intl.DateTimeFormat('cs-CZ', { day: 'numeric', month: 'long', year: 'numeric' })

const MODE_NAMES: Record<ExpandedProjection['simulation']['mode'], string> = {
  mandate: 'Vládní mandát', crisis: 'Země v krizi', career: 'Politická kariéra', sandbox: 'Volná hra',
}
const PHASE_NAMES: Record<ExpandedProjection['phase'], string> = {
  briefing: 'Briefing', agenda: 'Agenda', negotiation: 'Vyjednávání', legislation: 'Legislativa',
  implementation: 'Zavedení', media: 'Veřejnost', election: 'Volby', complete: 'Výsledek',
}
const STAGE_NAMES: Record<ExpandedProjection['stage'], string> = {
  budget: 'Rozpočet', 'budget-vote': 'Hlasování o rozpočtu', 'budget-return': 'Rozpočtová výhrada', allocation: 'Rozdělení prostředků',
  policy: 'Priorita vlády', amendment: 'Výborový kompromis', negotiation: 'Koaliční jednání', chamber: 'Sněmovna', senate: 'Senát',
  president: 'Prezident', court: 'Ústavní přezkum', implementation: 'Zavedení', communication: 'Komunikace', campaign: 'Kampaň',
  'month-end': 'Měsíční uzávěrka', election: 'Volební den', formation: 'Vznik vlády', opposition: 'Opozice', complete: 'Konec hry',
}
const CAUSE_NAMES: Record<ExpandedProjection['causes'][number]['kind'], string> = {
  'budget-approved': 'Schválený rozpočet', 'law-enacted': 'Přijatý zákon', 'law-effective': 'Účinný zákon',
  'crisis-response': 'Krizová odpověď', payment: 'Skutečná platba', 'metric-change': 'Změna ukazatele', 'effect-cancelled': 'Zrušený efekt',
}

function date(value: string): string { return DATE.format(new Date(`${value}T12:00:00Z`)) }
function money(value: number): string { return `${MONEY.format(value)} mil. j.` }
function percent(value: number): string { return `${NUMBER.format(value / 100)} %` }
function modeLabel(projection: ExpandedProjection): string { return MODE_NAMES[projection.simulation.mode] }

function priceFor(action: ExpandedProjection['simulation']['actions'][number], projection: ExpandedProjection): { readonly value: string; readonly note: string; readonly conditional: boolean } {
  if (action.intent === 'respond-event' && projection.simulation.event !== null) {
    const full = projection.simulation.event.cost
    if (action.choice === 'transparent') return { value: money(full), note: 'plná náprava při příští uzávěrce', conditional: true }
    if (action.choice === 'targeted') return { value: money(Math.ceil(full / 2)), note: 'omezená náprava při příští uzávěrce', conditional: true }
    return { value: '0 nyní', note: 'náklad a škoda se mohou přesunout do dalších období', conditional: true }
  }
  if (action.intent === 'campaign') {
    const costs: Record<string, number> = { canvass: 10, debate: 8, research: 6 }
    if (costs[action.choice] !== undefined) return { value: `${costs[action.choice]} zdrojů`, note: 'stranické zdroje; nezaměňovat za veřejné peníze', conditional: false }
  }
  return { value: 'Nedostupná před potvrzením', note: 'cena se vyhodnotí v pravidlech a může se projevit až při uzávěrce', conditional: true }
}

function Kpi({ label, value, note, tone = '' }: { readonly label: string; readonly value: string; readonly note: string; readonly tone?: string }) {
  return <article className={`expanded-kpi ${tone}`}><span>{label}</span><strong>{value}</strong><small>{note}</small></article>
}

function ActionCard({ action, projection, busy, onAction }: { readonly action: ExpandedProjection['simulation']['actions'][number]; readonly projection: ExpandedProjection; readonly busy: boolean; readonly onAction: (action: TrustedExpandedAction) => void }) {
  const price = priceFor(action, projection)
  const command = () => onAction(createTrustedExpandedAction({ type: 'expanded-action', schemaVersion: 1, rulesId: projection.identity.rulePackVersion, action: { kind: 'choose', intent: action.intent, choice: action.choice } }))
  return <li className="expanded-action-card">
    <div className="expanded-card-topline"><span className="expanded-card-index">{action.intent}</span><span className={price.conditional ? 'expanded-condition' : 'expanded-price'}>{price.value}</span></div>
    <h3>{action.label}</h3>
    <p>{action.description}</p>
    <dl className="expanded-card-facts">
      <div><dt>Cena / závazek</dt><dd>{price.value}</dd></div>
      <div><dt>Vyhodnocení</dt><dd>{price.note}</dd></div>
      <div><dt>Původ</dt><dd>Pravidla {projection.identity.rulePackVersion}</dd></div>
    </dl>
    <button type="button" className="button button-primary expanded-action-button" disabled={busy} onClick={command}>{busy ? 'Přepočítávám…' : 'Potvrdit rozhodnutí'} <span aria-hidden="true">→</span></button>
  </li>
}

function DecisionRail({ projection, busy, onAction }: { readonly projection: ExpandedProjection; readonly busy: boolean; readonly onAction: (action: TrustedExpandedAction) => void }) {
  const actions = projection.simulation.actions
  return <section className="expanded-decisions" aria-labelledby="expanded-decisions-heading" aria-busy={busy}>
    <div className="expanded-section-heading"><div><p className="eyebrow">ROZHODOVACÍ FRONT</p><h2 id="expanded-decisions-heading">Co uděláte teď?</h2></div><span>{actions.length} ověřených možností</span></div>
    {actions.length === 0 ? <p className="expanded-empty">V této fázi není k dispozici žádná další veřejná volba.</p> : <ol className="expanded-action-grid">{actions.map((action) => <ActionCard key={`${action.intent}-${action.choice}`} action={action} projection={projection} busy={busy} onAction={onAction} />)}</ol>}
  </section>
}

function FinancialEvidence({ projection }: { readonly projection: ExpandedProjection }) {
  const accounts = projection.simulation.fiscal.accounts
  const history = projection.monthlyHistory.at(-1)
  return <section className="expanded-evidence" aria-labelledby="expanded-evidence-heading">
    <div className="expanded-section-heading"><div><p className="eyebrow">VEŘEJNÁ ÚČETNÍ STOPA</p><h2 id="expanded-evidence-heading">Co už se skutečně zaplatilo</h2></div><span>platby nejsou plánované výdaje</span></div>
    <div className="expanded-evidence-grid">
      <article className="expanded-evidence-card"><span className="expanded-evidence-label">Poslední uzávěrka</span><strong>{history === undefined ? '—' : date(history.date)}</strong><dl className="expanded-card-facts">
        <div><dt>Příjmy</dt><dd>{history === undefined ? '—' : money(history.revenue)}</dd></div><div><dt>Výdaje</dt><dd>{history === undefined ? '—' : money(history.spending)}</dd></div><div><dt>Saldo</dt><dd>{history === undefined ? '—' : money(history.balance)}</dd></div><div><dt>Dluhové financování</dt><dd>{history === undefined ? '—' : money(history.borrowing)}</dd></div>
      </dl></article>
      <article className="expanded-evidence-card"><span className="expanded-evidence-label">Aktuální ledger</span><strong>{accounts === null ? 'Nedostupné' : `${accounts.flows.length} toků`}</strong>{accounts === null ? <p>Účetní rozpad se objeví po první měsíční uzávěrce.</p> : <dl className="expanded-card-facts"><div><dt>Skutečně vybráno</dt><dd>{money(accounts.governmentRevenue)}</dd></div><div><dt>Skutečně zaplaceno</dt><dd>{money(accounts.governmentExpenditure)}</dd></div><div><dt>Úroky</dt><dd>{money(accounts.interest)}</dd></div><div><dt>Nezaúčtované výdaje</dt><dd>{money(accounts.unfundedSpending)}</dd></div></dl>}</article>
    </div>
    <p className="expanded-footnote">Původ: public projection · simulated · skutečné toky jsou oddělené od přislíbených nebo plánovaných efektů.</p>
  </section>
}

function Causes({ projection }: { readonly projection: ExpandedProjection }) {
  const recent = projection.causes.slice(-5).reverse()
  return <section className="expanded-evidence" aria-labelledby="expanded-causes-heading"><div className="expanded-section-heading"><div><p className="eyebrow">PROČ SE TO STALO</p><h2 id="expanded-causes-heading">Příčiny a závazky</h2></div><span>{projection.causeCount} veřejných záznamů</span></div>
    {projection.pendingEffects.length > 0 && <div className="expanded-pending"><strong>Čekající efekt</strong>{projection.pendingEffects.map((cause) => <div key={cause.causeId}><span>{CAUSE_NAMES[cause.kind]} · aktivuje se {cause.effectiveAt === null ? 'později' : date(cause.effectiveAt)}</span><b>{cause.breakdown.length === 0 ? 'bez částky' : money(cause.breakdown.reduce((sum, item) => sum + item.amount, 0))}</b></div>)}</div>}
    <ul className="expanded-cause-list">{recent.length === 0 ? <li className="expanded-empty">Zatím nebyl zaznamenán žádný veřejný dopad.</li> : recent.map((cause) => <li key={cause.causeId}><div><span className="expanded-cause-kind">{CAUSE_NAMES[cause.kind]}</span><small>{cause.originOperationId} · pozorováno {date(cause.observedAt)}</small></div><strong>{cause.breakdown.length === 0 ? '—' : cause.breakdown.map((item) => money(item.amount)).join(' · ')}</strong><p>{cause.status === 'paid' ? 'Skutečně zaplaceno.' : cause.status === 'planned' ? 'Přislíbeno; dosud nejde o hotovostní platbu.' : cause.status === 'cancelled' ? 'Zrušeno před účinností.' : 'Promítnuto do veřejného ukazatele.'}</p></li>)}</ul>
  </section>
}

function Timeline({ projection }: { readonly projection: ExpandedProjection }) {
  return <section className="expanded-timeline" aria-labelledby="expanded-timeline-heading"><div className="expanded-section-heading"><div><p className="eyebrow">ČASOVÁ OSA</p><h2 id="expanded-timeline-heading">Měsíce pod kontrolou</h2></div><span>uzávěrka ≠ plán</span></div>
    {projection.monthlyHistory.length === 0 ? <p className="expanded-empty">První měsíční uzávěrka ještě neproběhla.</p> : <ol className="expanded-history-list">{projection.monthlyHistory.slice().reverse().map((row) => <li key={row.operationId}><div className="expanded-history-date"><strong>{String(row.period).padStart(2, '0')}</strong><span>{date(row.date)}</span></div><div><strong>{money(row.balance)}</strong><small>saldo · {row.budgetOriginKind} · {row.operationId}</small></div><div><span>Příjmy</span><b>{money(row.revenue)}</b></div><div><span>Výdaje</span><b>{money(row.spending)}</b></div><div><span>Pokladna po uzávěrce</span><b>{money(row.treasuryClosing)}</b></div></li>)}</ol>}
  </section>
}

function GoalsAndEnding({ projection }: { readonly projection: ExpandedProjection }) {
  const simulation = projection.simulation
  const election = simulation.election
  return <section className="expanded-ending" aria-labelledby="expanded-ending-heading"><div className="expanded-section-heading"><div><p className="eyebrow">VYHODNOCENÍ</p><h2 id="expanded-ending-heading">Cíle a volební realita</h2></div><span>{projection.phase === 'complete' ? 'uzavřeno' : 'průběžné'}</span></div>
    <div className="expanded-ending-grid"><article className="expanded-ending-card"><span className="expanded-evidence-label">Cíle mandátu</span><ul className="expanded-goal-list">{simulation.goals.map((goal) => <li key={goal.id} data-status={goal.status}><div><strong>{goal.label}</strong><span>{goal.status === 'achieved' ? 'Splněno' : goal.status === 'failed' ? 'Nesplněno' : 'Probíhá'}</span></div><p><b>{goal.unit === 'bps' ? percent(goal.current) : goal.current}</b><small>prahová hodnota: {goal.unit === 'bps' ? percent(goal.target) : goal.target}</small></p></li>)}</ul></article>
      <article className="expanded-ending-card"><span className="expanded-evidence-label">Volební výsledek</span>{election === null ? <><strong>Ještě není k dispozici</strong><p>Průzkum ani průběžná podpora nejsou volební výsledek. Ten vznikne až po volebním kroku pravidel.</p></> : <><strong>{election.winner === 'player' ? 'Vítězství' : 'Porážka'}</strong><p>{election.reason}</p><dl className="expanded-card-facts"><div><dt>Hlasy</dt><dd>{election.votes.map((value) => NUMBER.format(value)).join(' / ')}</dd></div><div><dt>Mandáty</dt><dd>{election.seats.join(' / ')}</dd></div></dl></>}</article>
    </div>
  </section>
}

export interface ExpandedCampaignPanelProps {
  readonly projection: ExpandedProjection
  readonly snapshot: ProjectionSnapshot
  readonly busy: boolean
  readonly error?: string
  readonly activeView: 'overview' | 'agenda' | 'state' | 'politics' | 'media' | 'more'
  readonly onNavigate: (id: CommandSection) => void
  readonly onAction: (action: TrustedExpandedAction) => void
  readonly onRestart: () => void
}

export function ExpandedCampaignPanel({ projection, snapshot, busy, error, activeView, onNavigate, onAction, onRestart }: ExpandedCampaignPanelProps) {
  const phaseHeading = useRef<HTMLHeadingElement | null>(null)
  useEffect(() => { phaseHeading.current?.focus() }, [projection.operationId])
  const view = activeView === 'overview' || activeView === 'agenda' ? activeView : 'overview'
  return <div className="expanded-play" aria-label="V3 publicní herní projekce">
    <header className="expanded-heading"><div><p className="eyebrow">PUBLIC PROJECTION / SIMULATED</p><h1>{modeLabel(projection)}</h1><p className="expanded-fiction">Veřejná projekce pravidel {projection.identity.rulePackVersion}. Zdroj živých dat: nedostupný; tato hra je deterministická simulace.</p></div><div className="expanded-clock"><time dateTime={projection.date}>{date(projection.date)}</time><span>{projection.operationId} · den {projection.dayIndex}</span></div></header>
    <section className="expanded-stage" aria-labelledby="expanded-stage-heading"><div><p className="eyebrow">{PHASE_NAMES[projection.phase]} / {STAGE_NAMES[projection.stage]}</p><h2 id="expanded-stage-heading" ref={phaseHeading} tabIndex={-1}>{projection.phase === 'complete' ? (projection.simulation.ending?.title ?? 'Výsledek mandátu') : `Tah ${projection.simulation.round}: ${STAGE_NAMES[projection.stage]}`}</h2><p>{projection.simulation.ending?.reason ?? 'Každý dopad níže pochází z ověřené veřejné projekce. Cena může být podmíněná a plánovaný efekt není totéž co zaplacená částka.'}</p></div><span className="expanded-live-badge">{projection.provenance} · {projection.identity.scenarioPackHash.slice(0, 18)}…</span></section>
    <div className="expanded-kpi-strip"><Kpi label="Pokladna" value={money(projection.simulation.economy.treasury)} note="stav k datu" /><Kpi label="Veřejný dluh" value={money(projection.simulation.economy.publicDebt)} note={`dluh / HDP ${percent(projection.simulation.economy.debtToGdpBps)}`} /><Kpi label="Měsíční saldo" value={money(projection.simulation.economy.balance)} note="příjmy − výdaje" tone={projection.simulation.economy.balance < 0 ? 'is-risk' : ''} /><Kpi label="Podpora" value={`${NUMBER.format(projection.simulation.society.approval)} %`} note="veřejné hodnocení" /><Kpi label="Služby" value={`${NUMBER.format(projection.simulation.society.services)} %`} note="dostupnost regionů" /></div>
    {error && <p className="expanded-error" role="alert">{error}</p>}
    {view === 'overview' && <div className="expanded-command-grid"><div><TacticalMap snapshot={snapshot} fictional pending={busy} stale={error !== undefined} onNavigate={onNavigate} /><DecisionRail projection={projection} busy={busy} onAction={onAction} /></div><div className="expanded-side-rail"><Causes projection={projection} /><FinancialEvidence projection={projection} /></div></div>}
    {view === 'agenda' && <><DecisionRail projection={projection} busy={busy} onAction={onAction} /><FinancialEvidence projection={projection} /></>}
    {activeView === 'state' && <><FinancialEvidence projection={projection} /><Timeline projection={projection} /></>}
    {activeView === 'politics' && <><Causes projection={projection} /><GoalsAndEnding projection={projection} /></>}
    {activeView === 'media' && <><Causes projection={projection} /><GoalsAndEnding projection={projection} /></>}
    {activeView === 'more' && <><Timeline projection={projection} /><GoalsAndEnding projection={projection} /></>}
    {projection.phase === 'complete' && activeView === 'overview' && <GoalsAndEnding projection={projection} />}
    <footer className="expanded-footer"><span>Origin: seed {projection.identity.scenarioPackId.replace('fictional-expanded-3.0.0-', '')} · {projection.identity.scenarioPackHash}</span><span>Checkpoint se ověřuje při každém načtení</span><button type="button" className="button button-secondary" onClick={onRestart}>Nová hra</button></footer>
  </div>
}
