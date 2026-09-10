import type { MandateEconomy, MandateBudget, MandateAccounts, MandateBankReport } from './mandate-economy.ts';

/** All persons, parties, regions and rules in this game are explicitly fictional. */
export type MandateMode = 'mandate' | 'crisis' | 'career' | 'sandbox';
export type MandatePhase = 'briefing' | 'agenda' | 'negotiation' | 'legislation' | 'implementation' | 'media' | 'election' | 'complete';
export type MandateIntent = 'start' | 'budget' | 'allocate' | 'policy' | 'amend' | 'negotiate' | 'vote' | 'institution' | 'advance' | 'respond-event' | 'communicate' | 'campaign' | 'opposition' | 'next' | 'election' | 'form-government';
export type MandateStage = 'budget' | 'budget-vote' | 'budget-return' | 'allocation' | 'policy' | 'amendment' | 'negotiation' | 'chamber' | 'senate' | 'president' | 'court' | 'implementation' | 'communication' | 'campaign' | 'month-end' | 'election' | 'formation' | 'opposition' | 'complete';
export type MandatePolicy = 'investment' | 'stability' | 'relief' | 'education' | 'security' | 'maintain';
export type MandateBudgetStance = 'balanced' | 'prudent' | 'growth';
export type MandateTriple = readonly [number, number, number];
export interface MandateAction { readonly type: 'campaign-action'; readonly intent: MandateIntent; readonly choice: string }
export interface MandateEvent { readonly type: 'campaign-command'; readonly intent: MandateIntent; readonly choice: string; readonly date: string }
export interface MandateRegion { readonly id: 'north' | 'capital' | 'south'; readonly name: string; readonly population: number; readonly services: number; readonly prosperity: number; readonly allocationBps: number; readonly lastInvestment: number }
export interface MandatePublicEvent { readonly id: string; readonly title: string; readonly description: string; readonly kind: 'flood' | 'energy' | 'protest' | 'procurement' | 'export' | 'health'; readonly severity: number; readonly cost: number; readonly resolved: boolean; readonly response: string | null }
export interface MandateProjection {
  readonly schemaVersion: 2;
  readonly provenance: 'simulated';
  readonly mode: MandateMode;
  readonly date: string;
  readonly dayIndex: number;
  readonly phase: MandatePhase;
  readonly stage: MandateStage;
  readonly round: number;
  readonly totalRounds: number;
  readonly term: number;
  readonly monthInTerm: number;
  readonly policy: null | { readonly id: string; readonly title: string; readonly description: string };
  readonly coalition: { readonly partner: string | null; readonly status: string; readonly supportSeats: number; readonly reason: string };
  readonly legislation: { readonly status: 'idle' | 'passed' | 'failed'; readonly yes: number; readonly no: number; readonly abstain: number; readonly effectiveOn: string | null };
  readonly economy: MandateEconomy;
  readonly fiscal: { readonly stance: MandateBudgetStance; readonly status: 'pending' | 'approved' | 'provisional'; readonly year: number; readonly monthlyCeiling: number; readonly budget: MandateBudget; readonly accounts: MandateAccounts | null };
  readonly bank: MandateBankReport | null;
  readonly society: { readonly trust: number; readonly services: number; readonly approval: number };
  readonly regions: readonly MandateRegion[];
  readonly institutions: { readonly seats: MandateTriple; readonly government: 'player' | 'birch' | 'cinder'; readonly administration: 'majority' | 'tolerated-minority' | 'caretaker'; readonly governmentPartner: 'birch' | 'cinder' | null; readonly confidence: number; readonly senate: 'pending' | 'approved' | 'returned' | 'overridden' | 'skipped'; readonly president: 'pending' | 'signed' | 'vetoed' | 'overridden'; readonly court: 'none' | 'pending' | 'upheld' | 'struck'; readonly revision: 'original' | 'balanced' };
  readonly career: { readonly role: 'government' | 'opposition'; readonly termsServed: number; readonly electionsWon: number; readonly reputation: number; readonly resources: number; readonly score: number };
  readonly levels: { readonly investment: number; readonly stability: number; readonly relief: number; readonly education: number; readonly security: number };
  readonly event: MandatePublicEvent | null;
  readonly case: { readonly stage: 'clear' | 'article' | 'investigation' | 'trial' | 'convicted' | 'cleared'; readonly title: string; readonly disclosedEvidence: readonly { readonly id: string; readonly text: string; readonly publishedOn: string }[]; readonly explanation: string; readonly penalty: number };
  readonly media: { readonly channel: 'none' | 'facts' | 'broadcast' | 'local' | 'campaign'; readonly reachBps: number; readonly credibility: number; readonly explanation: string };
  readonly poll: null | { readonly publishedOn: string; readonly shares: MandateTriple; readonly marginBps: number };
  readonly election: null | { readonly votes: MandateTriple; readonly seats: MandateTriple; readonly winner: 'player' | 'defeat'; readonly reason: string };
  readonly goals: readonly { readonly id: string; readonly label: string; readonly current: number; readonly target: number; readonly unit: string; readonly status: 'active' | 'achieved' | 'failed' }[];
  readonly history: readonly { readonly term: number; readonly date: string; readonly playerSeats: number; readonly role: 'government' | 'opposition'; readonly score: number; readonly summary: string }[];
  readonly ending: null | { readonly result: 'victory' | 'defeat' | 'retired' | 'completed'; readonly title: string; readonly reason: string; readonly score: number };
  readonly news: readonly { readonly text: string; readonly date: string; readonly kind: string }[];
  readonly actions: readonly { readonly intent: MandateIntent; readonly choice: string; readonly label: string; readonly description: string }[];
}
export interface MandateCohort { readonly weight: number; readonly loyalty: number; readonly split: number; readonly region: number; readonly income: number }
export interface MandateState extends Omit<MandateProjection, 'actions' | 'goals'> {
  readonly seed: number;
  readonly startDate: string;
  readonly startDayIndex: number;
  readonly settlementOn: string;
  readonly implemented: boolean;
  readonly communicated: boolean;
  readonly campaignDone: boolean;
  readonly allocation: 'equal' | 'need' | 'capital';
  readonly concession: 'none' | 'services' | 'tax-relief';
  readonly activeConcession: 'none' | 'services' | 'tax-relief';
  readonly pendingBudget: MandateBudgetStance | null;
  readonly budgetAttempts: number;
  readonly integrityRisk: number;
  readonly concealedContracts: number;
  readonly caseOpenedRound: number;
  readonly caseLastAdvancedRound: number;
  readonly eventCost: number;
  readonly eventDemand: number;
  readonly campaignBoost: number;
  readonly oppositionStanding: number;
  readonly settledMonths: number;
  readonly cumulativeBalance: number;
  readonly cumulativeBorrowing: number;
  readonly lastDebtChange: number;
  readonly cohorts: readonly MandateCohort[];
}
