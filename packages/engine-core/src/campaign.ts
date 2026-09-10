/** Fictional, deterministic teaching model. Currency is synthetic millions;
 * GDP is annualized output, treasury/debt are stocks, budgets monthly flows.
 * Rates and vote shares are BPS.
 * No historical calibration or external data participates in these rules. */
export type CampaignIntent = 'start' | 'policy' | 'negotiate' | 'vote' | 'advance' | 'respond-event' | 'communicate' | 'next' | 'election';
export type CampaignPhase = 'briefing' | 'agenda' | 'negotiation' | 'legislation' | 'implementation' | 'media' | 'election' | 'complete';
export interface CampaignAction { readonly type: 'campaign-action'; readonly intent: CampaignIntent; readonly choice: string }
export interface CampaignEvent { readonly type: 'campaign-command'; readonly intent: CampaignIntent; readonly choice: string; readonly date: string }
type Triple = readonly [number, number, number];
export interface CampaignProjection {
  readonly schemaVersion: 1;
  readonly provenance: 'simulated';
  readonly date: string;
  readonly dayIndex: number;
  readonly phase: CampaignPhase;
  readonly round: number;
  readonly totalRounds: number;
  readonly policy: null | { readonly id: string; readonly title: string; readonly description: string };
  readonly coalition: { readonly partner: string | null; readonly status: string; readonly supportSeats: number; readonly reason: string };
  readonly legislation: { readonly status: 'idle' | 'passed' | 'failed'; readonly yes: number; readonly no: number; readonly abstain: number; readonly effectiveOn: string | null };
  readonly economy: { readonly treasury: number; readonly publicDebt: number; readonly gdp: number; readonly debtToGdpBps: number; readonly inflationBps: number; readonly unemploymentBps: number; readonly rateBps: number; readonly taxRevenue: number; readonly spending: number; readonly balance: number };
  readonly society: { readonly trust: number; readonly services: number; readonly approval: number };
  readonly poll: null | { readonly publishedOn: string; readonly shares: Triple; readonly marginBps: number };
  readonly election: null | { readonly votes: Triple; readonly seats: Triple; readonly winner: 'player' | 'defeat'; readonly reason: string };
  readonly news: readonly { readonly text: string; readonly date: string; readonly kind: string }[];
  readonly actions: readonly { readonly intent: CampaignIntent; readonly choice: string; readonly label: string; readonly description: string }[];
}
interface Cohort { readonly weight: number; readonly loyalty: number; readonly split: number; readonly preference: number }
export interface CampaignState extends Omit<CampaignProjection, 'actions'> {
  readonly seed: number;
  readonly startDate: string;
  readonly startDayIndex: number;
  readonly settlementOn: string | null;
  readonly implemented: boolean;
  readonly eventResolved: boolean;
  readonly communicated: boolean;
  readonly concession: 'none' | 'services' | 'tax-relief';
  readonly infrastructure: number;
  readonly austerity: number;
  readonly relief: number;
  readonly servicePromises: number;
  readonly taxPromises: number;
  readonly integrity: number;
  readonly eventCost: number;
  readonly settledMonths: number;
  readonly cumulativeBalance: number;
  readonly cumulativeBorrowing: number;
  readonly lastDebtChange: number;
  readonly cohorts: readonly Cohort[];
  readonly demand: { readonly consumption: number; readonly investment: number; readonly government: number; readonly exports: number; readonly imports: number };
}
const CHOICES: Readonly<Record<CampaignIntent, readonly string[]>> = {
  start: ['standard'], policy: ['investment', 'stability', 'relief'],
  negotiate: ['birch:none', 'birch:services', 'birch:tax-relief', 'cinder:none', 'cinder:services', 'cinder:tax-relief', 'none:none'],
  vote: ['submit'], advance: ['day', 'month'], 'respond-event': ['transparent', 'conceal'],
  communicate: ['facts', 'campaign'], next: ['continue'], election: ['run'],
};
export function isCampaignChoice(intent: unknown, choice: unknown): boolean {
  return typeof intent === 'string' && Object.hasOwn(CHOICES, intent) && typeof choice === 'string' && CHOICES[intent as CampaignIntent].includes(choice);
}
const POLICIES = {
  investment: { id: 'investment', title: 'Investice do veřejných služeb', description: 'Od účinnosti zvyšuje služby a potenciál HDP. Každý další měsíc stojí 30 mil. a může zvýšit inflaci.' },
  stability: { id: 'stability', title: 'Rozpočtová stabilizace', description: 'Od účinnosti snižuje měsíční výdaje o 18 mil. Za cenu slabších služeb, poptávky a zaměstnanosti.' },
  relief: { id: 'relief', title: 'Daňová úleva domácnostem', description: 'Od účinnosti snižuje měsíční příjmy o 20 mil. Zlepší krátkodobou spokojenost, ale přidává inflační tlak.' },
} as const;
const PHASES: readonly CampaignPhase[] = ['briefing', 'agenda', 'negotiation', 'legislation', 'implementation', 'media', 'election', 'complete'];
const clamp = (value: number, low: number, high: number): number => Math.max(low, Math.min(high, Math.round(value)));
const freeze = <T>(value: T): T => { if (value !== null && typeof value === 'object') { for (const child of Object.values(value)) freeze(child); Object.freeze(value); } return value; };
const randomAt = (seed: number, stream: number, index: number): number => { let x = (seed % 4294967296) ^ stream ^ Math.imul(index + 1, 0x9e3779b1); x ^= x >>> 16; x = Math.imul(x, 0x85ebca6b); x ^= x >>> 13; x = Math.imul(x, 0xc2b2ae35); return (x ^ (x >>> 16)) >>> 0; };
const validDate = (value: unknown): value is string => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) && Number.isFinite(Date.parse(`${value}T00:00:00Z`)) && new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) === value;
const elapsed = (from: string, to: string): number => (Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86400000;
function plusDays(date: string, amount: number): string { return new Date(Date.parse(`${date}T00:00:00Z`) + amount * 86400000).toISOString().slice(0, 10); }
function plusMonth(date: string): string { const d = new Date(`${date}T00:00:00Z`); const day = d.getUTCDate(); d.setUTCDate(1); d.setUTCMonth(d.getUTCMonth() + 1); const end = new Date(d.getTime()); end.setUTCMonth(end.getUTCMonth() + 1); end.setUTCDate(0); d.setUTCDate(Math.min(day, end.getUTCDate())); return d.toISOString().slice(0, 10); }
function news(state: CampaignState, text: string, kind = 'decision'): CampaignState { return { ...state, news: [...state.news, { text, date: state.date, kind }].slice(-60) }; }
function society(state: CampaignState, trust: number, services: number, approval: number): CampaignState {
  return refreshPreferences({ ...state, society: { trust: clamp(state.society.trust + trust, 0, 100), services: clamp(state.society.services + services, 0, 100), approval: clamp(state.society.approval + approval, 0, 100) } });
}
function refreshPreferences(state: CampaignState): CampaignState {
  const support = 3900 + (state.society.trust - 50) * 43 + (state.society.services - 50) * 32 + (state.society.approval - 50) * 35 - Math.max(0, state.economy.inflationBps - 300) * 2 - Math.max(0, state.economy.unemploymentBps - 500);
  return { ...state, cohorts: state.cohorts.map((c) => ({ ...c, preference: clamp(support + c.loyalty, 500, 8500) })) };
}
/** Largest remainder preserves both vote BPS and parliament's 100 seats. */
function apportion(weights: Triple, total: number): Triple {
  const sum = weights[0] + weights[1] + weights[2];
  const raw = weights.map((weight) => weight * total / sum);
  const result = raw.map(Math.floor);
  const order = [0, 1, 2].sort((a, b) => (raw[b] - result[b]) - (raw[a] - result[a]) || a - b);
  for (let left = total - result.reduce((a, b) => a + b, 0), i = 0; left > 0; left -= 1, i += 1) result[order[i]] += 1;
  return result as unknown as Triple;
}
function electorate(state: CampaignState): Triple {
  let player = 0; let birch = 0; let cinder = 0;
  for (const cohort of state.cohorts) { player += cohort.weight * cohort.preference; birch += cohort.weight * Math.round((10000 - cohort.preference) * cohort.split / 10000); cinder += cohort.weight * (10000 - cohort.preference - Math.round((10000 - cohort.preference) * cohort.split / 10000)); }
  return apportion([player, birch, cinder], 10000);
}
export function createCampaignState(seed: number, date: string, dayIndex = 0): CampaignState {
  if (!Number.isSafeInteger(seed) || seed < 0 || !validDate(date) || date > '9998-01-01' || !Number.isSafeInteger(dayIndex) || dayIndex < 0) throw new Error('Invalid campaign origin');
  const cohorts = Array.from({ length: 1000 }, (_, i) => ({ weight: 100 + randomAt(seed, 0x13579, i) % 901, loyalty: randomAt(seed, 0x24680, i) % 2401 - 1200, split: 3500 + randomAt(seed, 0x45678, i) % 3001, preference: 3900 }));
  return freeze(refreshPreferences({ schemaVersion: 1, provenance: 'simulated', seed, startDate: date, startDayIndex: dayIndex, date, dayIndex, phase: 'agenda', round: 1, totalRounds: 4, policy: null,
    coalition: { partner: null, status: 'nevyjednáno', supportSeats: 42, reason: 'Aurora má 42 ze 100 mandátů. Zákon potřebuje alespoň 51 hlasů.' },
    legislation: { status: 'idle', yes: 0, no: 0, abstain: 0, effectiveOn: null },
    economy: { treasury: 120, publicDebt: 600, gdp: 24000, debtToGdpBps: 250, inflationBps: 300, unemploymentBps: 500, rateBps: 350, taxRevenue: 0, spending: 0, balance: 0 },
    society: { trust: 50, services: 50, approval: 50 }, poll: null, election: null,
    news: [{ date, kind: 'briefing', text: 'Fiktivní čtyřměsíční mandát začíná. 100 poslanců, 1000 vážených syntetických skupin obyvatel. Částky jsou modelové miliony; HDP je roční. Průzkum je šumové měření, nikoli skutečná preference.' }],
    settlementOn: null, implemented: false, eventResolved: false, communicated: false, concession: 'none', infrastructure: 0, austerity: 0, relief: 0, servicePromises: 0, taxPromises: 0, integrity: 0, eventCost: 0, settledMonths: 0, cumulativeBalance: 0, cumulativeBorrowing: 0, lastDebtChange: 0, cohorts,
    demand: { consumption: 14400, investment: 4200, government: 5040, exports: 6000, imports: 5640 },
  }));
}
function availableActions(state: Pick<CampaignState, 'phase' | 'eventResolved' | 'communicated'> & Partial<Pick<CampaignState, 'round' | 'date' | 'settlementOn'>>): CampaignProjection['actions'] {
  const action = (intent: CampaignIntent, choice: string, label: string, description: string) => ({ intent, choice, label, description });
  switch (state.phase) {
    case 'briefing': return [action('start', 'standard', 'Zahájit mandát', 'Čtyři kola rozhodnutí ve fiktivním státě.')];
    case 'agenda': return Object.values(POLICIES).map((p) => action('policy', p.id, p.title, p.description));
    case 'negotiation': return [
      action('negotiate', 'birch:none', 'Bříza: bez ústupku', 'Bříza žádá investice. Má 33 mandátů; ostatní návrhy odmítne.'),
      action('negotiate', 'birch:services', 'Bříza: garance služeb', 'Podpora výměnou za trvalé výdaje +12 mil./měsíc a lepší služby, pokud zákon projde.'),
      action('negotiate', 'birch:tax-relief', 'Bříza: daňový ústupek', 'Bříza odmítá úlevu jako náhradu veřejných služeb.'),
      action('negotiate', 'cinder:none', 'Jiskra: bez ústupku', 'Jiskra podporuje daňovou úlevu. Má 25 mandátů.'),
      action('negotiate', 'cinder:services', 'Jiskra: garance služeb', 'Jiskra odmítá další výdaje jako podmínku dohody.'),
      action('negotiate', 'cinder:tax-relief', 'Jiskra: daňový ústupek', 'Podpora výměnou za trvalé snížení příjmů o 12 mil./měsíc.'),
      action('negotiate', 'none:none', 'Jednat bez partnera', 'Poslanci opozice hlasují podle návrhu; stabilizace bez dohody nemá většinu.'),
    ];
    case 'legislation': return [action('vote', 'submit', 'Předložit ke hlasování', 'Poslanci hlasují podle programu, vyjednané dohody a stranické disciplíny. Potřebujete alespoň 51 hlasů.')];
    case 'implementation': return [
      ...(!state.eventResolved ? [action('respond-event', 'transparent', 'Otevřeně řešit událost', `Zveřejnění a náprava chrání důvěru; při uzávěrce stojí ${[8, 16, 24, 6][(state.round ?? 1) - 1]} mil.`), action('respond-event', 'conceal', 'Utlumit a odložit', 'Krátkodobě ušetříte a podpoříte popularitu. Utajení zvyšuje riziko pozdějšího odhalení.')] : []),
      ...(state.eventResolved || state.date === undefined || state.settlementOn === undefined || state.settlementOn === null || plusDays(state.date, 1) < state.settlementOn ? [action('advance', 'day', 'Posunout o den', 'Účinnost zákona nastává až sedmý den; měsíční uzávěrka vyhodnotí finance.')] : []),
      ...(state.eventResolved ? [action('advance', 'month', 'K měsíční uzávěrce', 'Posun k uzávěrce tohoto kola a zaúčtování příjmů, výdajů a dluhu.')] : []),
    ];
    case 'media': return state.communicated ? [action('next', 'continue', 'Pokračovat', 'Další politické kolo, po čtvrtém kole volby.')] : [action('communicate', 'facts', 'Zveřejnit ověřitelné výsledky', 'Vysvětlíte rozpočet i problémy. Důvěra roste podle skutečných výsledků.'), action('communicate', 'campaign', 'Spustit reklamní kampaň', 'Krátce získáte popularitu; rozdíl mezi sliby a výsledky oslabuje důvěru.')];
    case 'election': return [action('election', 'run', 'Uspořádat volby', 'Voliči posoudí výsledky mandátu. Sto mandátů se rozdělí podle podílů hlasů.')];
    case 'complete': return [];
  }
}
export function toCampaignProjection(state: CampaignState): CampaignProjection {
  return copyProjection(state, availableActions(state));
}
function copyProjection(state: Omit<CampaignProjection, 'actions'>, actions: CampaignProjection['actions']): CampaignProjection {
  return freeze({ schemaVersion: 1, provenance: 'simulated', date: state.date, dayIndex: state.dayIndex, phase: state.phase, round: state.round, totalRounds: state.totalRounds,
    policy: state.policy === null ? null : { id: state.policy.id, title: state.policy.title, description: state.policy.description }, coalition: { partner: state.coalition.partner, status: state.coalition.status, supportSeats: state.coalition.supportSeats, reason: state.coalition.reason }, legislation: { status: state.legislation.status, yes: state.legislation.yes, no: state.legislation.no, abstain: state.legislation.abstain, effectiveOn: state.legislation.effectiveOn }, economy: { treasury: state.economy.treasury, publicDebt: state.economy.publicDebt, gdp: state.economy.gdp, debtToGdpBps: state.economy.debtToGdpBps, inflationBps: state.economy.inflationBps, unemploymentBps: state.economy.unemploymentBps, rateBps: state.economy.rateBps, taxRevenue: state.economy.taxRevenue, spending: state.economy.spending, balance: state.economy.balance }, society: { trust: state.society.trust, services: state.society.services, approval: state.society.approval },
    poll: state.poll === null ? null : { publishedOn: state.poll.publishedOn, shares: [...state.poll.shares] as unknown as Triple, marginBps: state.poll.marginBps }, election: state.election === null ? null : { votes: [...state.election.votes] as unknown as Triple, seats: [...state.election.seats] as unknown as Triple, winner: state.election.winner, reason: state.election.reason }, news: state.news.map((item) => ({ text: item.text, date: item.date, kind: item.kind })), actions: actions.map((a) => ({ intent: a.intent, choice: a.choice, label: a.label, description: a.description })),
  });
}
export function normalizeCampaignAction(input: unknown): CampaignAction | undefined {
  try { const value = cloneData(input); if (!record(value) || !exact(value, ['type', 'intent', 'choice']) || value.type !== 'campaign-action' || !isCampaignChoice(value.intent, value.choice)) return undefined; return freeze(value as unknown as CampaignAction); } catch { return undefined; }
}
export function applyCampaignAction(state: CampaignState, input: unknown): { readonly accepted: boolean; readonly state: CampaignState; readonly errors: readonly string[]; readonly events: readonly CampaignEvent[] } {
  const reject = (message: string) => ({ accepted: false, state, errors: Object.freeze([message]), events: Object.freeze([]) });
  const action = normalizeCampaignAction(input);
  if (action === undefined) return reject('Neplatný příkaz kampaně.');
  if (!availableActions(state).some((candidate) => candidate.intent === action.intent && candidate.choice === action.choice)) return reject('Tato akce nyní není dostupná.');
  let next = state;
  switch (action.intent) {
    case 'policy': next = { ...state, policy: POLICIES[action.choice as keyof typeof POLICIES], phase: 'negotiation' }; next = news(next, `Připraven návrh: ${next.policy!.title}. Účinky začnou až po schválení a sedmidenní lhůtě.`); break;
    case 'negotiate': {
      const [partner, concession] = action.choice.split(':');
      const agreed = partner === 'birch' ? concession === 'services' || (concession === 'none' && state.policy?.id === 'investment') : partner === 'cinder' && (concession === 'tax-relief' || (concession === 'none' && state.policy?.id === 'relief'));
      const name = partner === 'birch' ? 'Bříza' : partner === 'cinder' ? 'Jiskra' : null;
      const reason = agreed ? `${name} podpoří návrh${concession === 'services' ? ' za garanci služeb (+12 mil. výdajů měsíčně)' : concession === 'tax-relief' ? ' za úlevy (−12 mil. příjmů měsíčně)' : ' díky programové shodě'}. Hlasy jednotlivců zůstávají samostatné.` : name === null ? 'Bez dohody. Opozice posoudí návrh podle vlastního programu.' : `${name} nabídku odmítá: ústupek neodpovídá prioritám strany.`;
      next = news({ ...state, phase: 'legislation', concession: agreed ? concession as CampaignState['concession'] : 'none', coalition: { partner: name, status: agreed ? 'dohoda' : name === null ? 'bez partnera' : 'odmítnuto', supportSeats: 42 + (agreed ? partner === 'birch' ? 33 : 25 : 0), reason } }, reason, 'coalition'); break;
    }
    case 'vote': {
      let yes = 0; let no = 0; let abstain = 0;
      for (let seat = 0; seat < 100; seat += 1) {
        const party = seat < 42 ? 'Aurora' : seat < 75 ? 'Bříza' : 'Jiskra';
        const roll = randomAt(state.seed, 0x76543 + state.round, seat) % 100;
        const aligned = party === 'Bříza' ? state.policy?.id === 'investment' : state.policy?.id === 'relief';
        const threshold = party === 'Aurora' ? 96 : state.coalition.status === 'dohoda' && state.coalition.partner === party ? 93 : aligned ? 45 : 6;
        if (roll < threshold) yes += 1; else if (roll >= 95) abstain += 1; else no += 1;
      }
      const passed = yes >= 51;
      next = { ...state, phase: 'implementation', legislation: { status: passed ? 'passed' : 'failed', yes, no, abstain, effectiveOn: passed ? plusDays(state.date, 7) : null }, settlementOn: plusMonth(state.date) };
      if (!passed) next = society(next, -5, 0, -3);
      next = news(next, `Sněmovna: ${yes} pro, ${no} proti, ${abstain} se zdrželo. ${passed ? `Zákon prošel; účinnost ${next.legislation.effectiveOn}.` : 'Návrh neprošel. Žádné politické ani koaliční rozpočtové účinky se neprovedou.'}`, 'legislation');
      const event = ['Dodavatel nabízí přednostní plnění za neveřejnou výjimku. Přijmete kontrolu zakázky, nebo výjimku utajíte?', 'Energetický šok zdražuje provoz. Zveřejníte náklady a cíleně pomůžete, nebo problém odložíte?', 'Povodně poškodily místní infrastrukturu. Objednáte veřejně kontrolovanou obnovu, nebo omezíte pomoc a publicitu?', 'Novináři prověřují dřívější rozhodnutí. Zpřístupníte dokumenty a nápravu, nebo utlumíte vysvětlení?'][state.round - 1];
      next = news(next, event, 'event'); break;
    }
    case 'respond-event': {
      const transparent = action.choice === 'transparent';
      next = { ...state, eventResolved: true, eventCost: transparent ? [8, 16, 24, 6][state.round - 1] : 0, integrity: state.integrity + (transparent ? 0 : 1) };
      if (state.round === 2) next = { ...next, economy: { ...next.economy, inflationBps: next.economy.inflationBps + (transparent ? 35 : 100) } };
      if (state.round === 3) next = society(next, 0, transparent ? -1 : -7, transparent ? 0 : -3);
      next = society(next, transparent ? 4 : -1, transparent && state.round === 1 ? 1 : 0, transparent ? 1 : 3);
      if (state.round === 4 && next.integrity > 0) { next = society(next, -next.integrity * 7, 0, -next.integrity * 4); next = news(next, `Kontrola odhalila ${next.integrity} netransparentní rozhodnutí. Důvěra i podpora klesají.`, 'integrity'); }
      next = news(next, transparent ? `Událost řešena veřejně. Náklady ${next.eventCost} mil. se zaúčtují při měsíční uzávěrce.` : 'Řešení bylo odloženo. Krátkodobá úspora zvyšuje riziko odhalení a škod.', 'event'); break;
    }
    case 'advance': {
      const target = action.choice === 'month' ? state.settlementOn! : plusDays(state.date, 1);
      if (target >= state.settlementOn! && !state.eventResolved) return reject('Před měsíční uzávěrkou vyřešte aktuální událost.');
      const date = target > state.settlementOn! ? state.settlementOn! : target;
      next = { ...state, date, dayIndex: state.dayIndex + elapsed(state.date, date) };
      if (!state.implemented && state.legislation.status === 'passed' && date >= state.legislation.effectiveOn!) next = implement(next);
      if (date === state.settlementOn) next = settle(next);
      break;
    }
    case 'communicate': {
      const facts = action.choice === 'facts';
      next = society(state, facts ? state.legislation.status === 'passed' ? 3 : 1 : -3 - Math.max(0, Math.floor((50 - state.society.services) / 10)), 0, facts ? 1 : 4);
      const actual = electorate(next); const noise = randomAt(state.seed, 0x98765, state.round) % 401 - 200;
      const shares = apportion([Math.max(1, actual[0] + noise), Math.max(1, actual[1] - noise), actual[2]], 10000);
      next = { ...next, communicated: true, poll: { publishedOn: next.date, shares, marginBps: 300 } };
      next = news(next, `${facts ? 'Veřejné vysvětlení skutečných výsledků' : 'Reklamní kampaň'}: saldo ${next.economy.balance} mil., služby ${next.society.services} %, inflace ${(next.economy.inflationBps / 100).toFixed(2)} %. Nezávislý modelový průzkum má nejistotu ±3 procentní body.`, 'media'); break;
    }
    case 'next': next = state.round === 4 ? { ...state, phase: 'election' } : { ...state, phase: 'agenda', round: state.round + 1, policy: null, coalition: { partner: null, status: 'nevyjednáno', supportSeats: 42, reason: 'Pro další návrh je třeba nově vyjednat podporu.' }, legislation: { status: 'idle', yes: 0, no: 0, abstain: 0, effectiveOn: null }, settlementOn: null, implemented: false, eventResolved: false, communicated: false, concession: 'none', eventCost: 0 }; break;
    case 'election': { const votes = electorate(state); const seats = apportion(votes, 100); const winner = seats[0] > seats[1] && seats[0] > seats[2] ? 'player' : 'defeat'; const reason = winner === 'player' ? 'Aurora získala nejvíce mandátů díky výsledkům mandátu a důvěře obyvatel.' : 'Aurora nezískala samostatné první místo v mandátech. Voliči vyhodnotili služby, důvěru a ekonomiku.'; next = news({ ...state, phase: 'complete', election: { votes, seats, winner, reason } }, reason, 'election'); break; }
    case 'start': return reject('Kampaň již byla zahájena.');
  }
  return { accepted: true, state: freeze(next), errors: Object.freeze([]), events: freeze([{ type: 'campaign-command', intent: action.intent, choice: action.choice, date: next.date }]) };
}
function implement(state: CampaignState): CampaignState {
  const id = state.policy!.id;
  let next = { ...state, implemented: true, infrastructure: state.infrastructure + (id === 'investment' ? 1 : 0), austerity: state.austerity + (id === 'stability' ? 1 : 0), relief: state.relief + (id === 'relief' ? 1 : 0), servicePromises: state.servicePromises + (state.concession === 'services' ? 1 : 0), taxPromises: state.taxPromises + (state.concession === 'tax-relief' ? 1 : 0) };
  next = society(next, id === 'investment' ? 2 : 0, (id === 'investment' ? 6 : id === 'stability' ? -5 : 1) + (state.concession === 'services' ? 3 : 0), id === 'stability' ? -3 : id === 'relief' ? 5 : 2);
  return news(next, `Účinný zákon: ${state.policy!.title}. Služby a trvalé rozpočtové závazky se změnily; peněžní tok se zaúčtuje při uzávěrce.`, 'implementation');
}
function settle(state: CampaignState): CampaignState {
  const previous = state.economy;
  const operatingSpending = 420 + state.infrastructure * 30 - state.austerity * 18 + state.servicePromises * 12 + state.eventCost;
  // Annualized C + private I + public G + X − M. Public investment is in G,
  // never counted again in private I; debt interest is a transfer, not output.
  // Import demand responds to domestic purchases, not a balancing residual.
  const consumption = clamp(state.demand.consumption + 35 + state.relief * 35 + state.taxPromises * 20 - state.austerity * 18 - Math.max(0, previous.rateBps - 300) / 8 - Math.max(0, previous.unemploymentBps - 500) / 6, 10000, 30000);
  const investment = clamp(state.demand.investment + 20 + state.infrastructure * 35 - Math.max(0, previous.rateBps - 300) / 5, 2000, 15000);
  const government = operatingSpending * 12;
  const exports = clamp(state.demand.exports + 15 - Math.max(0, previous.inflationBps - 300) / 8, 3500, 12000);
  const imports = clamp(5640 + (consumption + investment + government - 23640) * 0.24, 3000, 20000);
  const demand = { consumption, investment, government, exports, imports };
  const gdp = consumption + investment + government + exports - imports;
  const growth = gdp - previous.gdp;
  const inflationBps = clamp(previous.inflationBps + Math.max(0, growth) / 30 - Math.max(0, -growth) / 50 + state.relief * 15 - Math.max(0, previous.rateBps - 200) / 10, 0, 2000);
  const unemploymentBps = clamp(previous.unemploymentBps - state.infrastructure * 18 + state.austerity * 22 - state.relief * 5 + Math.max(0, previous.rateBps - 400) / 15, 100, 2500);
  // Autonomous bank reacts to observed inflation; the UI has no rate command.
  const rateBps = clamp(200 + Math.max(0, inflationBps - 200) * 3 / 2, 100, 2000);
  const taxRevenue = Math.max(0, Math.round(gdp * 0.22 / 12) - state.relief * 20 - state.taxPromises * 12);
  const spending = operatingSpending + Math.round(previous.publicDebt * previous.rateBps / 10000 / 12);
  const balance = taxRevenue - spending;
  // Deficits are borrowed; surpluses repay existing debt. Treasury is the buffer.
  const lastDebtChange = balance < 0 ? -balance : -Math.min(balance, previous.publicDebt);
  const publicDebt = previous.publicDebt + lastDebtChange;
  const treasury = previous.treasury + balance + lastDebtChange;
  let next: CampaignState = { ...state, demand, phase: 'media', settledMonths: state.settledMonths + 1, cumulativeBalance: state.cumulativeBalance + balance, cumulativeBorrowing: state.cumulativeBorrowing + lastDebtChange, lastDebtChange, economy: { treasury, publicDebt, gdp, debtToGdpBps: Math.round(publicDebt * 10000 / gdp), inflationBps, unemploymentBps, rateBps, taxRevenue, spending, balance } };
  next = society(next, balance < -100 ? -2 : 0, 0, (growth > 100 ? 1 : growth < 0 ? -2 : 0) - (inflationBps > 450 ? 2 : 0));
  return news(next, `Měsíční uzávěrka: příjmy ${taxRevenue}, výdaje ${spending}, saldo ${balance}, změna dluhu ${lastDebtChange} mil. Nezávislá banka stanovila sazbu ${(rateBps / 100).toFixed(2)} % podle inflace.`, 'economy');
}
const record = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const exact = (value: Record<string, unknown>, keys: readonly string[]): boolean => { const own = Object.keys(value); return own.length === keys.length && own.every((key) => keys.includes(key)); };
const integer = (value: unknown, low = 0, high = Number.MAX_SAFE_INTEGER): value is number => Number.isSafeInteger(value) && (value as number) >= low && (value as number) <= high;
const text = (value: unknown): value is string => typeof value === 'string' && value.length > 0 && value.length <= 2048;
const shape = (value: unknown, keys: readonly string[]): value is Record<string, unknown> => record(value) && exact(value, keys);
const triple = (value: unknown, total: number): value is Triple => Array.isArray(value) && value.length === 3 && value.every((n) => integer(n, 0, total)) && value.reduce((a, b) => a + b, 0) === total;
/** Reject accessors/proxies/cycles/sparse arrays before inspecting cloned data. */
function cloneData(value: unknown): unknown {
  const seen = new WeakSet<object>(); let count = 0;
  const inspect = (item: unknown, depth: number): void => {
    if (++count > 20000 || depth > 12) throw new Error('Data limit');
    if (item === null || typeof item === 'string' || typeof item === 'boolean') return;
    if (typeof item === 'number' && Number.isSafeInteger(item)) return;
    if (typeof item !== 'object' || seen.has(item)) throw new Error('Invalid data');
    seen.add(item);
    const proto = Object.getPrototypeOf(item); const keys = Reflect.ownKeys(item);
    if (Array.isArray(item)) { const length = Object.getOwnPropertyDescriptor(item, 'length'); if (proto !== Array.prototype || length === undefined || !('value' in length) || !integer(length.value) || keys.length !== length.value + 1 || !keys.includes('length')) throw new Error('Invalid array'); for (let i = 0; i < length.value; i += 1) if (!Object.hasOwn(item, String(i))) throw new Error('Sparse array'); }
    else if (proto !== null && proto !== Object.prototype) throw new Error('Invalid object');
    for (const key of keys) { const descriptor = Object.getOwnPropertyDescriptor(item, key); if (typeof key !== 'string' || descriptor === undefined || !('value' in descriptor)) throw new Error('Accessor'); inspect(descriptor.value, depth + 1); }
  };
  inspect(value, 0);
  return (globalThis as unknown as { structuredClone(value: unknown): unknown }).structuredClone(value);
}
const PUBLIC_KEYS = ['schemaVersion', 'provenance', 'date', 'dayIndex', 'phase', 'round', 'totalRounds', 'policy', 'coalition', 'legislation', 'economy', 'society', 'poll', 'election', 'news', 'actions'];
function validPublic(p: Record<string, unknown>): boolean {
  if (p.schemaVersion !== 1 || p.provenance !== 'simulated' || !validDate(p.date) || !integer(p.dayIndex) || !PHASES.includes(p.phase as CampaignPhase) || !integer(p.round, 1, 4) || p.totalRounds !== 4) return false;
  if (p.policy !== null && (!shape(p.policy, ['id', 'title', 'description']) || !Object.hasOwn(POLICIES, p.policy.id as string) || p.policy.title !== POLICIES[p.policy.id as keyof typeof POLICIES].title || p.policy.description !== POLICIES[p.policy.id as keyof typeof POLICIES].description)) return false;
  if (!shape(p.coalition, ['partner', 'status', 'supportSeats', 'reason']) || ![null, 'Bříza', 'Jiskra'].includes(p.coalition.partner as null) || !['nevyjednáno', 'dohoda', 'odmítnuto', 'bez partnera'].includes(p.coalition.status as string) || !integer(p.coalition.supportSeats, 0, 100) || !text(p.coalition.reason)) return false;
  if ((['nevyjednáno', 'bez partnera'].includes(p.coalition.status as string)) !== (p.coalition.partner === null) || p.coalition.supportSeats !== (p.coalition.status === 'dohoda' ? p.coalition.partner === 'Bříza' ? 75 : 67 : 42)) return false;
  if (!shape(p.legislation, ['status', 'yes', 'no', 'abstain', 'effectiveOn']) || !['idle', 'passed', 'failed'].includes(p.legislation.status as string) || !integer(p.legislation.yes, 0, 100) || !integer(p.legislation.no, 0, 100) || !integer(p.legislation.abstain, 0, 100)) return false;
  const law = p.legislation;
  if (law.status === 'idle' ? law.yes !== 0 || law.no !== 0 || law.abstain !== 0 || law.effectiveOn !== null : (law.yes as number) + (law.no as number) + (law.abstain as number) !== 100 || (law.status === 'passed' ? (law.yes as number) < 51 || !validDate(law.effectiveOn) : (law.yes as number) >= 51 || law.effectiveOn !== null)) return false;
  if (!shape(p.economy, ['treasury', 'publicDebt', 'gdp', 'debtToGdpBps', 'inflationBps', 'unemploymentBps', 'rateBps', 'taxRevenue', 'spending', 'balance']) || !Object.values(p.economy).every((v) => integer(v, -10000000, 10000000))) return false;
  const e = p.economy;
  if ((e.treasury as number) < 0 || (e.publicDebt as number) < 0 || !integer(e.gdp, 12000, 60000) || e.debtToGdpBps !== Math.round((e.publicDebt as number) * 10000 / (e.gdp as number)) || !integer(e.inflationBps, 0, 2000) || !integer(e.unemploymentBps, 100, 2500) || !integer(e.rateBps, 100, 2000) || (e.taxRevenue as number) < 0 || (e.spending as number) < 0 || e.balance !== (e.taxRevenue as number) - (e.spending as number)) return false;
  if (!shape(p.society, ['trust', 'services', 'approval']) || !Object.values(p.society).every((v) => integer(v, 0, 100))) return false;
  if (p.poll !== null && (!shape(p.poll, ['publishedOn', 'shares', 'marginBps']) || !validDate(p.poll.publishedOn) || p.poll.publishedOn > p.date || !triple(p.poll.shares, 10000) || p.poll.marginBps !== 300)) return false;
  if (p.election !== null && (!shape(p.election, ['votes', 'seats', 'winner', 'reason']) || !triple(p.election.votes, 10000) || !triple(p.election.seats, 100) || !['player', 'defeat'].includes(p.election.winner as string) || !text(p.election.reason) || JSON.stringify(apportion(p.election.votes, 100)) !== JSON.stringify(p.election.seats) || p.election.winner !== (p.election.seats[0] > p.election.seats[1] && p.election.seats[0] > p.election.seats[2] ? 'player' : 'defeat'))) return false;
  if ((p.phase === 'complete') !== (p.election !== null) || (['briefing', 'agenda'].includes(p.phase as string) ? p.policy !== null || law.status !== 'idle' : p.policy === null) || (['negotiation', 'legislation'].includes(p.phase as string) && law.status !== 'idle') || (['implementation', 'media', 'election', 'complete'].includes(p.phase as string) && law.status === 'idle')) return false;
  if (!Array.isArray(p.news) || p.news.length > 60 || !p.news.every((item) => shape(item, ['text', 'date', 'kind']) && text(item.text) && validDate(item.date) && item.date <= (p.date as string) && text(item.kind))) return false;
  if (!Array.isArray(p.actions) || p.actions.length > 7 || !p.actions.every((item) => shape(item, ['intent', 'choice', 'label', 'description']) && isCampaignChoice(item.intent, item.choice) && text(item.label) && text(item.description))) return false;
  const keys = (p.actions as CampaignProjection['actions']).map((a) => `${a.intent}:${a.choice}`);
  if (new Set(keys).size !== keys.length) return false;
  const base = { phase: p.phase as CampaignPhase, round: p.round, date: p.date };
  const candidates = [availableActions({ ...base, eventResolved: false, communicated: false }), availableActions({ ...base, eventResolved: true, communicated: true }), availableActions({ ...base, eventResolved: false, communicated: false, settlementOn: plusDays(p.date, 1) })];
  return candidates.some((list) => list.length === (p.actions as unknown[]).length && list.every((a, i) => { const b = (p.actions as CampaignProjection['actions'])[i]; return a.intent === b.intent && a.choice === b.choice && a.label === b.label && a.description === b.description; }));
}
export function validateCampaignProjection(value: unknown): CampaignProjection | undefined {
  try { const copy = cloneData(value); return shape(copy, PUBLIC_KEYS) && validPublic(copy) ? copyProjection(copy as unknown as CampaignProjection, copy.actions as CampaignProjection['actions']) : undefined; } catch { return undefined; }
}
const INTERNAL_KEYS = ['seed', 'startDate', 'startDayIndex', 'settlementOn', 'implemented', 'eventResolved', 'communicated', 'concession', 'infrastructure', 'austerity', 'relief', 'servicePromises', 'taxPromises', 'integrity', 'eventCost', 'settledMonths', 'cumulativeBalance', 'cumulativeBorrowing', 'lastDebtChange', 'cohorts', 'demand'];
export function normalizeCampaignState(value: unknown): CampaignState {
  const copy = cloneData(value);
  if (!shape(copy, [...PUBLIC_KEYS.filter((key) => key !== 'actions'), ...INTERNAL_KEYS])) throw new Error('Invalid campaign state shape');
  const s = copy as unknown as CampaignState;
  if (!validPublic({ ...copy, actions: availableActions(s) }) || !integer(s.seed) || !validDate(s.startDate) || s.startDate > s.date || !integer(s.startDayIndex) || s.dayIndex !== s.startDayIndex + elapsed(s.startDate, s.date) || ![true, false].includes(s.implemented) || ![true, false].includes(s.eventResolved) || ![true, false].includes(s.communicated) || !['none', 'services', 'tax-relief'].includes(s.concession)) throw new Error('Invalid campaign state values');
  for (const key of ['infrastructure', 'austerity', 'relief', 'servicePromises', 'taxPromises', 'integrity', 'settledMonths'] as const) if (!integer(s[key], 0, 4)) throw new Error('Invalid campaign counters');
  if (!integer(s.eventCost, 0, 24) || !integer(s.cumulativeBalance, -1000000, 1000000) || !integer(s.cumulativeBorrowing, -600, 1000000) || !integer(s.lastDebtChange, -1000000, 1000000) || s.economy.publicDebt !== 600 + s.cumulativeBorrowing || s.economy.treasury !== 120 + s.cumulativeBalance + s.cumulativeBorrowing || s.infrastructure + s.austerity + s.relief > s.round) throw new Error('Invalid campaign accounting');
  if (!shape(s.demand, ['consumption', 'investment', 'government', 'exports', 'imports']) || !Object.values(s.demand).every((n) => integer(n, 0, 60000)) || s.economy.gdp !== s.demand.consumption + s.demand.investment + s.demand.government + s.demand.exports - s.demand.imports) throw new Error('Invalid campaign output identity');
  if ((s.settlementOn !== null && (!validDate(s.settlementOn) || s.settlementOn < s.date)) || (['implementation', 'media', 'election', 'complete'].includes(s.phase) && s.settlementOn === null) || (s.implemented && (s.legislation.status !== 'passed' || s.date < s.legislation.effectiveOn!)) || (['media', 'election', 'complete'].includes(s.phase) && (!s.eventResolved || s.settledMonths !== s.round || s.date !== s.settlementOn)) || (s.phase === 'implementation' && s.settledMonths !== s.round - 1) || (['election', 'complete'].includes(s.phase) && (s.round !== 4 || !s.communicated))) throw new Error('Invalid campaign phase history');
  if (!Array.isArray(s.cohorts) || s.cohorts.length !== 1000 || !s.cohorts.every((c, i) => shape(c, ['weight', 'loyalty', 'split', 'preference']) && c.weight === 100 + randomAt(s.seed, 0x13579, i) % 901 && c.loyalty === randomAt(s.seed, 0x24680, i) % 2401 - 1200 && c.split === 3500 + randomAt(s.seed, 0x45678, i) % 3001 && integer(c.preference, 500, 8500))) throw new Error('Invalid campaign population');
  const refreshed = refreshPreferences(s);
  if (s.cohorts.some((c, i) => c.preference !== refreshed.cohorts[i].preference) || (s.election !== null && JSON.stringify(s.election.votes) !== JSON.stringify(electorate(s)))) throw new Error('Invalid campaign preferences');
  const { actions: _actions, ...publicState } = copyProjection(s, availableActions(s));
  return freeze({ ...publicState, seed: s.seed, startDate: s.startDate, startDayIndex: s.startDayIndex, settlementOn: s.settlementOn, implemented: s.implemented, eventResolved: s.eventResolved, communicated: s.communicated, concession: s.concession, infrastructure: s.infrastructure, austerity: s.austerity, relief: s.relief, servicePromises: s.servicePromises, taxPromises: s.taxPromises, integrity: s.integrity, eventCost: s.eventCost, settledMonths: s.settledMonths, cumulativeBalance: s.cumulativeBalance, cumulativeBorrowing: s.cumulativeBorrowing, lastDebtChange: s.lastDebtChange, cohorts: s.cohorts.map((c) => ({ weight: c.weight, loyalty: c.loyalty, split: c.split, preference: c.preference })), demand: { consumption: s.demand.consumption, investment: s.demand.investment, government: s.demand.government, exports: s.demand.exports, imports: s.demand.imports } });
}
