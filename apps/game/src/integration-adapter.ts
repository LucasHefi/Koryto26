import { createScheduler, type SchedulerEvent } from '../../../packages/scheduler/src/index.ts'
import {
  acceptCoalition,
  allocateCabinetSeats,
  createCoalitionState,
  proposeCoalition,
  type CoalitionState,
} from '../../../packages/coalition/src/index.ts'
import {
  createBudgetCycle,
  createStateBudgetProposal,
  transitionBudget,
  type BudgetCycle,
} from '../../../packages/budget-cycle/src/index.ts'
import {
  createBudgetRulePack,
  createOrdinaryRulePack,
  runLegislationPipeline,
  type LegislationPipelineEvent,
} from '../../../packages/legislation/src/index.ts'
import { CZECH_1993_EVENTS_SCENARIO_PACK, CZECH_1993_HAVEL_SCENARIO_PACK, CZECH_1993_MACRO_SCENARIO_PACK, createEmptyResearchCatalog, type ResearchCatalog } from '../../../packages/historical-data/src/index.ts'
import { CZECH_1993_MEDIA_REGISTRY } from '../../../packages/media-ecosystem/src/czech-1993.ts'
import {
  runElection,
  type ElectionCandidate,
  type ElectionResult as CanonicalElectionResult,
} from '../../../packages/parliament-elections/src/index.ts'

export const MVP_SEED = 260426 as const

const HISTORICAL_PACK = CZECH_1993_HAVEL_SCENARIO_PACK
function historicalStringFact(factId: string): string {
  const fact = HISTORICAL_PACK.facts.find((candidate) => candidate.factId === factId)
  if (fact === undefined || typeof fact.value !== 'string') throw new Error("Historický fakt není dostupný jako text.")
  return fact.value
}

const PRESIDENT_PERSON = HISTORICAL_PACK.people.find((person) => person.personId === 'person:vaclav-havel')
if (PRESIDENT_PERSON === undefined) throw new Error('Historický balíček neobsahuje Václava Havla.')
const PRESIDENT_NAME = PRESIDENT_PERSON.displayName

function historicalMacroMetric(factId: string, label: string, detail: string): HistoricalMetricView {
  const fact = CZECH_1993_MACRO_SCENARIO_PACK.facts.find((candidate) => candidate.factId === factId)
  if (fact === undefined || typeof fact.value !== "object" || fact.value === null || Array.isArray(fact.value)) throw new Error("Historický makro fakt není dostupný.")
  const rawValue = (fact.value as { readonly value?: unknown }).value
  if (typeof rawValue !== "number") throw new Error("Historický makro fakt nemá číselnou hodnotu.")
  const sourceId = fact.sourceIds[0]
  if (sourceId === undefined) throw new Error("Historický makro fakt nemá zdroj.")
  return { id: factId, label, value: String(rawValue).replace(".", ","), detail, sourceId }
}

const HISTORICAL_GOVERNMENT_MEMBERS: readonly HistoricalGovernmentMemberView[] = HISTORICAL_PACK.offices
  .filter((office) => office.personId !== 'person:vaclav-havel')
  .map((office) => {
    const person = HISTORICAL_PACK.people.find((candidate) => candidate.personId === office.personId)
    const sourceId = office.sourceIds[0]
    if (person === undefined || sourceId === undefined) throw new Error('Historický roster vlády není úplný.')
    return { id: office.tenureId, name: person.displayName, office: office.office, sourceId }
  })

const HISTORICAL_PARTIES: readonly HistoricalPartyView[] = (() => {
  const fact = HISTORICAL_PACK.facts.find((candidate) => candidate.factId === 'fact:parliament-election-1992-results')
  if (fact === undefined || typeof fact.value !== 'object' || fact.value === null || Array.isArray(fact.value)) throw new Error('Historické výsledky voleb nejsou dostupné.')
  const parties = (fact.value as { readonly parties?: unknown }).parties
  if (!Array.isArray(parties)) throw new Error('Historické strany nejsou dostupné.')
  const sourceId = fact.sourceIds[0]
  if (sourceId === undefined) throw new Error('Historické výsledky voleb nemají zdroj.')
  return parties.map((party, index) => {
    if (typeof party !== 'object' || party === null || Array.isArray(party)) throw new Error('Historický záznam strany je neplatný.')
    const record = party as { readonly id?: unknown; readonly name?: unknown; readonly votes?: unknown; readonly share?: unknown; readonly seats?: unknown }
    if (typeof record.id !== 'string' || typeof record.name !== 'string' || typeof record.votes !== 'number' || typeof record.share !== 'number' || typeof record.seats !== 'number') throw new Error('Historický záznam strany je neúplný.')
    return { id: `historical-party-${index}-${record.id}`, name: record.name, votes: record.votes, share: record.share, seats: record.seats, sourceId }
  })
})()

const HISTORICAL_ARCHIVE_TOPICS: readonly string[] = CZECH_1993_MACRO_SCENARIO_PACK.facts
  .filter((fact) => fact.factId.startsWith('fact:media-archive:'))
  .map((fact) => {
    if (typeof fact.value !== 'object' || fact.value === null || Array.isArray(fact.value)) throw new Error('Archivní téma není platné.')
    const topic = (fact.value as { readonly topic?: unknown }).topic
    if (typeof topic !== 'string') throw new Error('Archivní téma nemá název.')
    return topic
  })

const HISTORICAL_INTERNATIONAL_EVENTS: readonly HistoricalInternationalEventView[] = CZECH_1993_EVENTS_SCENARIO_PACK.facts.map((fact) => {
  if (typeof fact.value !== 'object' || fact.value === null || Array.isArray(fact.value)) throw new Error('Mezinárodní historická událost není platná.')
  const value = fact.value as { readonly organization?: unknown; readonly date?: unknown; readonly status?: unknown }
  const sourceId = fact.sourceIds[0]
  if (typeof value.organization !== 'string' || typeof value.date !== 'string' || typeof value.status !== 'string' || sourceId === undefined) throw new Error('Mezinárodní historická událost je neúplná.')
  return { id: fact.factId, organization: value.organization, date: value.date, status: value.status, sourceId }
})

const HISTORICAL_MACRO_FACTS: readonly HistoricalMetricView[] = [
  historicalMacroMetric("fact:macro:gdp-growth:1993", "Reálný růst HDP", "1993 · % meziročně"),
  historicalMacroMetric("fact:macro:inflation:1993", "Průměrná inflace", "1993 · % meziročně"),
  historicalMacroMetric("fact:macro:unemployment:1993", "Nezaměstnanost", "1993 · ILO/VŠPS"),
  historicalMacroMetric("fact:macro:budget-balance:1993", "Saldo státního rozpočtu", "1993 · mil. Kč · přebytek kladně"),
  historicalMacroMetric("fact:macro:dem-exchange-rate:1993-01", "Kurz CZK/DEM", "leden 1993 · měsíční průměr"),
]

function historicalExchangeRatesFor(predicate: 'monthly-average-exchange-rate' | 'quarterly-average-exchange-rate'): readonly HistoricalExchangeRateView[] {
  return CZECH_1993_MACRO_SCENARIO_PACK.facts
    .filter((fact) => fact.predicate === predicate)
    .map((fact) => {
      if (typeof fact.value !== 'object' || fact.value === null || Array.isArray(fact.value)) throw new Error('Historický kurzový fakt není platný.')
      const value = fact.value as { readonly period?: unknown; readonly value?: unknown; readonly quote?: unknown }
      const sourceId = fact.sourceIds[0]
      if (typeof value.period !== 'string' || typeof value.value !== 'number' || value.quote !== 'CZK-per-DEM' || sourceId === undefined) throw new Error('Historický kurzový fakt je neúplný.')
      return { id: fact.factId, period: value.period, value: value.value, observedAt: fact.observedAt, sourceId }
    })
}

const HISTORICAL_EXCHANGE_RATES = historicalExchangeRatesFor('monthly-average-exchange-rate')
const HISTORICAL_QUARTERLY_EXCHANGE_RATES = historicalExchangeRatesFor('quarterly-average-exchange-rate')

const HISTORICAL_FINANCIAL_EVENTS: readonly HistoricalFinancialEventView[] = CZECH_1993_MACRO_SCENARIO_PACK.facts
  .filter((fact) => fact.factId.startsWith('fact:public-event:'))
  .map((fact) => {
    if (typeof fact.value !== 'object' || fact.value === null || Array.isArray(fact.value)) throw new Error('Historická finanční událost není platná.')
    const value = fact.value as { readonly eventType?: unknown; readonly status?: unknown; readonly date?: unknown; readonly year?: unknown; readonly note?: unknown }
    const sourceId = fact.sourceIds[0]
    if (typeof value.eventType !== 'string' || typeof value.status !== 'string' || typeof value.note !== 'string' || sourceId === undefined) throw new Error('Historická finanční událost je neúplná.')
    const date = typeof value.date === 'string' ? value.date : undefined
    const year = typeof value.year === 'string' ? value.year : undefined
    if (date === undefined && year === undefined) throw new Error('Historická finanční událost nemá datum ani rok.')
    return { id: fact.factId, eventType: value.eventType, date, year, status: value.status, note: value.note, sourceId }
  })

export const STATE_FOUNDING_DATE = historicalStringFact('fact:state-founded:1993-01-01')
export const START_DATE = historicalStringFact('fact:havel-oath:1993-02-02')
export const IMPLEMENTATION_DATE = '1993-03-18' as const
export const MEDIA_DATE = '1993-03-19' as const
export const ELECTION_DATE = '1993-04-18' as const

export interface BriefingFactView {
  readonly id: string
  readonly label: string
  readonly value: string
  readonly detail: string
}

export interface DecisionView {
  readonly id: string
  readonly title: string
  readonly question: string
  readonly options: readonly {
    readonly id: string
    readonly title: string
    readonly summary: string
    readonly consequence: string
  }[]
}

export interface PartyView {
  readonly id: string
  readonly name: string
  readonly shortName: string
  readonly seats: number
  readonly position: string
  readonly priority: string
}

export interface CoalitionOutcome {
  readonly name: string
  readonly acceptedPartyIds: readonly string[]
  readonly supportSeats: number
  readonly supportPercent: number
  readonly cabinetSeats: number
}

export interface LegislationOutcome {
  readonly events: readonly {
    readonly label: string
    readonly phase: string
    readonly rulePackId: string
  }[]
  readonly budget: {
    readonly deficit: number
    readonly spending: number
    readonly revenue: number
    readonly events: readonly string[]
  }
}

export interface BudgetPreview {
  readonly deficit: number
  readonly spending: number
  readonly revenue: number
}

export interface HistoricalMetricView {
  readonly id: string
  readonly label: string
  readonly value: string
  readonly detail: string
  readonly sourceId: string
}

export interface HistoricalExchangeRateView {
  readonly id: string
  readonly period: string
  readonly value: number
  readonly observedAt: string
  readonly sourceId: string
}

export interface HistoricalGovernmentMemberView {
  readonly id: string
  readonly name: string
  readonly office: string
  readonly sourceId: string
}

export interface HistoricalInternationalEventView {
  readonly id: string
  readonly organization: string
  readonly date: string
  readonly status: string
  readonly sourceId: string
}

export interface HistoricalFinancialEventView {
  readonly id: string
  readonly eventType: string
  readonly date?: string
  readonly year?: string
  readonly status: string
  readonly note: string
  readonly sourceId: string
}

export interface HistoricalPartyView {
  readonly id: string
  readonly name: string
  readonly votes: number
  readonly share: number
  readonly seats: number
  readonly sourceId: string
}

export interface TimelineEventView {
  readonly id: 'implementation' | 'media' | 'election'
  readonly date: string
  readonly label: string
}

export interface MediaView {
  readonly outlet: string
  readonly headline: string
  readonly summary: string
  readonly verification: 'simulace'
}

export interface PollView {
  readonly pollster: string
  readonly fieldwork: string
  readonly marginOfError: string
  readonly results: readonly { readonly label: string; readonly share: number }[]
}

export interface ElectionOutcome {
  readonly electionId: string
  readonly date: string
  readonly totalVotes: number
  readonly seats: number
  readonly results: readonly {
    readonly label: string
    readonly votes: number
    readonly seats: number
    readonly eligible: boolean
  }[]
}

export interface VerticalSliceScenario {
  readonly researchCatalog: ResearchCatalog
  readonly seed: number
  readonly historicalPackId: string
  readonly historicalDataCutoff: string
  readonly historicalSourceCount: number
  readonly historicalPacks: readonly { readonly packId: string; readonly dataCutoff: string; readonly status: "active" | "available-after-cutoff" }[]
  readonly historicalMediaRegistryId: string
  readonly historicalMacroFacts: readonly HistoricalMetricView[]
  readonly historicalExchangeRates: readonly HistoricalExchangeRateView[]
  readonly historicalQuarterlyExchangeRates: readonly HistoricalExchangeRateView[]
  readonly historicalFinancialEvents: readonly HistoricalFinancialEventView[]
  readonly historicalGovernmentMembers: readonly HistoricalGovernmentMemberView[]
  readonly historicalElectionParties: readonly HistoricalPartyView[]
  readonly historicalInternationalEvents: readonly HistoricalInternationalEventView[]
  readonly historicalArchiveTopics: readonly string[]
  readonly historicalVerifiedEventCount: number
  readonly stateFoundedDate: string
  readonly president: string
  readonly startDate: string
  readonly roleLabel: string
  readonly situation: string
  readonly facts: readonly BriefingFactView[]
  readonly decision: DecisionView
  readonly budgetPreview: BudgetPreview
  readonly parties: readonly PartyView[]
  readonly timeline: readonly TimelineEventView[]
  readonly media: readonly MediaView[]
  readonly poll: PollView
}

/**
 * Integration adapter: the UI consumes only the narrow view types above.
 * Canonical package states stay private to this module and are never returned.
 *
 * OPEN boundary: persistence, server authority, and live data feeds are not
 * connected in this browser MVP. Errors from real package calls are propagated
 * to the UI instead of being replaced with fabricated outcomes.
 */
export interface VerticalSliceAdapter {
  readonly scenario: VerticalSliceScenario
  readonly negotiate: (partyIds: readonly string[]) => CoalitionOutcome
  readonly enact: () => LegislationOutcome
  readonly applyImplementation: () => { readonly date: string; readonly label: string }
  readonly runElection: () => ElectionOutcome
}

const PARTIES: readonly PartyView[] = [
  {
    id: 'reform',
    name: 'Občanská obnova',
    shortName: 'OBN',
    seats: 62,
    position: 'středopravý blok',
    priority: 'rozpočtová disciplína',
  },
  {
    id: 'civic',
    name: 'Městská dohoda',
    shortName: 'MĚS',
    seats: 48,
    position: 'liberální střed',
    priority: 'veřejné služby',
  },
  {
    id: 'rural',
    name: 'Regiony spolu',
    shortName: 'REG',
    seats: 40,
    position: 'regionální konzervativci',
    priority: 'investice mimo centra',
  },
]

const TIMELINE: readonly TimelineEventView[] = [
  { id: 'implementation', date: IMPLEMENTATION_DATE, label: 'Zavedení reformy' },
  { id: 'media', date: MEDIA_DATE, label: 'Mediální vlna a průzkum' },
  { id: 'election', date: ELECTION_DATE, label: 'Předčasné volby' },
]

function createInitialCoalitionState(): CoalitionState {
  const result = createCoalitionState({
    totalSeats: 150,
    parties: PARTIES.map((party) => ({
      partyId: party.id,
      name: party.name,
      seats: party.seats,
      factionId: party.id,
      confidence: party.id === 'rural' ? 6_800 : 7_600,
    })),
    factions: PARTIES.map((party) => ({ factionId: party.id, name: party.name, partyIds: [party.id] })),
  })
  if (result.ok === false) throw new Error(`Koaliční scénář je neplatný: ${result.error.message}`)
  return result.value
}

function createTimelineScheduler() {
  return createScheduler<number>([
    { id: 'implementation', cadence: { kind: 'scheduled', dates: [IMPLEMENTATION_DATE] } },
    { id: 'media', cadence: { kind: 'scheduled', dates: [MEDIA_DATE] }, after: ['implementation'] },
    { id: 'election', cadence: { kind: 'scheduled', dates: [ELECTION_DATE] }, after: ['media'] },
  ])
}

function timelineEvents(scheduler: ReturnType<typeof createTimelineScheduler>): readonly SchedulerEvent[] {
  const result = scheduler.fastForward({ from: START_DATE, days: 75, initialValue: 0 })
  if (result.to !== ELECTION_DATE) {
    throw new Error(`OPEN integration boundary: scheduler ended on ${result.to}, expected ${ELECTION_DATE}.`)
  }
  return result.events
}

function mapLegislationEvents(events: readonly LegislationPipelineEvent[]): LegislationOutcome['events'] {
  return events.map((event) => ({
    label: event.type === 'enacted' ? 'Balíček vyhlášen' : event.type.replace(/-/g, ' '),
    phase: event.phase,
    rulePackId: event.rulePackId,
  }))
}

function createBudgetPreview(): BudgetPreview {
  const proposal = createStateBudgetProposal({
    budgetId: 'budget-2026-reform',
    fiscalYear: 1993,
    proposedOn: START_DATE,
    annualSpending: 1_240_000_000,
    annualRevenue: 1_212_000_000,
  })
  return {
    deficit: proposal.annualSpending - proposal.annualRevenue,
    spending: proposal.annualSpending,
    revenue: proposal.annualRevenue,
  }
}

function createBudgetOutcome(): LegislationOutcome['budget'] {
  const proposal = createStateBudgetProposal({
    budgetId: 'budget-2026-reform',
    fiscalYear: 1993,
    proposedOn: START_DATE,
    annualSpending: 1_240_000_000,
    annualRevenue: 1_212_000_000,
  })
  let cycle: BudgetCycle = createBudgetCycle(proposal)
  cycle = transitionBudget(cycle, 'committee')
  cycle = transitionBudget(cycle, 'chamber')
  cycle = transitionBudget(cycle, 'signed')
  return {
    ...createBudgetPreview(),
    events: cycle.events.map((event) => event.type.replace(/-/g, ' ')),
  }
}

function createElectionOutcome(seed: number): ElectionOutcome {
  const candidates: readonly ElectionCandidate[] = [
    { candidateId: 'reform', label: 'Občanská obnova', votes: 42_000 },
    { candidateId: 'civic', label: 'Městská dohoda', votes: 35_000 },
    { candidateId: 'rural', label: 'Regiony spolu', votes: 23_000 },
  ]
  let rngState = seed >>> 0
  const result: CanonicalElectionResult = runElection({
    electionId: 'election-2026-mvp',
    date: ELECTION_DATE,
    rule: {
      ruleId: 'simulation-dhondt-20',
      validFrom: '1993-01-01',
      seatsToAllocate: 20,
      allocation: 'd-hondt',
      voteThreshold: 0.05,
      status: 'simulation',
    },
    candidates,
    rng: {
      nextInt(maxExclusive) {
        rngState = (Math.imul(rngState, 1_664_525) + 1_013_904_223) >>> 0
        return rngState % maxExclusive
      },
    },
  })
  return {
    electionId: result.electionId,
    date: result.date,
    totalVotes: result.totalVotes,
    seats: result.seatsAllocated,
    results: result.results.map((entry) => ({
      label: entry.label,
      votes: entry.votes,
      seats: entry.seats,
      eligible: entry.eligible,
    })),
  }
}

export function createVerticalSliceAdapter(researchCatalog: ResearchCatalog = createEmptyResearchCatalog()): VerticalSliceAdapter {
  const scheduler = createTimelineScheduler()
  const scheduledEvents = timelineEvents(scheduler)
  const scenario: VerticalSliceScenario = {
    seed: MVP_SEED,
    researchCatalog,
    historicalPackId: HISTORICAL_PACK.manifest.packId,
    historicalDataCutoff: HISTORICAL_PACK.manifest.dataCutoff,
    historicalSourceCount: HISTORICAL_PACK.provenance.length,
    historicalMediaRegistryId: CZECH_1993_MEDIA_REGISTRY.registryId,
    historicalMacroFacts: HISTORICAL_MACRO_FACTS,
    historicalExchangeRates: HISTORICAL_EXCHANGE_RATES,
    historicalQuarterlyExchangeRates: HISTORICAL_QUARTERLY_EXCHANGE_RATES,
    historicalFinancialEvents: HISTORICAL_FINANCIAL_EVENTS,
    historicalGovernmentMembers: HISTORICAL_GOVERNMENT_MEMBERS,
    historicalElectionParties: HISTORICAL_PARTIES,
    historicalInternationalEvents: HISTORICAL_INTERNATIONAL_EVENTS,
    historicalArchiveTopics: HISTORICAL_ARCHIVE_TOPICS,
    historicalVerifiedEventCount: CZECH_1993_MACRO_SCENARIO_PACK.facts.filter((fact) => fact.factId.startsWith("fact:public-event:") || fact.factId.startsWith("fact:media-archive:")).length + CZECH_1993_EVENTS_SCENARIO_PACK.facts.length,
    historicalPacks: [
      { packId: HISTORICAL_PACK.manifest.packId, dataCutoff: HISTORICAL_PACK.manifest.dataCutoff, status: "active" },
      { packId: CZECH_1993_MACRO_SCENARIO_PACK.manifest.packId, dataCutoff: CZECH_1993_MACRO_SCENARIO_PACK.manifest.dataCutoff, status: "available-after-cutoff" },
      { packId: CZECH_1993_EVENTS_SCENARIO_PACK.manifest.packId, dataCutoff: CZECH_1993_EVENTS_SCENARIO_PACK.manifest.dataCutoff, status: "available-after-cutoff" },
    ],
    stateFoundedDate: STATE_FOUNDING_DATE,
    president: PRESIDENT_NAME,
    startDate: START_DATE,
    roleLabel: 'Pověřená předsedkyně vlády',
    situation: 'Ráno po těsném hlasování. Máte 75 dní, než se země vrátí k volbám.',
    facts: [
      { id: 'treasury', label: 'Pokladna', value: '−28 mld. Kč', detail: 'Rozpočet má po létě schodek.' },
      { id: 'confidence', label: 'Důvěra vlády', value: '51 / 100', detail: 'Koalice drží jen dva hlasy nad většinou.' },
      { id: 'deadline', label: 'Do voleb', value: '75 dní', detail: `Rozhodnutí se zavede ${IMPLEMENTATION_DATE}.` },
    ],
    decision: {
      id: 'decision-budget-2026',
      title: 'Rozhodnutí dne: rozpočtový balíček',
      question: 'Jak zaplatíte stabilizaci rozpočtu?',
      options: [
        {
          id: 'targeted-cuts',
          title: 'Cílené škrty a investiční fond',
          summary: 'Omezit provoz státu, ale chránit dlouhodobé investice.',
          consequence: 'Koalice získá čas, regiony budou chtít konkrétní záruky.',
        },
        {
          id: 'broad-tax',
          title: 'Dočasná solidární daň',
          summary: 'Rozprostřít náklad na vyšší příjmy a zachovat služby.',
          consequence: 'Rozpočet se uklidní rychleji, média čekají ostrý odpor.',
        },
      ],
    },
    budgetPreview: createBudgetPreview(),
    parties: PARTIES,
    timeline: TIMELINE,
    media: [
      {
        outlet: 'Ranní list',
        headline: 'Vláda přežila první noc, teď musí přesvědčit regiony',
        summary: 'Komentář označuje balíček za proveditelný, ale politicky křehký.',
        verification: 'simulace',
      },
    ],
    poll: {
      pollster: 'Institut veřejného mínění',
      fieldwork: '16.–18. 3. 1993 · n = 1 200',
      marginOfError: '± 2,8 p. b.',
      results: [
        { label: 'Občanská obnova', share: 38 },
        { label: 'Městská dohoda', share: 34 },
        { label: 'Regiony spolu', share: 28 },
      ],
    },
  }
  return {
    scenario,
    negotiate(partyIds) {
      const selected = [...new Set(partyIds)]
      const proposed = proposeCoalition(createInitialCoalitionState(), {
        coalitionId: 'coalition-2026-mvp',
        proposerPartyId: 'reform',
        partyIds: selected,
      })
      if (proposed.ok === false) throw new Error(`Koalice nebyla navržena: ${proposed.error.message}`)
      let state = proposed.value.state
      for (const partyId of selected) {
        const accepted = acceptCoalition(state, { coalitionId: 'coalition-2026-mvp', partyId })
        if (accepted.ok === false) throw new Error(`Koalice nebyla přijata: ${accepted.error.message}`)
        state = accepted.value.state
      }
      const cabinet = allocateCabinetSeats(state, {
        coalitionId: 'coalition-2026-mvp',
        cabinetSize: 12,
        seatsByParty: selected.map((partyId) => ({ partyId, seats: 12 / selected.length })),
      })
      if (cabinet.ok === false) throw new Error(`Kabinet nebyl sestaven: ${cabinet.error.message}`)
      const supportSeats = selected.reduce((total, partyId) => total + (PARTIES.find((party) => party.id === partyId)?.seats ?? 0), 0)
      return {
        name: selected.map((partyId) => PARTIES.find((party) => party.id === partyId)?.shortName ?? partyId).join(' + '),
        acceptedPartyIds: [...selected].sort(),
        supportSeats,
        supportPercent: Math.round((supportSeats / 150) * 100),
        cabinetSeats: cabinet.value.cabinet.totalSeats,
      }
    },
    enact() {
      const legislation = runLegislationPipeline(
        {
          proposalId: 'legislation-2026-stability',
          title: 'Balíček rozpočtové stability',
          kind: 'ordinary',
          votesByPhase: {
            committee: { yes: 8, no: 3 },
            chamber: { yes: 78, no: 64 },
            senate: { yes: 46, no: 38 },
            president: { yes: 1, no: 0 },
          },
        },
        createOrdinaryRulePack(),
      )
      const budget = createBudgetOutcome()
      // Exercise the budget rule-pack too; the preview stays a narrow UI result.
      createBudgetRulePack()
      return { events: mapLegislationEvents(legislation.events), budget }
    },
    applyImplementation() {
      const events = scheduler.batch({ from: START_DATE, to: IMPLEMENTATION_DATE })
      const implementation = events.find((event) => event.systemId === 'implementation' && event.date === IMPLEMENTATION_DATE)
      if (implementation === undefined) {
        throw new Error('OPEN integration boundary: scheduled implementation event is missing.')
      }
      return { date: implementation.date, label: 'Balíček vstupuje v platnost' }
    },
    runElection() {
      return createElectionOutcome(MVP_SEED)
    },
  }
}
