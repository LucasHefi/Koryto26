import { useEffect, useRef } from 'react'
import type { ReactNode } from 'react'
import type { MandateIntent, MandateProjection, MandateStage } from '../../../packages/engine-core/src/mandate-types.ts'
import type { MandateSector } from '../../../packages/engine-core/src/mandate-economy.ts'
import type { ProjectionSnapshot } from '../../../packages/app-integration/src/projection.ts'
import { TacticalMap, type CommandSection } from './CommandCenter'

type MandateView = 'overview' | 'agenda' | 'state' | 'politics' | 'public' | 'more'
interface MandatePanelProps {
  readonly campaign: MandateProjection
  readonly view: MandateView
  readonly onAction: (intent: MandateIntent, choice: string) => void
  readonly busy: boolean
  readonly error?: string
  readonly onRestart: () => void
  readonly snapshot: ProjectionSnapshot
  readonly onNavigate: (id: CommandSection) => void
}

const numberFormat = new Intl.NumberFormat('cs-CZ', { maximumFractionDigits: 2 })
const number = (value: number) => numberFormat.format(value)
const percent = (basisPoints: number) => `${number(basisPoints / 100)} %`
const money = (value: number) => `${number(value)} mil. j.`
const date = (value: string) => value.split('-').reverse().join('. ')
const PARTIES = ['Aurora', 'Bříza', 'Jiskra'] as const
const SECTORS: Record<MandateSector, string> = { government: 'Stát', households: 'Domácnosti', firms: 'Podniky', banks: 'Banky', foreign: 'Zahraničí' }
const MODE_NAMES: Record<MandateProjection['mode'], string> = { mandate: 'Vládní mandát', crisis: 'Země v krizi', career: 'Politická kariéra', sandbox: 'Volná hra' }
const VIEW_NAMES: Record<MandateView, string> = { overview: 'Velín vlády', agenda: 'Vaše agenda', state: 'Stát a ekonomika', politics: 'Politická scéna', public: 'Média a veřejnost', more: 'Příběh vaší vlády' }
const STAGES: Record<MandateStage, { title: string; description: string }> = {
  budget: { title: 'Sestavení rozpočtu', description: 'Vyberte finanční směr vlády. Schválený rozpočet vymezí prostor pro další rozhodování.' },
  'budget-vote': { title: 'Rozpočet před sněmovnou', description: 'Rozpočtový návrh čeká na parlament. Výsledek se promítne do hospodaření státu.' },
  'budget-return': { title: 'Rozpočet se vrací', description: 'Návrh potřebuje další rozhodnutí. Zvažte dostupné úpravy a pravidla provizoria.' },
  allocation: { title: 'Rozdělení prostředků', description: 'Regiony mají rozdílné potřeby. Určete, kam mají směřovat dostupné prostředky.' },
  policy: { title: 'Priorita pro tento měsíc', description: 'Zvolte další politiku podle stavu země, rozpočtu a svých dlouhodobých cílů.' },
  amendment: { title: 'Podoba návrhu', description: 'Rozhodněte o znění návrhu před dalším projednáváním.' },
  negotiation: { title: 'Jednání o podpoře', description: 'Programová shoda a ústupky ovlivní podporu poslanců i pozdější důsledky zákona.' },
  chamber: { title: 'Hlasování sněmovny', description: 'Poslanci rozhodnou o předloženém návrhu podle vyjednané podpory a svých priorit.' },
  senate: { title: 'Projednání v Senátu', description: 'Návrh pokračuje další institucí. Sledujte její stanovisko a dostupné kroky.' },
  president: { title: 'Rozhodnutí prezidenta', description: 'Přijetí parlamentem není posledním krokem. Návrh čeká na prezidentské rozhodnutí.' },
  court: { title: 'Ústavní přezkum', description: 'Soud posoudí návrh podle pravidel této fiktivní země. Výsledek určí jeho další osud.' },
  implementation: { title: 'Realizace a události', description: 'Řešte aktuální situaci a posuňte čas k účinnosti opatření a měsíční uzávěrce.' },
  communication: { title: 'Vysvětlete své výsledky', description: 'Zvolte způsob komunikace s veřejností. Dosah sdělení a jeho důvěryhodnost se liší.' },
  campaign: { title: 'Práce s voliči', description: 'Rozhodněte, jak využijete prostředky strany pro další politickou práci.' },
  'month-end': { title: 'Měsíc je uzavřen', description: 'Projděte výsledky, poslední zprávy a pokračujte do dalšího období.' },
  election: { title: 'Volební den', description: 'Průzkumy poskytly odhad. Volby nyní rozhodnou o skutečném rozdělení mandátů.' },
  formation: { title: 'Sestavení nové vlády', description: 'Volební výsledek určuje možnosti jednání. Rozhodněte o povolebním uspořádání.' },
  opposition: { title: 'Práce v opozici', description: 'Vládu vede jiná strana. Volte vlastní politický postup a připravujte se na další volby.' },
  complete: { title: 'Výsledek vaší hry', description: 'Projděte stav země, dosažené cíle a rozhodnutí, která váš příběh utvářela.' },
}

function Metric({ label, value, note }: { readonly label: string; readonly value: string; readonly note?: string }) {
  return <div className="mandate-metric"><dt>{label}</dt><dd>{value}</dd>{note && <small>{note}</small>}</div>
}
function Facts({ rows }: { readonly rows: ReadonlyArray<readonly [string, ReactNode]> }) {
  return <dl className="mandate-facts">{rows.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
}
function Section({ title, kicker, children, className = '' }: { readonly title: string; readonly kicker?: string; readonly children: ReactNode; readonly className?: string }) {
  return <section className={`mandate-card ${className}`} aria-label={title}>{kicker && <p className="mandate-kicker">{kicker}</p>}<h2>{title}</h2>{children}</section>
}

function Decisions({ campaign, onAction, busy }: Pick<MandatePanelProps, 'campaign' | 'onAction' | 'busy'>) {
  if (campaign.actions.length === 0) return null
  return <section className="mandate-decisions" aria-labelledby="mandate-decisions-heading" aria-busy={busy}>
    <div className="mandate-section-heading"><div><p className="mandate-kicker">Váš tah</p><h2 id="mandate-decisions-heading">{campaign.actions.length === 1 ? 'Další krok' : 'Dostupná rozhodnutí'}</h2></div><span>{busy ? 'Zpracování…' : 'Důsledky najdete u každé volby'}</span></div>
    <ul className="mandate-choices">{campaign.actions.map((action, index) => <li key={`${action.intent}-${action.choice}`}>
      <span className="mandate-choice-index" aria-hidden="true">{String(index + 1).padStart(2, '0')}</span>
      <h3>{action.label}</h3><p id={`mandate-choice-${index}-description`}>{action.description}</p>
      <button type="button" className="mandate-button" disabled={busy} data-intent={action.intent} data-choice={action.choice} aria-describedby={`mandate-choice-${index}-description`} onClick={() => onAction(action.intent, action.choice)}>{action.label}<span aria-hidden="true">→</span></button>
    </li>)}</ul>
  </section>
}

function Goals({ campaign }: Pick<MandatePanelProps, 'campaign'>) {
  const statuses = { active: 'Probíhá', achieved: 'Splněno', failed: 'Nesplněno' } as const
  const goalValue = (value: number, unit: string) => unit === 'bps' ? percent(value) : unit === 'mil.' ? money(value) : `${number(value)} ${unit}`
  return <Section title="Vaše cíle" kicker={MODE_NAMES[campaign.mode]}>
    <ul className="mandate-goals">{campaign.goals.map((goal) => <li key={goal.id} data-status={goal.status}>
      <div><h3>{goal.label}</h3><span className="mandate-badge">{statuses[goal.status]}</span></div>
      <p><strong>{goalValue(goal.current, goal.unit)}</strong><span>Cíl: {goalValue(goal.target, goal.unit)}</span></p>
    </li>)}</ul>
    <Facts rows={[
      ['Vaše role', campaign.career.role === 'government' ? 'Ve vládě' : 'V opozici'],
      ['Odehrané mandáty', number(campaign.career.termsServed)],
      ['Vyhrané volby', number(campaign.career.electionsWon)],
      ['Reputace', `${number(campaign.career.reputation)} bodů`],
      ['Zdroje strany', `${number(campaign.career.resources)} bodů`],
      ['Průběžné skóre', `${number(campaign.career.score)} bodů`],
    ]} />
  </Section>
}

function CurrentEvent({ campaign }: Pick<MandatePanelProps, 'campaign'>) {
  const event = campaign.event
  if (event === null) return null
  return <Section title={event.title} kicker={event.resolved ? 'Vyřešená událost' : 'Aktuální událost'} className={event.resolved ? 'mandate-event' : 'mandate-event mandate-event-active'}>
    <p>{event.description}</p>
    <Facts rows={[
      ['Závažnost', number(event.severity)],
      ['Návrh úplné nápravy', money(event.cost)],
      ['Stav', event.resolved ? 'Reakce zaznamenána' : 'Čeká na vaši reakci'],
    ]} />
    {event.response !== null && <p className="mandate-explanation">{event.response}</p>}
  </Section>
}

function Economy({ campaign, compact = false }: { readonly campaign: MandateProjection; readonly compact?: boolean }) {
  const { economy, society } = campaign
  return <section className="mandate-data" aria-labelledby="mandate-economy-heading">
    <div className="mandate-section-heading"><h2 id="mandate-economy-heading">Stav země</h2><span>Simulace · {date(campaign.date)}</span></div>
    <dl className="mandate-metrics">
      <Metric label="Veřejný dluh" value={money(economy.publicDebt)} note={`Dluh / HDP: ${percent(economy.debtToGdpBps)}`} />
      <Metric label="Měsíční saldo" value={money(economy.balance)} note="Příjmy minus výdaje" />
      <Metric label="Inflace" value={percent(economy.inflationBps)} note="Modelovaný růst cen" />
      <Metric label="Důvěra" value={`${number(society.trust)} %`} note="Důvěra v instituce" />
      <Metric label="Veřejné služby" value={`${number(society.services)} %`} note="Souhrnná úroveň služeb" />
      <Metric label="Podpora vlády" value={`${number(society.approval)} %`} note="Hodnocení obyvatel" />
      {!compact && <>
        <Metric label="Státní pokladna" value={money(economy.treasury)} note="Dostupná rezerva" />
        <Metric label="HDP" value={money(economy.gdp)} note="Roční výkon modelované ekonomiky" />
        <Metric label="Nezaměstnanost" value={percent(economy.unemploymentBps)} />
        <Metric label="Sazba centrální banky" value={percent(economy.rateBps)} note="Rozhoduje nezávislá banka" />
        <Metric label="Daňové příjmy" value={money(economy.taxRevenue)} note="Poslední měsíční uzávěrka" />
        <Metric label="Veřejné výdaje" value={money(economy.spending)} note="Poslední měsíční uzávěrka" />
      </>}
    </dl>
    <p className="mandate-footnote">Částky jsou v milionech fiktivních měnových jednotek (mil. j.). Údaje vycházejí z herní simulace.</p>
  </section>
}

function Regions({ campaign }: Pick<MandatePanelProps, 'campaign'>) {
  return <Section title="Regiony a veřejné služby" kicker="Důsledky na místní úrovni">
    <div className="mandate-region-grid">{campaign.regions.map((region) => <article className="mandate-region" key={region.id}>
      <h3>{region.name}</h3><p>{number(region.population)} obyvatel</p>
      <Facts rows={[
        ['Veřejné služby', `${number(region.services)} %`], ['Prosperita', `${number(region.prosperity)} %`],
        ['Podíl přidělených prostředků', percent(region.allocationBps)], ['Poslední investice', money(region.lastInvestment)],
      ]} />
    </article>)}</div>
  </Section>
}

function Fiscal({ campaign }: Pick<MandatePanelProps, 'campaign'>) {
  const { fiscal, economy } = campaign
  const budgetStatus = { pending: 'Návrh čeká na schválení', approved: 'Schválený rozpočet', provisional: 'Rozpočtové provizorium' } as const
  const stances = { balanced: 'Vyvážený', prudent: 'Obezřetný', growth: 'Růstový' } as const
  return <div className="mandate-columns">
    <Section title={`Rozpočet ${fiscal.year}`} kicker={budgetStatus[fiscal.status]}>
      <Facts rows={[
        ['Rozpočtový směr', stances[fiscal.stance]], [fiscal.status === 'provisional' ? 'Limit provizoria / měsíc' : 'Měsíční rámec', money(fiscal.monthlyCeiling)],
        ['Efektivní sazba daně', percent(fiscal.budget.taxRateBps)],
        ['Zdravotnictví', money(fiscal.budget.health)], ['Školství', money(fiscal.budget.education)],
        ['Infrastruktura', money(fiscal.budget.infrastructure)], ['Bezpečnost', money(fiscal.budget.security)], ['Sociální dávky', money(fiscal.budget.benefits)],
      ]} />
      <p className="mandate-footnote">Rozpočtové kapitoly uvádějí plánované měsíční částky. Skutečné toky najdete v poslední uzávěrce.</p>
    </Section>
    <Section title="Výkon a příjmy ekonomiky" kicker="Souvislosti hospodaření">
      <Facts rows={[
        ['Nominální HDP za rok', money(economy.nominalGdp)], ['Reálný HDP za rok', money(economy.realGdp)],
        ['Cenový index', `${number(economy.priceIndexBps / 100)} bodů`],
        ['Spotřeba domácností / měsíc', money(economy.consumption)], ['Soukromé investice / měsíc', money(economy.investment)],
        ['Vládní nákupy / měsíc', money(economy.government)], ['Vývoz / měsíc', money(economy.exports)], ['Dovoz / měsíc', money(economy.imports)],
        ['Obchodní saldo / měsíc', money(economy.currentAccount)], ['Disponibilní příjem / měsíc', money(economy.disposableIncome)],
        ['Kurzový index', `${number(economy.exchangeRateBps / 100)} bodů`],
      ]} />
      <p className="mandate-footnote">Cenový index začíná na 100 bodech. Reálný HDP zohledňuje změnu cen; nominální HDP používá běžné ceny. Index kurzu má referenční úroveň 100 bodů.</p>
    </Section>
  </div>
}

function Bank({ campaign }: Pick<MandatePanelProps, 'campaign'>) {
  const { bank } = campaign
  const choices = { yes: 'Pro návrh', no: 'Proti návrhu', abstain: 'Zdržel se' } as const
  return <Section title="Nezávislá centrální banka" kicker="Měnová politika">
    {bank === null ? <p>První měsíční zpráva ještě nebyla zveřejněna. Aktuální sazba je {percent(campaign.economy.rateBps)}.</p> : <>
      <p>{bank.reason}</p><Facts rows={[
        ['Aktuální sazba', percent(bank.rateBps)], ['Předchozí sazba', percent(bank.previousRateBps)],
        ['Jednání v tomto období', bank.meetingDate === null ? 'Neproběhlo' : <time dateTime={bank.meetingDate}>{date(bank.meetingDate)}</time>],
        ['Příští jednání', <time dateTime={bank.nextMeetingDate}>{date(bank.nextMeetingDate)}</time>],
        ...(bank.scheduled ? [['Návrh sazby', percent(bank.proposedRateBps)], ['Hlasování pro / proti / zdržel se', `${bank.yes} / ${bank.no} / ${bank.abstain}`]] as const : []),
      ]} />
      {bank.votes.length > 0 && <ul className="mandate-bank-votes" aria-label="Hlasy fiktivních členů bankovní rady">{bank.votes.map((vote, index) => <li key={vote.memberId}><span>Člen rady {index + 1}</span><strong>{choices[vote.choice]}</strong></li>)}</ul>}
    </>}
    <p className="mandate-footnote">Vláda sazbu přímo neurčuje. Rozhodnutí bankovní rady ovlivňuje následující období.</p>
  </Section>
}

function Policies({ campaign }: Pick<MandatePanelProps, 'campaign'>) {
  return <Section title="Platná opatření" kicker="Co už se promítá do řízení země">
    <Facts rows={[
      ['Investice do infrastruktury', `Stupeň ${number(campaign.levels.investment)}`],
      ['Rozpočtová stabilizace', `Stupeň ${number(campaign.levels.stability)}`],
      ['Daňové úlevy', `Stupeň ${number(campaign.levels.relief)}`],
      ['Vzdělání a dostupnost služeb', `Stupeň ${number(campaign.levels.education)}`],
      ['Bezpečnost', `Stupeň ${number(campaign.levels.security)}`],
    ]} />
    <p className="mandate-footnote">Stupně zachycují účinná opatření. Právě projednávaný návrh se zde projeví až po účinnosti.</p>
  </Section>
}

function Accounts({ campaign }: Pick<MandatePanelProps, 'campaign'>) {
  const accounts = campaign.fiscal.accounts
  const flowNames: Readonly<Record<string, string>> = {
    exports: 'Vývoz', wages: 'Mzdy', 'income-tax': 'Daň z příjmů domácností', 'profit-tax': 'Daň z příjmů podniků', 'bond-issue': 'Nové státní dluhopisy',
    'debt-interest': 'Úroky z dluhu', benefits: 'Sociální dávky', health: 'Zdravotnictví', education: 'Školství', 'public-investment': 'Veřejné investice',
    security: 'Bezpečnost', 'emergency-purchases': 'Mimořádné nákupy', dividends: 'Dividendy', 'consumer-imports': 'Dovoz pro domácnosti',
    'domestic-consumption': 'Domácí spotřeba', 'private-investment': 'Soukromé investice', 'business-imports': 'Dovoz pro podniky', 'bond-redemption': 'Splacení státních dluhopisů',
  }
  return <Section title="Kam peníze skutečně plynou" kicker={accounts === null ? 'Uzávěrka zatím neproběhla' : `Účty za měsíc ${accounts.month}`}>
    {accounts === null ? <p>Po první uzávěrce se zobrazí skutečné příjmy, výdaje a změny peněžních prostředků jednotlivých sektorů.</p> : <>
      <Facts rows={[
        ['Daňové příjmy', money(accounts.governmentRevenue)], ['Skutečné veřejné výdaje', money(accounts.governmentExpenditure)], ['Veřejné saldo', money(accounts.governmentBalance)],
        ['Nové půjčky státu', money(accounts.borrowing)], ['Splacená jistina', money(accounts.debtRepayment)], ['Zaplacené úroky', money(accounts.interest)], ['Nefinancované výdaje', money(accounts.unfundedSpending)],
      ]} />
      <div className="mandate-sector-grid">{accounts.sectors.map((sector) => <article className="mandate-sector" key={sector.sector}><h3>{SECTORS[sector.sector]}</h3><Facts rows={[
        ['Počáteční prostředky', money(sector.opening)], ['Příjmy', money(sector.inflows)], ['Výdaje', money(sector.outflows)], ['Změna prostředků', money(sector.net)], ['Konečné prostředky', money(sector.closing)],
      ]} /></article>)}</div>
      <details className="mandate-ledger"><summary>Jednotlivé peněžní toky</summary><ul>{accounts.flows.map((flow) => <li key={flow.id}><div><strong>{flowNames[flow.id.replace(/^\d+-/, '')] ?? 'Peněžní převod'}</strong><span>{SECTORS[flow.from]} → {SECTORS[flow.to]}</span></div><b>{money(flow.amount)}</b></li>)}</ul></details>
      <p className="mandate-footnote">Celkové peněžní prostředky: {money(accounts.cashBefore)} na začátku a {money(accounts.cashAfter)} na konci období. Půjčky a splátky financují stát; daňové příjmy jsou uvedeny samostatně.</p>
    </>}
  </Section>
}

function Election({ campaign }: Pick<MandatePanelProps, 'campaign'>) {
  const election = campaign.election
  if (election === null) return null
  return <Section title="Poslední volební výsledek" kicker="Zveřejněné výsledky">
    <p>{election.reason}</p>
    <table className="mandate-table"><caption>Hlasy a mandáty fiktivních stran</caption><thead><tr><th scope="col">Strana</th><th scope="col">Hlasy</th><th scope="col">Mandáty</th></tr></thead><tbody>
      {PARTIES.map((party, index) => <tr key={party}><th scope="row">{party}{index === 0 && <small>Vaše strana</small>}</th><td>{percent(election.votes[index]!)}</td><td>{number(election.seats[index]!)}</td></tr>)}
    </tbody></table>
  </Section>
}

function Politics({ campaign }: Pick<MandatePanelProps, 'campaign'>) {
  const { institutions, coalition, legislation, policy } = campaign
  const senate = { pending: 'Čeká na projednání', approved: 'Schváleno', returned: 'Vráceno sněmovně', overridden: 'Přehlasováno sněmovnou', skipped: 'Tento návrh Senát neprojednává' } as const
  const president = { pending: 'Čeká na rozhodnutí', signed: 'Podepsáno', vetoed: 'Prezidentské veto', overridden: 'Veto přehlasováno' } as const
  const court = { none: 'Bez přezkumu', pending: 'Probíhá přezkum', upheld: 'Návrh obstál', struck: 'Návrh zrušen' } as const
  const administration = { majority: 'Většinová vláda', 'tolerated-minority': 'Tolerovaná menšinová správa', caretaker: 'Dočasná správa bez parlamentní důvěry' } as const
  return <>
    <div className="mandate-columns">
      <Section title="Kdo má podporu" kicker="Parlament a vláda">
        <Facts rows={[
          ['Vládu vede', institutions.government === 'player' ? 'Aurora' : institutions.government === 'birch' ? 'Bříza' : 'Jiskra'],
          ['Vládní partner', institutions.governmentPartner === null ? 'Bez koaličního partnera' : institutions.governmentPartner === 'birch' ? 'Bříza' : 'Jiskra'],
          ['Postavení vlády', administration[institutions.administration]],
          ['Stabilita vlády', `${number(institutions.confidence)} / 100 bodů`],
        ]} />
        <dl className="mandate-party-seats">{PARTIES.map((party, index) => <div key={party}><dt>{party}</dt><dd>{number(institutions.seats[index]!)}<small>mandátů</small></dd></div>)}</dl>
      </Section>
      <Section title={policy?.title ?? 'Návrh ještě není vybraný'} kicker="Aktuální legislativa">
        <p>{policy?.description ?? 'Vládní prioritu zvolíte v příslušné fázi agendy.'}</p>
        <Facts rows={[
          ['Podoba návrhu', institutions.revision === 'balanced' ? 'Upravené znění' : 'Původní znění'],
          ['Partner při vyjednávání', coalition.partner ?? 'Bez partnera'],
          ['Stav jednání', coalition.status], [campaign.career.role === 'opposition' ? 'Vaše opoziční mandáty' : 'Vyjednaná podpora', `${number(coalition.supportSeats)} mandátů`],
        ]} />
        <p className="mandate-explanation">{coalition.reason}</p>
      </Section>
    </div>
    <Section title="Průchod institucemi" kicker="Výsledek projednávání">
      <div className="mandate-institutions">
        <article><h3>Sněmovna</h3><p>{legislation.status === 'idle' ? 'Návrh v projednávání' : legislation.status === 'passed' ? 'Zákon přijat' : 'Návrh neprošel'}</p><Facts rows={[
          ['Pro', number(legislation.yes)], ['Proti', number(legislation.no)], ['Zdrželo se', number(legislation.abstain)],
        ]} /></article>
        <article><h3>Senát</h3><p>{senate[institutions.senate]}</p></article>
        <article><h3>Prezident</h3><p>{president[institutions.president]}</p></article>
        <article><h3>Ústavní soud</h3><p>{court[institutions.court]}</p></article>
      </div>
      <p className="mandate-explanation">{legislation.effectiveOn === null ? 'Termín účinnosti tohoto návrhu není stanoven.' : <>Účinnost: <strong><time dateTime={legislation.effectiveOn}>{date(legislation.effectiveOn)}</time></strong>. Stav realizace sledujte v průběžných zprávách.</>}</p>
    </Section>
    <Election campaign={campaign} />
  </>
}

function PublicDebate({ campaign }: Pick<MandatePanelProps, 'campaign'>) {
  const { poll, media } = campaign
  const channels = { none: 'Zatím bez sdělení', facts: 'Zveřejněné výsledky', broadcast: 'Celostátní vysílání', local: 'Místní komunikace', campaign: 'Reklamní kampaň' } as const
  return <div className="mandate-columns">
    <Section title="Poslední průzkum" kicker="Veřejné mínění">
      {poll === null ? <p>Průzkum zatím nebyl zveřejněn.</p> : <>
        <p><time dateTime={poll.publishedOn}>{date(poll.publishedOn)}</time> · nejistota ± {number(poll.marginBps / 100)} procentního bodu</p>
        <dl className="mandate-poll">{PARTIES.map((party, index) => <div key={party}><div><dt>{party}</dt><dd>{percent(poll.shares[index]!)}</dd></div><div className="mandate-poll-track" aria-hidden="true"><span style={{ width: `${poll.shares[index]! / 100}%` }} /></div></div>)}</dl>
        <p className="mandate-footnote">Jde o odhad s nejistotou k uvedenému datu. Konečné rozdělení mandátů určí volby.</p>
      </>}
    </Section>
    <Section title="Vaše komunikace" kicker="Dosah a důvěryhodnost">
      <Facts rows={[
        ['Zvolený kanál', channels[media.channel]], ['Dosah', percent(media.reachBps)], ['Důvěryhodnost', `${number(media.credibility)} %`],
      ]} />
      <p className="mandate-explanation">{media.explanation}</p>
    </Section>
  </div>
}

function Integrity({ campaign }: Pick<MandatePanelProps, 'campaign'>) {
  const record = campaign.case
  const stage = { clear: 'Bez otevřené kauzy', article: 'Zveřejněný článek', investigation: 'Probíhá vyšetřování', trial: 'Soudní řízení', convicted: 'Odsuzující rozhodnutí', cleared: 'Kauza uzavřena bez odsouzení' } as const
  return <Section title={record.title} kicker="Kontrola veřejné moci">
    <p className="mandate-badge">{stage[record.stage]}</p><p>{record.explanation}</p>
    {record.disclosedEvidence.length > 0 && <><h3>Zveřejněné podklady</h3><ol className="mandate-news">{record.disclosedEvidence.map((item) => <li key={item.id}><time dateTime={item.publishedOn}>{date(item.publishedOn)}</time><p>{item.text}</p></li>)}</ol></>}
    {record.penalty > 0 && <p className="mandate-explanation">Veřejné náklady nápravy: {money(record.penalty)}.</p>}
  </Section>
}

function News({ campaign, compact = false }: { readonly campaign: MandateProjection; readonly compact?: boolean }) {
  const entries = compact ? campaign.news.slice(-4) : campaign.news
  return <Section title={compact ? 'Poslední zprávy' : 'Deník rozhodnutí'} kicker="Co se změnilo a proč">
    {entries.length === 0 ? <p>Po prvním kroku se zde objeví zprávy o průběhu hry.</p> : <ol className="mandate-news">{[...entries].reverse().map((item, index) => <li key={`${item.date}-${index}`}><time dateTime={item.date}>{date(item.date)}</time><p>{item.text}</p></li>)}</ol>}
  </Section>
}

function History({ campaign }: Pick<MandatePanelProps, 'campaign'>) {
  return <Section title="Přehled volebních období" kicker="Vaše politická cesta">
    {campaign.history.length === 0 ? <p>První volební období ještě nebylo vyhodnoceno.</p> : <ol className="mandate-history">{[...campaign.history].reverse().map((entry) => <li key={`${entry.term}-${entry.date}`}>
      <div><h3>Období {entry.term}</h3><time dateTime={entry.date}>{date(entry.date)}</time></div><p>{entry.summary}</p>
      <Facts rows={[
        ['Mandáty Aurory', number(entry.playerSeats)], ['Role v období', entry.role === 'government' ? 'Ve vládě' : 'V opozici'], ['Skóre', `${number(entry.score)} bodů`],
      ]} />
    </li>)}</ol>}
  </Section>
}

function Ending({ campaign, onRestart, busy }: Pick<MandatePanelProps, 'campaign' | 'onRestart' | 'busy'>) {
  const ending = campaign.ending
  if (ending === null) return null
  return <section className="mandate-ending" data-result={ending.result} aria-labelledby="mandate-ending-heading">
    <p className="mandate-kicker">{MODE_NAMES[campaign.mode]} · Konec příběhu</p><h2 id="mandate-ending-heading">{ending.title}</h2><p>{ending.reason}</p>
    <p className="mandate-ending-score"><strong>{number(ending.score)}</strong> bodů</p>
    <button type="button" className="mandate-button" disabled={busy} onClick={onRestart}>Vybrat novou hru<span aria-hidden="true">↗</span></button>
  </section>
}

export function MandatePanel({ campaign, view, onAction, busy, error, onRestart, snapshot, onNavigate }: MandatePanelProps) {
  const stage = STAGES[campaign.stage]
  const heading = useRef<HTMLHeadingElement>(null)
  const previousStage = useRef(`${campaign.round}-${campaign.stage}`)
  useEffect(() => {
    const nextStage = `${campaign.round}-${campaign.stage}`
    if (previousStage.current !== nextStage) heading.current?.focus({ preventScroll: true })
    previousStage.current = nextStage
  }, [campaign.round, campaign.stage])
  return <div className="mandate-play" data-game-date={campaign.date} data-game-round={campaign.round} data-game-stage={campaign.stage} data-game-mode={campaign.mode} data-game-version="2">
    <header className="mandate-heading"><div><p className="mandate-kicker">Koryto 26 · {MODE_NAMES[campaign.mode]}</p><h1>{VIEW_NAMES[view]}</h1></div><div className="mandate-clock"><time dateTime={campaign.date}>{date(campaign.date)}</time><span>Měsíc {campaign.round} / {campaign.totalRounds}</span><span>Období {campaign.term} · měsíc {campaign.monthInTerm}</span></div></header>
    <p className="mandate-fiction">Fikce / simulace · Aurora · {campaign.career.role === 'government' ? 'Vládní strana' : 'Opoziční strana'}</p>
    <section className="mandate-stage" aria-labelledby="mandate-stage-heading"><div><p className="mandate-kicker">{campaign.ending === null ? 'Právě teď' : 'Hra dokončena'}</p><h2 id="mandate-stage-heading" tabIndex={-1} ref={heading}>{stage.title}</h2><p>{stage.description}</p></div><span className="mandate-stage-role">{campaign.career.role === 'government' ? 'Ve vládě' : 'V opozici'}</span></section>
    <p className="mandate-live-status" role="status" aria-live="polite">{busy ? 'Probíhá zpracování rozhodnutí. Počkejte na výsledek.' : `${stage.title}. Měsíc ${campaign.round}, ${date(campaign.date)}.`}</p>
    {error && <p className="mandate-error" role="alert">{error}</p>}
    <Ending campaign={campaign} onRestart={onRestart} busy={busy} />
    {view === 'overview' && <div className="campaign-command-grid"><div className="mandate-map-shell"><TacticalMap snapshot={snapshot} fictional pending={busy} stale={error !== undefined} onNavigate={onNavigate} /></div><div className="campaign-command-actions mandate-command-actions"><CurrentEvent campaign={campaign} /><Decisions campaign={campaign} onAction={onAction} busy={busy} /></div></div>}
    {view === 'agenda' && <><CurrentEvent campaign={campaign} /><Decisions campaign={campaign} onAction={onAction} busy={busy} /></>}
    {(view === 'overview' || view === 'state') && <Economy campaign={campaign} compact={view === 'overview'} />}
    {view === 'overview' && <><div className="mandate-columns"><Goals campaign={campaign} /><News campaign={campaign} compact /></div><Election campaign={campaign} /></>}
    {view === 'agenda' && <Politics campaign={campaign} />}
    {view === 'state' && <><Fiscal campaign={campaign} /><Policies campaign={campaign} /><Bank campaign={campaign} /><Regions campaign={campaign} /><Accounts campaign={campaign} /></>}
    {view === 'politics' && <><Politics campaign={campaign} /><Goals campaign={campaign} /></>}
    {view === 'public' && <><CurrentEvent campaign={campaign} /><PublicDebate campaign={campaign} /><Integrity campaign={campaign} /><News campaign={campaign} /></>}
    {view === 'more' && <>
      <Goals campaign={campaign} /><History campaign={campaign} /><News campaign={campaign} />
      <Section title="Jak vaše rozhodnutí pokračují" kicker="Pravidla fiktivní hry"><p>Rozpočet vymezuje dostupné prostředky. Regionální rozdělení a zvolená opatření ovlivňují služby a ekonomiku. Zákony procházejí institucemi a jejich účinky se projeví po stanovené lhůtě.</p><p>Události, veřejná kontrola a politická práce mění podmínky dalšího rozhodování. Průzkumy jsou nejisté odhady; po volbách záleží také na sestavení vlády. V delších režimech pokračují důsledky do dalších období.</p><p className="mandate-footnote">Strany, osoby, regiony a pravidla jsou fiktivní. Historický katalog neurčuje pravidla této hry.</p></Section>
    </>}
    {view !== 'overview' && view !== 'agenda' && <Decisions campaign={campaign} onAction={onAction} busy={busy} />}
  </div>
}
