/** Version 2 fictional strategy. Canonical rules live here, never in the UI. */
import { countVotes, runElection, type Vote } from '../../parliament-elections/src/index.ts';
import { createMandateEconomy, settleMandateEconomy, normalizeMandateEconomy, normalizeMandateAccounts, normalizeMandateBankReport, DEFAULT_MANDATE_BUDGET, type MandateBudget } from './mandate-economy.ts';
import type { MandateAction, MandateEvent, MandateIntent, MandateMode, MandatePhase, MandateStage, MandatePolicy, MandateState, MandateProjection, MandateTriple, MandateBudgetStance, MandateCohort } from './mandate-types.ts';
export type * from './mandate-types.ts';

const CHOICES: Readonly<Record<MandateIntent, readonly string[]>> = {
  start: ['mandate', 'crisis', 'career', 'sandbox'],
  budget: ['balanced', 'prudent', 'growth'], allocate: ['equal', 'need', 'capital'],
  policy: ['investment', 'stability', 'relief', 'education', 'security', 'maintain'], amend: ['balanced', 'retain'],
  negotiate: ['birch:none', 'birch:services', 'cinder:none', 'cinder:tax-relief', 'none:none'],
  vote: ['submit'], institution: ['accept', 'override', 'withdraw', 'review'], advance: ['day', 'week', 'month'],
  'respond-event': ['transparent', 'targeted', 'conceal'], communicate: ['facts', 'broadcast', 'local', 'campaign'],
  campaign: ['canvass', 'debate', 'research', 'rest'], opposition: ['oversight', 'compromise', 'campaign'],
  next: ['continue', 'retire'], election: ['run'], 'form-government': ['birch:services', 'cinder:tax-relief', 'minority', 'opposition'],
};
const STAGES: readonly MandateStage[] = ['budget', 'budget-vote', 'budget-return', 'allocation', 'policy', 'amendment', 'negotiation', 'chamber', 'senate', 'president', 'court', 'implementation', 'communication', 'campaign', 'month-end', 'election', 'formation', 'opposition', 'complete'];
const POLICY = {
  investment: { id: 'investment', title: 'Obnova infrastruktury', description: 'Zvýší úroveň investic nejvýše na 3. Provozní výdaje rostou, produktivita a regionální služby se zlepšují postupně.' },
  stability: { id: 'stability', title: 'Rozpočtová stabilizace', description: 'Zvýší úroveň úspor nejvýše na 3. Vyšší příjmy a nižší provozní výdaje omezí dluh, ale zatíží domácnosti a služby.' },
  relief: { id: 'relief', title: 'Daňová úleva', description: 'Sníží sazbu daně a zvýší příjem domácností. Nejvýše tři stupně; výpadek příjmů musí pokrýt rozpočet.' },
  education: { id: 'education', title: 'Vzdělání a dostupnost služeb', description: 'Zvýší školské a zdravotní výdaje nejvýše na třetí stupeň. Produktivita roste pozvolna s kvalitou regionů.' },
  security: { id: 'security', title: 'Posílení bezpečnosti', description: 'Zvýší bezpečnostní výdaje nejvýše na 3. Nezmírněný třetí stupeň omezuje práva a může ho zrušit soud.' },
  maintain: { id: 'maintain', title: 'Udržet současný směr', description: 'Bez dalšího zákona. Zachová platné úrovně, rozpočet a vládní závazky; čas i veřejnost se dál vyvíjejí.' },
} as const;
const clamp = (n: number, lo: number, hi: number): number => Math.max(lo, Math.min(hi, Math.round(n)));
const frozen = <T>(value: T): T => { if (value !== null && typeof value === 'object') { for (const child of Object.values(value)) frozen(child); Object.freeze(value); } return value; };
const random = (seed: number, stream: number, index: number): number => { let x = (seed % 4294967296) ^ stream ^ Math.imul(index + 1, 0x9e3779b1); x ^= x >>> 16; x = Math.imul(x, 0x85ebca6b); x ^= x >>> 13; x = Math.imul(x, 0xc2b2ae35); return (x ^ (x >>> 16)) >>> 0; };
const isDate = (v: unknown): v is string => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) && Number.isFinite(Date.parse(`${v}T00:00:00Z`)) && new Date(`${v}T00:00:00Z`).toISOString().slice(0, 10) === v;
const days = (a: string, b: string): number => (Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86400000;
const plusDays = (date: string, amount: number): string => new Date(Date.parse(`${date}T00:00:00Z`) + amount * 86400000).toISOString().slice(0, 10);
function plusMonth(date: string): string { const d = new Date(`${date}T00:00:00Z`); const day = d.getUTCDate(); d.setUTCDate(1); d.setUTCMonth(d.getUTCMonth() + 1); const end = new Date(d); end.setUTCMonth(end.getUTCMonth() + 1); end.setUTCDate(0); d.setUTCDate(Math.min(day, end.getUTCDate())); return d.toISOString().slice(0, 10); }
const phaseFor = (stage: MandateStage): MandatePhase => stage === 'complete' ? 'complete' : stage === 'election' || stage === 'formation' ? 'election' : ['communication', 'campaign', 'month-end'].includes(stage) ? 'media' : stage === 'implementation' ? 'implementation' : stage === 'negotiation' ? 'negotiation' : ['budget-vote', 'budget-return', 'chamber', 'senate', 'president', 'court'].includes(stage) ? 'legislation' : 'agenda';
const at = (state: MandateState, stage: MandateStage): MandateState => ({ ...state, stage, phase: phaseFor(stage) });
const addNews = (state: MandateState, text: string, kind = 'decision'): MandateState => ({ ...state, news: [...state.news, { date: state.date, kind, text }].slice(-120) });
function changeSociety(state: MandateState, trust: number, services: number, approval: number): MandateState { return { ...state, society: { trust: clamp(state.society.trust + trust, 0, 100), services: clamp(state.society.services + services, 0, 100), approval: clamp(state.society.approval + approval, 0, 100) } }; }
export function isMandateChoice(intent: unknown, choice: unknown): boolean { return typeof intent === 'string' && Object.hasOwn(CHOICES, intent) && typeof choice === 'string' && CHOICES[intent as MandateIntent].includes(choice); }
function cohorts(seed: number): readonly MandateCohort[] { return Array.from({ length: 1000 }, (_, i) => ({ weight: 100 + random(seed, 101, i) % 901, loyalty: random(seed, 103, i) % 2601 - 1300, split: 3000 + random(seed, 107, i) % 4001, region: i < 400 ? 0 : i < 750 ? 1 : 2, income: 30 + random(seed, 109, i) % 71 })); }
function apportion(weights: MandateTriple, total: number): MandateTriple { const sum = weights.reduce((a, b) => a + b, 0); const raw = weights.map((n) => n * total / sum); const result = raw.map(Math.floor); const order = [0, 1, 2].sort((a, b) => raw[b] - result[b] - (raw[a] - result[a]) || a - b); for (let n = total - result.reduce((a, b) => a + b, 0), i = 0; n > 0; n -= 1, i += 1) result[order[i]] += 1; return result as unknown as MandateTriple; }
function score(state: MandateState): number { return clamp(state.society.trust * 2 + state.society.services * 2 + state.society.approval + state.career.reputation + state.career.electionsWon * 90 + state.career.termsServed * 30 - Math.max(0, state.economy.inflationBps - 300) / 10 - Math.max(0, state.economy.debtToGdpBps - 3000) / 15 - (state.case.stage === 'convicted' ? 100 : 0), 0, 1000); }
function updateScore(state: MandateState): MandateState { return { ...state, career: { ...state.career, score: score(state) } }; }

export function createMandateState(seed: number, date: string, mode: MandateMode, dayIndex = 0): MandateState {
  // Reserve three years of play plus the next quarterly bank report.
  if (!Number.isSafeInteger(seed) || seed < 0 || !isDate(date) || date < '0001-01-01' || date > '9994-10-01' || !Number.isSafeInteger(dayIndex) || dayIndex < 0 || dayIndex > Number.MAX_SAFE_INTEGER - 2000 || !CHOICES.start.includes(mode)) throw new Error('Invalid mandate origin');
  const crisis = mode === 'crisis'; const economy = createMandateEconomy(crisis);
  const base: MandateState = { schemaVersion: 2, provenance: 'simulated', mode, seed, startDate: date, startDayIndex: dayIndex, date, dayIndex, phase: 'agenda', stage: 'budget', round: 1, totalRounds: mode === 'career' || mode === 'sandbox' ? 36 : 12, term: 1, monthInTerm: 1,
    policy: null, coalition: { partner: 'Bříza', status: 'vládní dohoda', supportSeats: 75, reason: 'Aurora a Bříza tvoří většinu 75 ze 100 mandátů. Každý návrh posuzují i jednotliví poslanci.' },
    legislation: { status: 'idle', yes: 0, no: 0, abstain: 0, effectiveOn: null }, economy,
    fiscal: { stance: 'balanced', status: 'pending', year: Number(date.slice(0, 4)), monthlyCeiling: 420, budget: { ...DEFAULT_MANDATE_BUDGET }, accounts: null }, bank: null,
    society: { trust: crisis ? 38 : 50, services: crisis ? 42 : 55, approval: crisis ? 35 : 52 },
    regions: [ { id: 'north', name: 'Severní kraj', population: 400000, services: crisis ? 35 : 48, prosperity: crisis ? 35 : 46, allocationBps: 4000, lastInvestment: 0 }, { id: 'capital', name: 'Městský kraj', population: 350000, services: crisis ? 52 : 68, prosperity: crisis ? 55 : 70, allocationBps: 3500, lastInvestment: 0 }, { id: 'south', name: 'Jižní kraj', population: 250000, services: crisis ? 40 : 49, prosperity: crisis ? 42 : 50, allocationBps: 2500, lastInvestment: 0 } ],
    institutions: { seats: [42, 33, 25], government: 'player', administration: 'majority', governmentPartner: 'birch', confidence: crisis ? 48 : 70, senate: 'pending', president: 'pending', court: 'none', revision: 'original' },
    career: { role: 'government', termsServed: 0, electionsWon: 0, reputation: 50, resources: 70, score: 0 }, levels: { investment: 0, stability: 0, relief: 0, education: 0, security: 0 }, event: null,
    case: { stage: 'clear', title: 'Veřejná kontrola', disclosedEvidence: [], explanation: 'Žádné zveřejněné podezření. Tvrzení, vyšetřování a soudní závěr jsou odlišné stavy.', penalty: 0 },
    media: { channel: 'none', reachBps: 0, credibility: 70, explanation: 'Nezávislá média zveřejní měření po vaší první komunikaci.' }, poll: null, election: null, history: [], ending: null,
    news: [{ date, kind: 'briefing', text: crisis ? 'Krizový mandát: energie, inflace a slabé regionální služby. Během dvanácti měsíců stabilizujte ceny, chraňte služby a udržte důvěru.' : mode === 'career' ? 'Kariéra: tři roční volební cykly. Vláda může padnout do opozice a vrátit se po dalších volbách; instituce i dluh pokračují.' : mode === 'sandbox' ? 'Fiktivní sandbox: až 36 měsíců, tři volby a svobodný odchod s hodnocením. Ekonomika a instituce mají stejná pravidla jako ostatní režimy.' : 'Roční mandát: dvanáct měsíčních uzávěrek, rozpočet, regiony, zákony a volby. Veškeré částky, osoby a pravidla jsou modelová fikce.' }],
    settlementOn: plusMonth(date), implemented: false, communicated: false, campaignDone: false, allocation: 'equal', concession: 'none', activeConcession: 'services', pendingBudget: null, budgetAttempts: 0, integrityRisk: 0, concealedContracts: 0, caseOpenedRound: 0, caseLastAdvancedRound: 0, eventCost: 0, eventDemand: 0, campaignBoost: 0, oppositionStanding: 0, settledMonths: 0, cumulativeBalance: 0, cumulativeBorrowing: 0, lastDebtChange: 0, cohorts: cohorts(seed),
  };
  return frozen(orderData(updateScore(base)));
}

type ActionSource = Pick<MandateProjection, 'stage' | 'round' | 'totalRounds' | 'levels' | 'event' | 'career' | 'institutions' | 'fiscal' | 'date'>;
function availableActions(state: ActionSource): MandateProjection['actions'] {
  const action = (intent: MandateIntent, choice: string, label: string, description: string) => ({ intent, choice, label, description });
  const continuation = () => [action('next', 'continue', state.round % 12 === 0 ? 'Přejít k volbám' : 'Další měsíc', 'Uzavře politický měsíc. Všechna rozhodnutí, dluh, regiony a důvěra pokračují.'), action('next', 'retire', 'Ukončit kariéru', 'Dobrovolně skončit a zobrazit konečné hodnocení.')];
  switch (state.stage) {
    case 'budget': return [action('budget', 'balanced', 'Vyrovnaný návrh priorit', 'Základní provoz služeb a investic. Skutečné saldo závisí na ekonomice, zákonech a úrocích.'), action('budget', 'prudent', 'Úsporný rozpočet', 'Nižší výdaje a mírně vyšší daň. Bříza může odmítnout příliš velké škrty.'), action('budget', 'growth', 'Rozvojový rozpočet', 'Vyšší investice a služby. Prezident může vrátit rozpočet při vysokém dluhu.')];
    case 'budget-vote': return [action('vote', 'submit', 'Hlasovat o rozpočtu', 'Sto poslanců podle současných mandátů, důvěry a vládní dohody; potřebujete 51 hlasů.')];
    case 'budget-return': return [action('institution', 'accept', 'Přijmout úspornější kompromis', 'Prezidentská výhrada mění návrh na vyvážený. Nové hlasování s širší podporou.'), action('institution', 'override', 'Přehlasovat vrácení rozpočtu', 'Nové hlasování vyžaduje 51 hlasů; neúspěch spustí měsíční provizorium.'), action('institution', 'withdraw', 'Stáhnout rozpočet', 'Provizorium omezí výdaje na předchozí schválený měsíční strop; další návrh příští měsíc.')];
    case 'allocation': return [action('allocate', 'equal', 'Podle obyvatel', 'Investice se rozdělí mezi regiony podle počtu obyvatel.'), action('allocate', 'need', 'Podle nedostatku služeb', 'Větší podíl připadne regionům s horší dostupností; městský kraj může růst pomaleji.'), action('allocate', 'capital', 'Upřednostnit městský kraj', '65 % regionálních investic dostane městský kraj. Rozdíly mezi regiony se mohou prohloubit.')];
    case 'policy': return Object.values(POLICY).filter((p) => p.id === 'maintain' || state.levels[p.id] < 3).map((p) => action('policy', p.id, p.title, p.description));
    case 'amendment': return [action('amend', 'balanced', 'Přijmout výborový kompromis', 'Zachová cíl zákona a přidá ochranné podmínky. U bezpečnosti odstraní nepřiměřené zásahy do práv; snáze získá podporu.'), action('amend', 'retain', 'Trvat na původním znění', 'Návrh zůstává beze změny. Horní komora či prezident mohou žádat úpravy.')];
    case 'negotiation': return [action('negotiate', 'birch:none', 'Bříza: programová shoda', 'Podporuje služby, vzdělání a investice. Ostatní návrhy mohou dohodu ztratit.'), action('negotiate', 'birch:services', 'Bříza: garance služeb', 'Koaliční dohoda přidá až 12 mil. měsíčně na služby; závazek se nevrství opakovaně.'), action('negotiate', 'cinder:none', 'Jiskra: programová shoda', 'Podporuje nižší daně, stabilitu a bezpečnost.'), action('negotiate', 'cinder:tax-relief', 'Jiskra: daňový ústupek', 'Dohoda sníží daň o 50 bazických bodů. Platí jeden závazek, bez opakovaného vrstvení.'), action('negotiate', 'none:none', 'Bez dohody', 'Každá opoziční strana posoudí návrh samostatně; počet hlasů není zaručen.')];
    case 'chamber': return [action('vote', 'submit', 'Hlasovat o zákonu', 'Individuální hlasování podle nynějších mandátů. Přijetí vyžaduje 51 hlasů.')];
    case 'senate': return [action('institution', 'accept', 'Přijmout úpravy horní komory', 'Přijmout ochranné podmínky a hlasovat znovu.'), action('institution', 'override', 'Přehlasovat horní komoru', 'Trvat na původním textu; nová většina nejméně 51 poslanců.'), action('institution', 'withdraw', 'Návrh stáhnout', 'Tento měsíc se zákon ani související ústupek neprovedou.')];
    case 'president': return [action('institution', 'accept', 'Upravit návrh po vetu', 'Přidat ochranné podmínky a znovu hlasovat o upraveném zákonu.'), action('institution', 'override', 'Přehlasovat veto', 'Nové hlasování o původním znění. Neúspěch ukončí legislativní cestu.'), action('institution', 'withdraw', 'Respektovat veto', 'Návrh zůstane nepřijatý.')];
    case 'court': return [action('institution', 'review', 'Vyčkat nezávislého přezkumu', 'Soud posoudí ochranu práv. Vláda nemůže určit jeho výsledek ani obejít zrušující nález.')];
    case 'implementation': return [
      ...(state.career.role === 'government' && state.event !== null && !state.event.resolved ? [action('respond-event', 'transparent', 'Otevřená náprava', `Zveřejnit podklady a plně řešit událost; náklad ${state.event.cost} mil. při uzávěrce.`), action('respond-event', 'targeted', 'Cílené omezené řešení', `Zaměřit pomoc na nejpostiženější, přibližně polovina nákladu. Část následků zůstane.`), action('respond-event', 'conceal', 'Utajit a odložit', 'Odložit náklady. Škody a veřejně doložitelná podezření mohou později vyvolat vyšetřování.')] : []),
      ...(state.event === null || state.event.resolved ? [action('advance', 'day', 'Posunout o den', 'Provede časová pravidla včetně sedmidenní účinnosti zákona.'), action('advance', 'week', 'Posunout o týden', 'Stejná denní pravidla, nejvýše do aktuální měsíční uzávěrky.'), action('advance', 'month', 'K měsíční uzávěrce', 'Provede všechny zbývající dny, sektorové převody a případné autonomní zasedání banky.')] : []),
    ];
    case 'communication': return [action('communicate', 'facts', 'Zveřejnit výsledky a podklady', 'Menší dosah, vysoká důvěryhodnost. Důvěra reaguje i na skutečné saldo a kvalitu služeb.'), action('communicate', 'broadcast', 'Rozhlasová debata', 'Široký dosah, náročné otázky. Přesvědčivost závisí na reputaci a výsledcích.'), action('communicate', 'local', 'Setkání v regionech', 'Nižší dosah, osobní kontakt pomáhá zejména zanedbaným regionům.'), action('communicate', 'campaign', 'Placená propagace', 'Krátkodobá podpora za 12 bodů stranických zdrojů. Nesoulad slibů a výsledků oslabí důvěru.')].filter((a) => a.choice !== 'campaign' || state.career.resources >= 12);
    case 'campaign': return [action('campaign', 'canvass', 'Dobrovolníci v terénu', 'Za 10 bodů zdrojů získáte volební kontakt, který postupně slábne.'), action('campaign', 'debate', 'Programová debata', 'Za 8 bodů zdrojů se projeví důvěra a reputace; špatná bilance může podporu oslabit.'), action('campaign', 'research', 'Práce na programu', 'Za 6 bodů zdrojů zvýšíte reputaci a připravenost.'), action('campaign', 'rest', 'Doplnit stranické zdroje', 'Dobrovolnická práce obnoví 10 bodů zdrojů bez veřejných rozpočtových peněz.')].filter((a) => a.choice === 'rest' || state.career.resources >= (a.choice === 'canvass' ? 10 : a.choice === 'debate' ? 8 : 6));
    case 'month-end': return continuation();
    case 'election': return [action('election', 'run', 'Uspořádat volby', '1000 vážených skupin hodnotí skutečné výsledky a regiony. Průzkum je pouze měření; 100 mandátů určí volební pravidlo.'), action('next', 'retire', 'Odejít před volbami', 'Ukončit hru s dosaženým hodnocením.')];
    case 'formation': return [action('form-government', 'birch:services', 'Jednat s Břízou', 'Vznik vlády vyžaduje většinu současných mandátů a přijatelnou důvěru. Služby jsou podmínkou.'), action('form-government', 'cinder:tax-relief', 'Jednat s Jiskrou', 'Vznik vlády vyžaduje většinu a důvěryhodnost. Daňový ústupek je podmínkou.'), action('form-government', 'minority', 'Žádat o samostatnou důvěru', 'Samostatná vláda potřebuje nejméně 51 mandátů; bez nich přejdete do opozice.'), action('form-government', 'opposition', 'Přejít do opozice', 'Kontrolovat vládu a připravovat se na volby. Pokud Aurora drží většinu, tento krok výslovně zahrnuje toleranci menšinové správy a základního rozpočtu.'), action('next', 'retire', 'Ukončit kariéru', 'Zobrazit konečné výsledky.')];
    case 'opposition': return [action('opposition', 'oversight', 'Kontrolovat veřejné zakázky', 'Zveřejnění podložených nedostatků posiluje pověst kontrolní opozice.'), action('opposition', 'compromise', 'Podpořit věcný kompromis', 'Podpořit základní rozpočet a stabilitu správy; získat reputaci pro příští vyjednávání. Služby vyžadují skutečně zaplacené výdaje.'), action('opposition', 'campaign', 'Budovat alternativu', 'Věnovat 8 stranických zdrojů místním organizacím a kontaktu s voliči.')].filter((a) => a.choice !== 'campaign' || state.career.resources >= 8);
    case 'complete': return [];
  }
}

function budgetFor(state: MandateState, stance = state.fiscal.stance): MandateBudget {
  const level = state.levels; const services = state.activeConcession === 'services';
  const raw: MandateBudget = {
    health: clamp(100 + level.education * 8 - level.stability * 5 + (services ? 6 : 0) + (stance === 'growth' ? 8 : stance === 'prudent' ? -12 : 0), 0, 400),
    education: clamp(90 + level.education * 14 - level.stability * 4 + (services ? 6 : 0) + (stance === 'growth' ? 12 : stance === 'prudent' ? -10 : 0), 0, 400),
    infrastructure: clamp(70 + level.investment * 18 - level.stability * 3 + (stance === 'growth' ? 25 : stance === 'prudent' ? -12 : 0), 0, 400),
    security: clamp(60 + level.security * 14 + (stance === 'prudent' ? -5 : 0), 0, 400),
    benefits: clamp(100 + level.relief * 6 - level.stability * 3 + (stance === 'prudent' ? -8 : 0), 0, 400),
    taxRateBps: clamp(2200 + level.stability * 110 - level.relief * 140 - (state.activeConcession === 'tax-relief' ? 50 : 0) + (stance === 'prudent' ? 70 : 0), 500, 4500),
  };
  if (state.fiscal.status === 'approved') return raw;
  const keys = ['health', 'education', 'infrastructure', 'security', 'benefits'] as const;
  const total = keys.reduce((sum, k) => sum + raw[k], 0);
  if (total <= state.fiscal.monthlyCeiling) return raw;
  const result = { ...raw }; let remaining = state.fiscal.monthlyCeiling;
  keys.forEach((key, i) => { result[key] = i === keys.length - 1 ? remaining : Math.floor(raw[key] * state.fiscal.monthlyCeiling / total); remaining -= result[key]; });
  return result;
}
function vote(state: MandateState, purpose: 'budget' | 'law' | 'override', moderated = false): ReturnType<typeof countVotes> {
  const members = Array.from({ length: 100 }, (_, i) => `mp-${i}`);
  const partner = purpose === 'budget' ? state.institutions.governmentPartner : state.coalition.status === 'dohoda' ? state.coalition.partner === 'Bříza' ? 'birch' : 'cinder' : null;
  const votes: Vote[] = members.map((memberId, seat) => {
    const party = seat < state.institutions.seats[0] ? 'player' : seat < state.institutions.seats[0] + state.institutions.seats[1] ? 'birch' : 'cinder';
    const own = party === 'player';
    const aligned = purpose === 'budget' ? party === 'birch' ? state.pendingBudget !== 'prudent' : state.pendingBudget === 'prudent' : party === 'birch' ? ['investment', 'education'].includes(state.policy?.id ?? '') : ['relief', 'stability', 'security'].includes(state.policy?.id ?? '');
    const trustPenalty = Math.max(0, Math.round((40 - state.society.trust) / 2));
    const threshold = clamp(own ? 96 - trustPenalty : party === partner ? 90 + (moderated ? 5 : 0) - trustPenalty - (purpose === 'budget' && !aligned ? 25 : 0) : aligned ? 36 + (moderated ? 20 : 0) : moderated ? 22 : 5, 2, 99);
    const roll = random(state.seed, 211 + state.round * 31 + (purpose === 'override' ? 9 : purpose === 'budget' ? 15 + state.budgetAttempts : 0), seat) % 100;
    return { memberId, chamberId: 'fictional-chamber', choice: roll < threshold ? 'yes' : roll >= 97 ? 'abstain' : 'no' };
  });
  return countVotes({ chamber: { chamberId: 'fictional-chamber', name: 'Fiktivní sněmovna', seats: 100, members }, votes, majority: 'absolute-seats', quorum: { kind: 'present', minimum: 51 }, procedure: purpose === 'budget' ? 'budget' : 'ordinary' });
}
function tally(state: MandateState, result: ReturnType<typeof countVotes>): MandateState { return { ...state, legislation: { ...state.legislation, yes: result.tally.yes, no: result.tally.no, abstain: result.tally.abstain } }; }
function finishBudget(state: MandateState, approved: boolean): MandateState {
  let next = { ...state, pendingBudget: null, fiscal: { ...state.fiscal, stance: approved ? state.pendingBudget! : state.fiscal.stance, status: approved ? 'approved' as const : 'provisional' as const }, institutions: { ...state.institutions, president: approved ? state.institutions.president === 'overridden' ? 'overridden' as const : 'signed' as const : state.institutions.president }, legislation: { ...state.legislation, status: 'idle' as const, effectiveOn: null } };
  const budget = budgetFor(next);
  next = { ...next, fiscal: { ...next.fiscal, budget, monthlyCeiling: approved ? budget.health + budget.education + budget.infrastructure + budget.security + budget.benefits : next.fiscal.monthlyCeiling } };
  return at(addNews(next, approved ? `Rozpočet byl schválen. Měsíční rámec ${next.fiscal.monthlyCeiling} mil.; skutečné saldo ovlivní výběr daní, bankovní sazba a události.` : `Rozpočet neprošel. Provizorium omezuje provozní výdaje na ${next.fiscal.monthlyCeiling} mil. měsíčně; další pokus příští měsíc.`, 'budget'), 'allocation');
}
function makeEvent(state: MandateState): MandateState {
  const roll = random(state.seed, 307, state.round) % 100;
  const weak = Math.min(...state.regions.map((r) => r.services));
  const kind = state.mode === 'crisis' && state.round === 1 || state.economy.inflationBps >= 700 ? 'energy' : state.society.trust < 35 || state.society.services < 38 ? 'protest' : weak < 43 ? 'health' : state.levels.investment > 0 && roll < 42 ? 'procurement' : roll < 22 ? 'flood' : roll < 38 ? 'export' : null;
  if (kind === null) return { ...state, event: null };
  const severity = clamp(1 + Math.floor(roll / 25) + (kind === 'energy' && state.economy.inflationBps > 1000 ? 1 : 0), 1, 5);
  const details = {
    energy: ['Energetická nejistota', 'Dovoz energií zdražuje výrobu a domácnosti. Cílená pomoc mírní propad poptávky, ale stojí veřejné peníze.'],
    protest: ['Demonstrace za dostupné služby', 'Nízká důvěra nebo dlouhodobě slabé služby vyvolaly protesty. Zveřejněte nápravu, nebo riskujte další odcizení.'],
    health: ['Přetížené regionální služby', 'Nejslabší region hlásí nedostupnou péči. Omezená pomoc neopraví všechny kapacity.'],
    procurement: ['Kontrola veřejné zakázky', 'Dodavatel žádá neveřejnou výjimku. Zveřejnění dokumentů umožní kontrolu; utajení vytvoří dohledatelnou stopu.'],
    flood: ['Lokální povodeň', 'Extrémní počasí poškodilo regionální infrastrukturu. Rozsah pomoci určí náklady i zbylé škody.'],
    export: ['Pokles zahraničních objednávek', 'Zahraniční poptávka zeslábla. Překlenovací program může část propadu výroby zmírnit.'],
  } as const;
  const event: NonNullable<MandateState['event']> = { id: `event-${state.round}-${kind}`, title: details[kind][0], description: details[kind][1], kind, severity, cost: 8 + severity * (kind === 'flood' ? 12 : kind === 'energy' ? 10 : 6), resolved: false, response: null };
  return addNews({ ...state, event }, `${event.title}: ${event.description}`, 'event');
}
function beginImplementation(state: MandateState): MandateState {
  const next = makeEvent(at(state, 'implementation'));
  if (next.career.role !== 'opposition' || next.event === null) return next;
  // The player observes the current administration's independent response.
  // It cannot spend the government's money or author its integrity record.
  const choice = next.fiscal.status === 'provisional' || next.economy.balance < -100 ? 'targeted' : 'transparent';
  const resolved = respondEvent(next, choice, false);
  return addNews(resolved, `Současná vláda autonomně zvolila: ${resolved.event!.response}. Opozice o těchto výdajích přímo nerozhoduje.`, 'government');
}
function respondEvent(state: MandateState, choice: string, player = true): MandateState {
      let next = state; const event = state.event!; const response = choice === 'transparent' ? 'Otevřená náprava' : choice === 'targeted' ? 'Cílené řešení' : 'Utajeno a odloženo';
      const cost = choice === 'transparent' ? event.cost : choice === 'targeted' ? Math.ceil(event.cost / 2) : 0;
      const residual = choice === 'transparent' ? 0 : choice === 'targeted' ? 1 : 3;
      next = { ...state, event: { ...event, resolved: true, response }, eventCost: Math.min(400, state.eventCost + cost), eventDemand: clamp(state.eventDemand - (event.kind === 'export' || event.kind === 'energy' ? event.severity * (10 + residual * 10) : residual * 5), -300, 300), integrityRisk: player ? clamp(state.integrityRisk + (choice === 'conceal' ? 18 : choice === 'transparent' ? -3 : 0), 0, 100) : state.integrityRisk, concealedContracts: state.concealedContracts + (player && choice === 'conceal' ? 1 : 0) };
      next = changeSociety(next, choice === 'transparent' ? 2 : choice === 'targeted' ? 1 : -2, 0, choice === 'conceal' ? 1 : 0);
      if (['flood', 'health', 'protest'].includes(event.kind)) { const weakest = state.regions.reduce((a, r, i) => r.services < state.regions[a].services ? i : a, 0); next = { ...next, regions: next.regions.map((r, i) => i === weakest ? { ...r, services: clamp(r.services - residual * event.severity, 5, 100) } : r) }; }
      next = addNews(next, `${response}: při uzávěrce se zaúčtuje ${cost} mil.${choice === 'conceal' ? ' Neveřejná rozhodnutí zanechávají doklady pro pozdější kontrolu.' : ''}`, 'event');
  return next;
}
function failLaw(state: MandateState, message: string): MandateState { return beginImplementation(addNews(changeSociety({ ...state, legislation: { ...state.legislation, status: 'failed', effectiveOn: null }, concession: 'none' }, -1, 0, -1), message, 'legislation')); }
function enact(state: MandateState): MandateState {
  return beginImplementation(addNews({ ...state, legislation: { ...state.legislation, status: 'passed', effectiveOn: plusDays(state.date, 7) } }, `Zákon byl přijat. Účinnost ${plusDays(state.date, 7)}; teprve poté se změní politiky a závazky.`, 'legislation'));
}
function afterPresident(state: MandateState): MandateState {
  const risky = state.policy?.id === 'security' && state.levels.security === 2 && state.institutions.revision === 'original';
  if (risky) return at(addNews({ ...state, institutions: { ...state.institutions, court: 'pending' } }, 'Podaná ústavní stížnost namítá nepřiměřený zásah do práv. Účinnost čeká na nezávislé rozhodnutí soudu.', 'court'), 'court');
  return enact(state);
}
function afterSenate(state: MandateState): MandateState {
  const veto = state.institutions.revision === 'original' && (state.policy?.id === 'security' && state.levels.security >= 1 || state.policy?.id === 'relief' && state.economy.debtToGdpBps > 3500 || random(state.seed, 313, state.round) % 100 < 18);
  if (veto) return at(addNews({ ...state, institutions: { ...state.institutions, president: 'vetoed' } }, 'Prezident návrh vetoval a požaduje ochranné podmínky. Veto lze respektovat, návrh upravit nebo přehlasovat.', 'legislation'), 'president');
  return afterPresident({ ...state, institutions: { ...state.institutions, president: 'signed' } });
}
function afterChamber(state: MandateState): MandateState {
  const returned = state.institutions.revision === 'original' && (state.policy?.id === 'security' || random(state.seed, 317, state.round) % 100 < 48);
  if (returned) return at(addNews({ ...state, institutions: { ...state.institutions, senate: 'returned' } }, 'Horní komora vrátila návrh s ochrannými podmínkami. Sněmovna může úpravy přijmout nebo původní znění potvrdit.', 'legislation'), 'senate');
  return afterSenate({ ...state, institutions: { ...state.institutions, senate: 'approved' } });
}
function implement(state: MandateState): MandateState {
  const id = state.policy!.id as Exclude<MandatePolicy, 'maintain'>;
  const levels = { ...state.levels, [id]: Math.min(3, state.levels[id] + 1) };
  const next = { ...state, levels, implemented: true, activeConcession: state.concession === 'none' ? state.activeConcession : state.concession };
  return addNews(changeSociety(next, state.institutions.revision === 'balanced' ? 1 : 0, 0, id === 'relief' ? 1 : id === 'stability' ? -1 : 0), `Účinný zákon: ${state.policy!.title}, stupeň ${levels[id]} ze 3. Účinky se promítnou do následující uzávěrky; opakování neumožní překročit limit.`, 'implementation');
}
function progressCase(state: MandateState): MandateState {
  if (state.caseLastAdvancedRound === state.round) return state;
  let next = state; const stage = state.case.stage;
  if (stage === 'clear' && state.concealedContracts > 0 && (state.integrityRisk >= 25 || random(state.seed, 401, state.round) % 100 < state.integrityRisk * 2)) {
    next = { ...state, caseOpenedRound: state.round, case: { ...state.case, stage: 'article', title: 'Neveřejné rozhodování o pomoci', disclosedEvidence: [{ id: `disclosure-${state.round}`, text: 'Zveřejněný kontrolní záznam dokládá existenci utajených rozhodnutí; sám ještě není soudním závěrem.', publishedOn: state.date }], explanation: 'Novináři zveřejnili ověřitelný dokument. Podezření dosud není rozsudek.' } };
    next = changeSociety(next, -3, 0, -1);
  } else if (stage === 'article' && state.round > state.caseOpenedRound) {
    next = { ...state, case: { ...state.case, stage: 'investigation', explanation: 'Nezávislá kontrola prověřuje dokumenty a zákonný postup. Vina dosud nebyla soudem určena.' } };
  } else if (stage === 'investigation') {
    next = { ...state, case: { ...state.case, stage: 'trial', disclosedEvidence: [...state.case.disclosedEvidence, { id: `audit-${state.round}`, text: `Audit doložil ${state.concealedContracts} rozhodnutí bez veřejné kontrolní stopy. Případ byl předán soudu.`, publishedOn: state.date }], explanation: 'Soud obdržel podklady. Odpovědnost určí v příštím měsíci nezávislé řízení.' } };
  } else if (stage === 'trial') {
    const penalty = Math.min(120, 25 + state.concealedContracts * 15);
    next = { ...state, eventCost: Math.min(400, state.eventCost + penalty), case: { ...state.case, stage: 'convicted', explanation: 'Soud po přezkumu zveřejněných dokumentů konstatoval porušení povinnosti transparentního rozhodování. Náprava jde do veřejných výdajů.', penalty }, career: { ...state.career, reputation: clamp(state.career.reputation - 18, 0, 100) } };
    next = changeSociety(next, -15, 0, -10);
  }
  return next === state ? state : addNews({ ...next, caseLastAdvancedRound: state.round }, next.case.explanation, 'integrity');
}
function allocationShares(state: MandateState): MandateTriple {
  if (state.allocation === 'capital') return [2000, 6500, 1500];
  if (state.allocation === 'need') return apportion(state.regions.map((r) => r.population * (115 - r.services)) as unknown as MandateTriple, 10000);
  return [4000, 3500, 2500];
}
function settle(state: MandateState): MandateState {
  let next = progressCase(state); const budget = budgetFor(next); const shares = allocationShares(next);
  // Production responds to previously observed service capacity. New regional
  // improvements follow cash actually paid this period, including rationing.
  const previousService = Math.round(next.regions.reduce((sum, r) => sum + r.population * r.services, 0) / 1000000);
  const productivity = clamp(45 + next.levels.investment * 5 + next.levels.education * 5 + (previousService - 50) / 2, 0, 100);
  const context = { date: next.date, seed: next.seed, month: next.round, eventCost: next.eventCost, eventDemand: next.eventDemand, productivity, serviceQuality: previousService };
  let settled = settleMandateEconomy(next.economy, budget, context);
  const reservedEmergency = settled.accounts.flows.find((flow) => flow.id.slice(3) === 'emergency-purchases')!.amount;
  const fundingGap = next.eventCost === 0 ? 0 : Math.max(0, next.eventCost - reservedEmergency) / next.eventCost;
  if (fundingGap > 0 && next.event !== null) {
    // Unfunded promises cannot remove damage. Financing is assessed before
    // emergency mitigation; energy/export demand also keeps residual harm.
    const extraDamage = Math.ceil(next.event.severity * 3 * fundingGap);
    const weakest = next.regions.reduce((a, r, i) => r.services < next.regions[a].services ? i : a, 0);
    next = changeSociety({ ...next, regions: next.regions.map((r, i) => i === weakest && ['flood', 'health', 'protest'].includes(next.event!.kind) ? { ...r, services: clamp(r.services - extraDamage, 5, 100) } : r) }, -Math.ceil(2 * fundingGap), 0, -1);
    if (next.event!.kind === 'energy' || next.event!.kind === 'export') settled = settleMandateEconomy(next.economy, budget, { ...context, eventDemand: clamp(context.eventDemand - Math.min(Math.floor(settled.economy.consumption / 2), Math.ceil(next.event!.severity * 20 * fundingGap)), -300, 300) });
    next = addNews(next, 'Část slíbené pomoci nebyla financována. Neuhrazená náprava ponechává škody a snižuje důvěru; zveřejněné účty ukazují skutečné platby.', 'budget');
  }
  const paid = (id: string): number => settled.accounts.flows.find((flow) => flow.id.slice(3) === id)!.amount;
  const investment = paid('public-investment') + Math.floor(paid('education') / 3);
  const assigned = shares.map((share) => Math.floor(investment * share / 10000));
  // All paid regional investment is allocated; rounding residual follows the
  // largest policy share, with region order as a stable tie break.
  assigned[shares.indexOf(Math.max(...shares))] += investment - assigned.reduce((sum, n) => sum + n, 0);
  const regions = next.regions.map((region, i) => {
    const amount = assigned[i]; const perCapita = amount * 1000000 / region.population;
    const target = clamp(25 + (paid('health') + paid('education')) / 6 + perCapita / 6 + next.levels.education * 2 - next.levels.stability * 2, 10, 95);
    const services = clamp(region.services + clamp((target - region.services) / 5, -4, 4), 5, 100);
    const prosperity = clamp(region.prosperity + clamp((services + next.levels.investment * 5 - region.prosperity) / 8, -3, 3), 5, 100);
    return { ...region, allocationBps: shares[i], lastInvestment: amount, services, prosperity };
  });
  const serviceQuality = Math.round(regions.reduce((sum, r) => sum + r.population * r.services, 0) / 1000000);
  const stabilityEffect = settled.economy.inflationBps > 800 ? -2 : settled.economy.inflationBps < 450 ? 1 : 0;
  const approvalTarget = clamp(38 + (serviceQuality - 50) * 0.55 + (next.society.trust - 50) * 0.25 + (settled.economy.disposableIncome - 1200) / 45 - Math.max(0, settled.economy.inflationBps - 500) / 80 - Math.max(0, settled.economy.unemploymentBps - 600) / 100, 5, 95);
  const confidence = clamp(next.institutions.confidence + (next.legislation.status === 'passed' ? 1 : next.legislation.status === 'failed' ? -3 : 0) + (next.society.trust >= 50 ? 1 : -1) - (next.fiscal.status === 'provisional' ? 2 : 0), 0, 100);
  next = { ...next, economy: settled.economy, bank: settled.bank, fiscal: { ...next.fiscal, budget, accounts: settled.accounts }, regions,
    society: { ...next.society, services: serviceQuality, approval: clamp(next.society.approval + clamp((approvalTarget - next.society.approval) / 4, -4, 4) + stabilityEffect, 0, 100) },
    institutions: { ...next.institutions, confidence }, settledMonths: next.settledMonths + 1, cumulativeBalance: next.cumulativeBalance + settled.economy.balance, cumulativeBorrowing: next.cumulativeBorrowing + settled.lastDebtChange, lastDebtChange: settled.lastDebtChange,
    campaignBoost: Math.round(next.campaignBoost * 0.78), career: { ...next.career, resources: clamp(next.career.resources + 4, 0, 100) },
  };
  return at(addNews(next, `Uzávěrka ${next.round}: příjmy ${next.economy.taxRevenue}, výdaje ${next.economy.spending}, saldo ${next.economy.balance} mil. ${settled.explanation}`, 'economy'), 'communication');
}
function electorate(state: MandateState): MandateTriple {
  let player = 0; let birch = 0; let cinder = 0;
  const failures = Math.max(0, 50 - state.society.approval) * 35 + Math.max(0, state.economy.inflationBps - 500);
  for (const cohort of state.cohorts) {
    const region = state.regions[cohort.region];
    const governing = 3800 + (state.society.trust - 50) * 32 + (state.society.services - 55) * 25 + (state.society.approval - 50) * 20 + (region.services - 55) * 17 + (region.prosperity - 50) * 8 - Math.max(0, state.economy.inflationBps - 500) - Math.max(0, state.economy.unemploymentBps - 700) / 2;
    const opposing = 2000 + state.oppositionStanding * 35 + (state.career.reputation - 50) * 23 + failures * 0.7;
    const fiscalPreference = (cohort.income - 65) * (state.levels.relief - state.levels.stability) * 3;
    const preference = clamp((state.career.role === 'government' ? governing : opposing) + cohort.loyalty + fiscalPreference + state.campaignBoost + (state.career.reputation - 50) * 10, 500, 8500);
    const other = 10000 - preference; const b = Math.round(other * cohort.split / 10000);
    player += cohort.weight * preference; birch += cohort.weight * b; cinder += cohort.weight * (other - b);
  }
  return apportion([player, birch, cinder], 10000);
}
function goals(state: Omit<MandateState, 'cohorts'> | MandateProjection): MandateProjection['goals'] {
  const ended = state.ending !== null;
  const goal = (id: string, label: string, current: number, target: number, unit: string, achieved: boolean) => ({ id, label, current, target, unit, status: achieved ? 'achieved' as const : ended ? 'failed' as const : 'active' as const });
  const common = [goal('trust', 'Důvěra alespoň 55 %', state.society.trust, 55, '%', state.society.trust >= 55), goal('regions', 'Žádný region pod 50 % služeb', Math.min(...state.regions.map((r) => r.services)), 50, '%', state.regions.every((r) => r.services >= 50))];
  if (state.mode === 'crisis') return [...common, goal('inflation', 'Snížit inflaci nejvýše na 6 %', state.economy.inflationBps, 600, 'bps', state.economy.inflationBps <= 600), goal('deficit', 'Udržet měsíční schodek do 100 mil.', state.economy.balance, -100, 'mil.', state.economy.balance >= -100)];
  if (state.mode === 'career') return [...common, goal('elections', 'Vyhrát alespoň dvě volby', state.career.electionsWon, 2, 'volby', state.career.electionsWon >= 2), goal('reputation', 'Reputace alespoň 65 %', state.career.reputation, 65, '%', state.career.reputation >= 65)];
  if (state.mode === 'sandbox') return [...common, goal('months', 'Prozkoumat 36 měsíců', state.round, 36, 'měsíce', state.round === 36 && state.election !== null)];
  return [...common, goal('mandate', 'Obhájit schopnost sestavit většinu', state.election?.winner === 'player' ? 1 : 0, 1, 'mandát', state.election?.winner === 'player')];
}
function finish(state: MandateState, result: NonNullable<MandateState['ending']>['result'], reason: string): MandateState {
  const next = updateScore(state); const title = result === 'victory' ? 'Mandát splněn' : result === 'defeat' ? 'Voliči zvolili jiný směr' : result === 'retired' ? 'Odchod z politické kariéry' : 'Sandbox dokončen';
  return at(addNews({ ...next, ending: { result, title, reason, score: next.career.score } }, reason, 'ending'), 'complete');
}
function nextMonth(state: MandateState): MandateState {
  const round = state.round + 1; const year = Number(state.date.slice(0, 4));
  const newBudget = year !== state.fiscal.year || round % 12 === 1;
  let next: MandateState = { ...state, round, term: Math.ceil(round / 12), monthInTerm: (round - 1) % 12 + 1, settlementOn: plusMonth(state.date), implemented: false, communicated: false, campaignDone: false, policy: null, legislation: { status: 'idle', yes: 0, no: 0, abstain: 0, effectiveOn: null }, event: null, eventCost: 0, eventDemand: 0, concession: 'none', pendingBudget: null, budgetAttempts: 0,
    fiscal: { ...state.fiscal, year, status: newBudget ? 'pending' : state.fiscal.status }, institutions: { ...state.institutions, senate: 'pending', president: 'pending', court: 'none', revision: 'original' },
  };
  if (next.career.role === 'government' && next.institutions.confidence <= 10 && (state.mode === 'career' || state.mode === 'sandbox')) {
    next = enterOpposition(next, 'Vláda ztratila důvěru. Do voleb působíte v opozici; správu převzala vláda Břízy a Jiskry.');
  }
  if (next.career.role === 'opposition') {
    const levels = { ...next.levels };
    if (round % 3 === 0 && next.institutions.administration === 'majority') { const key = next.institutions.government === 'birch' ? 'education' : 'stability'; levels[key] = Math.min(3, levels[key] + 1); }
    next = { ...next, levels, fiscal: { ...next.fiscal, status: next.institutions.administration === 'caretaker' ? 'provisional' : 'approved', stance: next.institutions.government === 'birch' ? 'balanced' : 'prudent' } };
    return at(addNews(next, 'Nový měsíc v opozici: rozpočet a správu určuje současná vláda. Vy rozhodujete o kontrole, spolupráci a vlastním programu.', 'career'), 'opposition');
  }
  return at(next, next.fiscal.status === 'approved' ? 'allocation' : 'budget');
}
function enterOpposition(state: MandateState, message: string, tolerated = false): MandateState {
  const government = state.institutions.seats[1] >= state.institutions.seats[2] ? 'birch' : 'cinder';
  const rivalSeats = state.institutions.seats[1] + state.institutions.seats[2];
  const administration = rivalSeats >= 51 ? 'majority' : tolerated ? 'tolerated-minority' : 'caretaker';
  const detail = administration === 'majority' ? `Ostatní strany mají většinu ${rivalSeats} mandátů.` : administration === 'tolerated-minority' ? `Ostatní strany mají jen ${rivalSeats} mandátů. Aurora výslovně toleruje jejich menšinovou správu a základní rozpočet; nové zákonné stupně se automaticky nepřidávají.` : `Ostatní strany mají jen ${rivalSeats} mandátů. Prezident jmenoval dočasnou správu bez vyslovené parlamentní důvěry, omezenou provizoriem a dosavadními zákony.`;
  return addNews({ ...state, career: { ...state.career, role: 'opposition' }, institutions: { ...state.institutions, government, administration, governmentPartner: government === 'birch' ? 'cinder' : 'birch', confidence: administration === 'majority' ? 65 : administration === 'tolerated-minority' ? 40 : 25 }, coalition: { partner: null, status: 'opozice', supportSeats: state.institutions.seats[0], reason: `${message} ${detail}` }, activeConcession: 'none' }, `${message} ${detail}`, 'career');
}
function election(state: MandateState): MandateState {
  const votes = electorate(state); let draws = 0;
  const result = runElection({ electionId: `fictional-election-${state.term}`, date: state.date, rule: { ruleId: 'fictional-mandate-v2', validFrom: state.startDate, seatsToAllocate: 100, allocation: 'largest-remainder', voteThreshold: 0, status: 'simulation' }, candidates: [{ candidateId: 'player', label: 'Aurora', votes: votes[0] }, { candidateId: 'birch', label: 'Bříza', votes: votes[1] }, { candidateId: 'cinder', label: 'Jiskra', votes: votes[2] }], rng: { nextInt: (max) => random(state.seed, 503 + state.term, draws++) % max } });
  const seats = ['player', 'birch', 'cinder'].map((id) => result.results.find((r) => r.candidateId === id)!.seats) as unknown as MandateTriple;
  const credible = state.career.reputation >= 35 && state.case.stage !== 'convicted' && (state.career.role === 'opposition' || state.society.trust >= 35);
  const hasOffer = seats[0] >= 51 || credible && seats[0] >= Math.max(seats[1], seats[2]) && seats[0] + Math.max(seats[1], seats[2]) >= 51;
  const winner = hasOffer ? 'player' : 'defeat';
  const reason = hasOffer ? 'Aurora získala pověření jednat o vládě: má samostatnou většinu nebo první místo a přijatelného partnera. V kariéře musí dohodu ještě uzavřít.' : 'Aurora nezískala přijatelné pověření k většinové vládě. V kariéře může působit v opozici a usilovat o návrat.';
  let next: MandateState = { ...state, institutions: { ...state.institutions, seats }, election: { votes, seats, winner, reason }, career: { ...state.career, termsServed: state.career.termsServed + (state.career.role === 'government' ? 1 : 0), electionsWon: state.career.electionsWon + (winner === 'player' ? 1 : 0), resources: clamp(state.career.resources + 25, 0, 100) } };
  next = updateScore(next);
  next = addNews({ ...next, history: [...state.history, { term: state.term, date: state.date, playerSeats: seats[0], role: state.career.role, score: next.career.score, summary: reason }] }, `Volby: Aurora ${seats[0]}, Bříza ${seats[1]}, Jiskra ${seats[2]} mandátů. ${reason}`, 'election');
  if (state.mode === 'mandate') return finish(next, winner === 'player' ? 'victory' : 'defeat', reason);
  if (state.mode === 'crisis') { const stable = next.economy.inflationBps <= 600 && next.society.trust >= 55 && next.regions.every((r) => r.services >= 50) && next.economy.balance >= -100; return finish(next, stable ? 'victory' : 'defeat', stable ? 'Ceny, dostupnost služeb, důvěra a rozpočtové saldo splnily všechny cíle krizového mandátu.' : 'Krizový mandát skončil. Jeden nebo více zveřejněných stabilizačních cílů se nepodařilo splnit.'); }
  if (state.round === state.totalRounds) return finish(next, state.mode === 'sandbox' ? 'completed' : next.career.electionsWon >= 2 && next.career.reputation >= 65 ? 'victory' : 'defeat', `Tři volební období dokončena. Vyhrané volby: ${next.career.electionsWon}; reputace ${next.career.reputation} %. Dluh, služby a historie zůstávají součástí hodnocení.`);
  return at(next, 'formation');
}

export function normalizeMandateAction(input: unknown): MandateAction | undefined {
  try { const value = cloneData(input); exact(value, ['type', 'intent', 'choice']); const a = value as Record<string, unknown>; if (a.type !== 'campaign-action' || !isMandateChoice(a.intent, a.choice)) return undefined; return frozen(a as unknown as MandateAction); } catch { return undefined; }
}
export function applyMandateAction(state: MandateState, input: unknown): { readonly accepted: boolean; readonly state: MandateState; readonly errors: readonly string[]; readonly events: readonly MandateEvent[] } {
  const reject = (message: string) => ({ accepted: false, state, errors: Object.freeze([message]), events: Object.freeze([]) });
  const action = normalizeMandateAction(input);
  if (action === undefined) return reject('Neplatný příkaz dlouhé hry.');
  if (!availableActions(state).some((a) => a.intent === action.intent && a.choice === action.choice)) return reject('Tato akce nyní není dostupná.');
  let next = state;
  switch (action.intent) {
    case 'start': return reject('Hra již byla zahájena.');
    case 'budget': next = at(addNews({ ...state, pendingBudget: action.choice as MandateBudgetStance, budgetAttempts: state.budgetAttempts + 1 }, 'Vláda předložila rozpočet. Poslanci rozhodnou samostatně; horní komora o rozpočtu nehlasuje.', 'budget'), 'budget-vote'); break;
    case 'allocate': {
      next = { ...state, allocation: action.choice as MandateState['allocation'] }; const shares = allocationShares(next);
      next = at({ ...next, regions: next.regions.map((r, i) => ({ ...r, allocationBps: shares[i] })) }, 'policy'); break;
    }
    case 'policy': {
      next = { ...state, policy: POLICY[action.choice as MandatePolicy], institutions: { ...state.institutions, senate: action.choice === 'maintain' ? 'skipped' : 'pending', president: 'pending', court: 'none', revision: 'original' } };
      next = action.choice === 'maintain' ? beginImplementation(addNews(next, 'Platné politiky zůstávají. Nový zákon ani další ústupek se nepřidává.')) : at(next, 'amendment'); break;
    }
    case 'amend': next = at({ ...state, institutions: { ...state.institutions, revision: action.choice === 'balanced' ? 'balanced' : 'original' } }, 'negotiation'); break;
    case 'negotiate': {
      const [party, concession] = action.choice.split(':');
      const aligned = party === 'birch' ? ['investment', 'education'].includes(state.policy!.id) : ['stability', 'relief', 'security'].includes(state.policy!.id);
      const agreed = party !== 'none' && (aligned || concession !== 'none') && state.career.reputation >= 25 && state.case.stage !== 'convicted';
      const partner = party === 'birch' ? 'Bříza' : party === 'cinder' ? 'Jiskra' : null;
      const supportSeats = state.institutions.seats[0] + (agreed ? state.institutions.seats[party === 'birch' ? 1 : 2] : 0);
      const reason = agreed ? `${partner} souhlasí s návrhem${concession === 'services' ? ' pod podmínkou garance služeb' : concession === 'tax-relief' ? ' pod podmínkou daňové úlevy' : ' díky programové shodě'}. Dohoda má ${supportSeats} mandátů; jednotlivci mohou hlasovat odlišně.` : `${partner ?? 'Opozice'} dohodu nepotvrdila. Rozhodnou jednotliví poslanci podle programu a důvěryhodnosti.`;
      next = at(addNews({ ...state, coalition: { partner, status: agreed ? 'dohoda' : partner === null ? 'bez partnera' : 'odmítnuto', supportSeats, reason }, concession: agreed ? concession as MandateState['concession'] : 'none' }, reason, 'coalition'), 'chamber'); break;
    }
    case 'vote': {
      const budget = state.stage === 'budget-vote'; const result = vote(state, budget ? 'budget' : 'law', state.institutions.revision === 'balanced');
      next = addNews(tally(state, result), `${budget ? 'Rozpočet' : 'Zákon'}: ${result.tally.yes} pro, ${result.tally.no} proti, ${result.tally.abstain} se zdrželo. Potřeba ${result.requiredYes} hlasů.`, 'parliament');
      if (budget) {
        if (!result.passed) next = finishBudget(next, false);
        else if (state.pendingBudget === 'growth' && (state.economy.debtToGdpBps > 3000 || random(state.seed, 607, state.round) % 100 < 30)) next = at(addNews({ ...next, institutions: { ...next.institutions, president: 'vetoed', senate: 'skipped' } }, 'Prezident vrátil rozvojový rozpočet pro obavy z financování. Horní komora se rozpočtové procedury neúčastní.', 'budget'), 'budget-return');
        else next = finishBudget({ ...next, institutions: { ...next.institutions, senate: 'skipped' } }, true);
      } else next = result.passed ? afterChamber(next) : failLaw(next, 'Návrh nezískal většinu. Žádné nové účinky ani závazky se neprovedou.');
      break;
    }
    case 'institution': {
      if (state.stage === 'court') {
        const unconstitutional = state.policy?.id === 'security' && state.levels.security === 2 && state.institutions.revision === 'original';
        next = { ...state, institutions: { ...state.institutions, court: unconstitutional ? 'struck' : 'upheld' } };
        next = unconstitutional ? failLaw(next, 'Nezávislý soud zrušil nepřiměřené omezení práv. Bezpečnostní stupeň se nezvýší; přehlasování soudního nálezu není dovoleno.') : enact(next);
        break;
      }
      if (action.choice === 'withdraw') { next = state.stage === 'budget-return' ? finishBudget(state, false) : failLaw(state, 'Vláda stáhla návrh. Tento měsíc bez nového zákona.'); break; }
      const moderated = action.choice === 'accept';
      next = { ...state, institutions: { ...state.institutions, revision: moderated ? 'balanced' : state.institutions.revision }, ...(state.stage === 'budget-return' && moderated ? { pendingBudget: 'balanced' as const } : {}) };
      const result = vote(next, state.stage === 'budget-return' ? 'budget' : 'override', moderated);
      next = addNews(tally(next, result), `Opakované hlasování: ${result.tally.yes} pro, ${result.tally.no} proti, ${result.tally.abstain} se zdrželo. ${result.passed ? 'Většina dosažena.' : 'Většina nedosažena.'}`, 'parliament');
      if (state.stage === 'budget-return') next = finishBudget({ ...next, institutions: { ...next.institutions, president: moderated ? 'signed' : 'overridden' } }, result.passed);
      else if (!result.passed) next = failLaw(next, 'Vrácený návrh nezískal potřebnou většinu a končí.');
      else if (state.stage === 'senate') next = afterSenate({ ...next, institutions: { ...next.institutions, senate: moderated ? 'approved' : 'overridden' } });
      else next = afterPresident({ ...next, institutions: { ...next.institutions, president: moderated ? 'signed' : 'overridden' } });
      break;
    }
    case 'respond-event': next = respondEvent(state, action.choice); break;
    case 'advance': {
      const target = action.choice === 'month' ? state.settlementOn : plusDays(state.date, action.choice === 'week' ? 7 : 1);
      const end = target > state.settlementOn ? state.settlementOn : target;
      while (next.date < end) { next = { ...next, date: plusDays(next.date, 1), dayIndex: next.dayIndex + 1 }; if (!next.implemented && next.legislation.status === 'passed' && next.date >= next.legislation.effectiveOn!) next = implement(next); }
      if (next.date === state.settlementOn) next = settle(next);
      break;
    }
    case 'communicate': {
      const channel = action.choice as MandateProjection['media']['channel'];
      const credibility = channel === 'facts' ? 90 : channel === 'local' ? 85 : channel === 'broadcast' ? 70 : 35;
      const reachBps = channel === 'facts' ? 4200 : channel === 'local' ? 2500 : channel === 'broadcast' ? 8000 : 9000;
      const trust = channel === 'facts' ? state.case.stage === 'convicted' ? 0 : 2 : channel === 'local' ? 1 : channel === 'broadcast' ? state.career.reputation >= 60 ? 2 : 0 : -2;
      next = changeSociety(state, trust, 0, channel === 'campaign' ? 1 : 0);
      next = { ...next, communicated: true, media: { channel, credibility, reachBps, explanation: channel === 'facts' ? 'Veřejné podklady mají vysokou důvěryhodnost. Nezávislý průzkum obsahuje měřicí šum.' : channel === 'local' ? 'Regionální kontakt má menší dosah a vyšší důvěryhodnost.' : channel === 'broadcast' ? 'Rozhlasová debata zasahuje široké publikum; důvěryhodnost vychází z reputace a výsledků.' : 'Placená propagace má velký dosah a nižší důvěryhodnost. Je hrazena stranickými zdroji.' }, campaignBoost: clamp(next.campaignBoost + (channel === 'campaign' ? 90 : channel === 'local' ? 40 : 20), 0, 1500), career: { ...next.career, resources: next.career.resources - (channel === 'campaign' ? 12 : 0) } };
      const actual = electorate(next); const noise = random(state.seed, 701, state.round) % 501 - 250;
      next = at(addNews({ ...next, poll: { publishedOn: next.date, shares: apportion([Math.max(1, actual[0] + noise), Math.max(1, actual[1] - noise), actual[2]], 10000), marginBps: 300 } }, `Zveřejněn průzkum s nejistotou ±3 procentní body. ${next.media.explanation}`, 'media'), 'campaign'); break;
    }
    case 'campaign': {
      const cost = action.choice === 'canvass' ? 10 : action.choice === 'debate' ? 8 : action.choice === 'research' ? 6 : -10;
      const boost = action.choice === 'canvass' ? 100 : action.choice === 'debate' ? state.career.reputation >= 55 && state.society.trust >= 40 ? 130 : -70 : 0;
      next = at({ ...state, campaignDone: true, campaignBoost: clamp(state.campaignBoost + boost, 0, 1500), career: { ...state.career, resources: clamp(state.career.resources - cost, 0, 100), reputation: clamp(state.career.reputation + (action.choice === 'research' ? 3 : action.choice === 'debate' && boost > 0 ? 1 : 0), 0, 100) } }, 'month-end'); break;
    }
    case 'opposition': {
      next = { ...state, oppositionStanding: clamp(state.oppositionStanding + (action.choice === 'campaign' ? 4 : action.choice === 'oversight' ? 3 : 1), 0, 100), campaignBoost: clamp(state.campaignBoost + (action.choice === 'campaign' ? 100 : 30), 0, 1500), career: { ...state.career, resources: state.career.resources - (action.choice === 'campaign' ? 8 : 0), reputation: clamp(state.career.reputation + (action.choice === 'compromise' ? 3 : action.choice === 'oversight' ? 2 : 0), 0, 100) } };
      if (action.choice === 'compromise') next = { ...next, fiscal: { ...next.fiscal, status: 'approved' }, institutions: { ...next.institutions, administration: next.institutions.administration === 'caretaker' ? 'tolerated-minority' : next.institutions.administration, confidence: clamp(next.institutions.confidence + 3, 0, 100) } };
      next = beginImplementation(addNews(next, action.choice === 'oversight' ? 'Opozice zveřejnila věcnou kontrolu rozpočtu; její reputace roste. Výsledek osobního vyšetřování tím určit nemůže.' : action.choice === 'compromise' ? 'Opozice podpořila základní rozpočet a stabilitu správy. Služby se zlepší jen podle skutečně zaplacených výdajů.' : 'Místní organizace budují volební alternativu ze stranických zdrojů.', 'opposition')); break;
    }
    case 'next': next = action.choice === 'retire' ? finish(state, 'retired', `Dobrovolný odchod po ${state.settledMonths} měsíčních uzávěrkách. Hodnocení zachycuje aktuální veřejné výsledky i politickou historii.`) : state.round % 12 === 0 ? at(state, 'election') : nextMonth(state); break;
    case 'election': next = election(state); break;
    case 'form-government': {
      const [party] = action.choice.split(':');
      const credible = state.career.reputation >= 35 && state.case.stage !== 'convicted' && (state.career.role === 'opposition' || state.society.trust >= 35);
      const partnerIndex = party === 'birch' ? 1 : 2;
      const formed = party === 'minority' ? state.institutions.seats[0] >= 51 : party !== 'opposition' && state.election!.winner === 'player' && credible && state.institutions.seats[0] + state.institutions.seats[partnerIndex] >= 51;
      if (formed) {
        const partner = party === 'minority' ? null : party as 'birch' | 'cinder'; const name = partner === 'birch' ? 'Bříza' : partner === 'cinder' ? 'Jiskra' : null;
        next = addNews({ ...state, career: { ...state.career, role: 'government' }, institutions: { ...state.institutions, government: 'player', administration: 'majority', governmentPartner: partner, confidence: 70 }, activeConcession: partner === 'birch' ? 'services' : partner === 'cinder' ? 'tax-relief' : 'none', oppositionStanding: Math.floor(state.oppositionStanding / 2), coalition: { partner: name, status: 'vládní dohoda', supportSeats: state.institutions.seats[0] + (partner === null ? 0 : state.institutions.seats[partner === 'birch' ? 1 : 2]), reason: 'Nová vláda získala většinu. Předchozí ekonomika, zákony, dluh a regiony pokračují.' } }, 'Vznikla nová vláda Aurory. Volební vítězství nevymazalo předchozí důsledky.', 'career');
      } else next = enterOpposition(state, party === 'opposition' ? 'Aurora zvolila práci v opozici.' : 'Nabídka nezískala důvěryhodnou většinu. Aurora přechází do opozice.', party === 'opposition');
      next = nextMonth(next); break;
    }
  }
  next = updateScore(next);
  return { accepted: true, state: frozen(orderData(next)), errors: Object.freeze([]), events: frozen([{ type: 'campaign-command', intent: action.intent, choice: action.choice, date: next.date }]) };
}

const PUBLIC_KEYS = ['schemaVersion', 'provenance', 'mode', 'date', 'dayIndex', 'phase', 'stage', 'round', 'totalRounds', 'term', 'monthInTerm', 'policy', 'coalition', 'legislation', 'economy', 'fiscal', 'bank', 'society', 'regions', 'institutions', 'career', 'levels', 'event', 'case', 'media', 'poll', 'election', 'history', 'ending', 'news'] as const;
const PRIVATE_KEYS = ['seed', 'startDate', 'startDayIndex', 'settlementOn', 'implemented', 'communicated', 'campaignDone', 'allocation', 'concession', 'activeConcession', 'pendingBudget', 'budgetAttempts', 'integrityRisk', 'concealedContracts', 'caseOpenedRound', 'caseLastAdvancedRound', 'eventCost', 'eventDemand', 'campaignBoost', 'oppositionStanding', 'settledMonths', 'cumulativeBalance', 'cumulativeBorrowing', 'lastDebtChange', 'cohorts'] as const;
function orderData<T>(value: T): T { if (Array.isArray(value)) return value.map(orderData) as T; if (value !== null && typeof value === 'object') return Object.fromEntries(Object.keys(value).sort().map((key) => [key, orderData((value as Record<string, unknown>)[key])])) as T; return value; }
/** Inspect descriptors and copy descriptor values. Never read input field values
 * through ordinary property access; accessor bodies are not evaluated. Portable
 * JS cannot suppress a hostile Proxy's own meta-object traps. */
function cloneData(input: unknown): unknown {
  let count = 0; const active = new Set<object>();
  const clone = (value: unknown, depth: number): unknown => {
    count += 1; if (count > 50000 || depth > 16) throw new Error('Mandate input limit');
    if (value === null || typeof value === 'boolean' || typeof value === 'string' && value.length <= 2500 || typeof value === 'number' && Number.isSafeInteger(value)) return value;
    if (typeof value !== 'object' || value === null || active.has(value)) throw new Error('Invalid mandate JSON');
    const array = Array.isArray(value); const proto = Object.getPrototypeOf(value);
    if (array ? proto !== Array.prototype : proto !== Object.prototype && proto !== null) throw new Error('Invalid mandate prototype');
    active.add(value);
    const descriptors = Object.getOwnPropertyDescriptors(value); const own = Reflect.ownKeys(descriptors);
    if (own.some((key) => typeof key !== 'string')) throw new Error('Invalid mandate symbol');
    let result: unknown;
    if (array) {
      const length = descriptors.length; if (!length || !('value' in length) || !Number.isInteger(length.value) || length.value < 0 || length.value > 5000 || own.length !== length.value + 1) throw new Error('Invalid mandate array');
      result = Array.from({ length: length.value as number }, (_, i) => { const d = descriptors[String(i)]; if (!d || !('value' in d) || !d.enumerable) throw new Error('Invalid mandate array slot'); return clone(d.value, depth + 1); });
    } else {
      result = Object.fromEntries((own as string[]).sort().map((key) => { const d = descriptors[key]; if (!d || !('value' in d) || !d.enumerable) throw new Error('Invalid mandate field'); return [key, clone(d.value, depth + 1)]; }));
    }
    active.delete(value); return result;
  };
  const result = clone(input, 0);
  // Platform clone rejects Proxies after ordinary accessors were excluded.
  // Return our descriptor snapshot rather than traversing source fields again.
  (globalThis as unknown as { structuredClone(value: unknown): unknown }).structuredClone(input);
  return result;
}
function exact(value: unknown, keys: readonly string[]): asserts value is Record<string, unknown> { if (typeof value !== 'object' || value === null || Array.isArray(value) || Object.keys(value).length !== keys.length || keys.some((key) => !Object.hasOwn(value, key))) throw new Error('Unexpected mandate fields'); }
function number(value: unknown, low = 0, high = 1000000000): asserts value is number { if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < low || value > high) throw new Error('Invalid mandate number'); }
function oneOf(value: unknown, values: readonly unknown[]): void { if (!values.includes(value)) throw new Error('Invalid mandate enum'); }
function textValue(value: unknown, max = 2000): void { if (typeof value !== 'string' || value.length > max || value.length === 0) throw new Error('Invalid mandate text'); }
function dateValue(value: unknown): asserts value is string { if (!isDate(value)) throw new Error('Invalid mandate date'); }
function list(value: unknown, max: number, each: (item: unknown) => void): asserts value is unknown[] { if (!Array.isArray(value) || value.length > max) throw new Error('Invalid mandate list'); value.forEach(each); }
function triple(value: unknown, sum: number): asserts value is MandateTriple { if (!Array.isArray(value) || value.length !== 3) throw new Error('Invalid mandate triple'); value.forEach((n) => number(n, 0, sum)); if (value.reduce((a, b) => a + b, 0) !== sum) throw new Error('Unconserved mandate triple'); }
function shape(value: unknown, template: Record<string, unknown>): asserts value is Record<string, unknown> { exact(value, Object.keys(template)); for (const [key, sample] of Object.entries(template)) { const item = value[key]; if (typeof sample === 'number') number(item, sample < 0 ? -1000000000 : 0); else if (typeof sample === 'string') textValue(item); else if (typeof sample === 'boolean') oneOf(item, [true, false]); } }
function publicShape(input: Record<string, unknown>): void {
  const s = input;
  oneOf(s.schemaVersion, [2]); oneOf(s.provenance, ['simulated']); oneOf(s.mode, CHOICES.start); dateValue(s.date); const currentDate = s.date; number(s.dayIndex, 0, Number.MAX_SAFE_INTEGER); oneOf(s.stage, STAGES);
  if (s.phase !== phaseFor(s.stage as MandateStage)) throw new Error('Mismatched mandate phase');
  number(s.round, 1, 36); number(s.totalRounds, 12, 36); number(s.term, 1, 3); number(s.monthInTerm, 1, 12);
  if (s.totalRounds !== (s.mode === 'career' || s.mode === 'sandbox' ? 36 : 12) || s.round > s.totalRounds || s.term !== Math.ceil(s.round / 12) || s.monthInTerm !== (s.round - 1) % 12 + 1) throw new Error('Invalid mandate calendar');
  if (s.policy !== null) { shape(s.policy, { id: '', title: '', description: '' }); if (!Object.hasOwn(POLICY, s.policy.id as string) || JSON.stringify(orderData(s.policy)) !== JSON.stringify(orderData(POLICY[s.policy.id as MandatePolicy]))) throw new Error('Unknown policy'); }
  shape(s.coalition, { partner: null, status: '', supportSeats: 0, reason: '' }); oneOf(s.coalition.partner, [null, 'Bříza', 'Jiskra']); number(s.coalition.supportSeats, 0, 100); oneOf(s.coalition.status, ['vládní dohoda', 'dohoda', 'bez partnera', 'odmítnuto', 'opozice']);
  shape(s.legislation, { status: '', yes: 0, no: 0, abstain: 0, effectiveOn: null }); oneOf(s.legislation.status, ['idle', 'passed', 'failed']); number(s.legislation.yes, 0, 100); number(s.legislation.no, 0, 100); number(s.legislation.abstain, 0, 100);
  if (![0, 100].includes(s.legislation.yes + s.legislation.no + s.legislation.abstain)) throw new Error('Invalid law tally');
  if (s.legislation.status === 'passed') { dateValue(s.legislation.effectiveOn); if (s.legislation.yes < 51) throw new Error('Law passed without majority'); } else if (s.legislation.effectiveOn !== null) throw new Error('Rejected law has effect');
  s.economy = normalizeMandateEconomy(s.economy);
  shape(s.fiscal, { stance: '', status: '', year: 0, monthlyCeiling: 0, budget: null, accounts: null }); oneOf(s.fiscal.stance, CHOICES.budget); oneOf(s.fiscal.status, ['pending', 'approved', 'provisional']); number(s.fiscal.year, 1, 9999); number(s.fiscal.monthlyCeiling, 0, 2000);
  shape(s.fiscal.budget, { health: 0, education: 0, infrastructure: 0, security: 0, benefits: 0, taxRateBps: 0 }); for (const key of ['health', 'education', 'infrastructure', 'security', 'benefits']) number(s.fiscal.budget[key], 0, 400); number(s.fiscal.budget.taxRateBps, 0, 5000);
  if (s.fiscal.accounts !== null) s.fiscal.accounts = normalizeMandateAccounts(s.fiscal.accounts);
  if (s.bank !== null) s.bank = normalizeMandateBankReport(s.bank);
  shape(s.society, { trust: 0, services: 0, approval: 0 }); Object.values(s.society).forEach((n) => number(n, 0, 100));
  list(s.regions, 3, (r) => { shape(r, { id: '', name: '', population: 0, services: 0, prosperity: 0, allocationBps: 0, lastInvestment: 0 }); oneOf(r.id, ['north', 'capital', 'south']); number(r.population, 1, 1000000); number(r.services, 5, 100); number(r.prosperity, 5, 100); number(r.allocationBps, 0, 10000); number(r.lastInvestment, 0, 800); });
  const regions = s.regions as unknown as MandateProjection['regions'];
  if (regions.length !== 3 || regions.map((r) => r.id).join(',') !== 'north,capital,south' || regions.map((r) => r.population).join(',') !== '400000,350000,250000' || regions.map((r) => r.name).join(',') !== 'Severní kraj,Městský kraj,Jižní kraj' || regions.reduce((a, r) => a + r.allocationBps, 0) !== 10000) throw new Error('Invalid regions');
  shape(s.institutions, { seats: null, government: '', administration: '', governmentPartner: null, confidence: 0, senate: '', president: '', court: '', revision: '' }); triple(s.institutions.seats, 100); oneOf(s.institutions.government, ['player', 'birch', 'cinder']); oneOf(s.institutions.administration, ['majority', 'tolerated-minority', 'caretaker']); oneOf(s.institutions.governmentPartner, [null, 'birch', 'cinder']); number(s.institutions.confidence, 0, 100); oneOf(s.institutions.senate, ['pending', 'approved', 'returned', 'overridden', 'skipped']); oneOf(s.institutions.president, ['pending', 'signed', 'vetoed', 'overridden']); oneOf(s.institutions.court, ['none', 'pending', 'upheld', 'struck']); oneOf(s.institutions.revision, ['original', 'balanced']);
  shape(s.career, { role: '', termsServed: 0, electionsWon: 0, reputation: 0, resources: 0, score: 0 }); oneOf(s.career.role, ['government', 'opposition']); number(s.career.termsServed, 0, 3); number(s.career.electionsWon, 0, 3); number(s.career.reputation, 0, 100); number(s.career.resources, 0, 100); number(s.career.score, 0, 1000);
  if ((s.career.role === 'government') !== (s.institutions.government === 'player')) throw new Error('Invalid government role');
  if (!['election', 'complete'].includes(s.phase as string)) {
    const seats = s.institutions.seats;
    const support = s.institutions.government === 'player' ? seats[0] + (s.institutions.governmentPartner === null ? 0 : seats[s.institutions.governmentPartner === 'birch' ? 1 : 2]) : seats[1] + seats[2];
    if ((s.institutions.administration === 'majority') !== (support >= 51) || s.career.role === 'government' && s.institutions.administration !== 'majority') throw new Error('Administration lacks claimed majority');
  }
  shape(s.levels, { investment: 0, stability: 0, relief: 0, education: 0, security: 0 }); Object.values(s.levels).forEach((n) => number(n, 0, 3));
  if (s.event !== null) { shape(s.event, { id: '', title: '', description: '', kind: '', severity: 0, cost: 0, resolved: true, response: null }); oneOf(s.event.kind, ['flood', 'energy', 'protest', 'procurement', 'export', 'health']); number(s.event.severity, 1, 5); number(s.event.cost, 0, 100); oneOf(s.event.response, [null, 'Otevřená náprava', 'Cílené řešení', 'Utajeno a odloženo']); if (s.event.resolved !== (s.event.response !== null) || s.event.id !== `event-${s.round}-${s.event.kind}`) throw new Error('Invalid event response'); }
  shape(s.case, { stage: '', title: '', disclosedEvidence: null, explanation: '', penalty: 0 }); oneOf(s.case.stage, ['clear', 'article', 'investigation', 'trial', 'convicted', 'cleared']); number(s.case.penalty, 0, 120);
  list(s.case.disclosedEvidence, 8, (e) => { shape(e, { id: '', text: '', publishedOn: '' }); dateValue(e.publishedOn); if (e.publishedOn > currentDate) throw new Error('Future case evidence'); });
  if ((s.case.stage === 'clear') !== (s.case.disclosedEvidence.length === 0) || (s.case.stage === 'convicted') !== (s.case.penalty > 0)) throw new Error('Invalid case stage');
  shape(s.media, { channel: '', reachBps: 0, credibility: 0, explanation: '' }); oneOf(s.media.channel, ['none', 'facts', 'broadcast', 'local', 'campaign']); number(s.media.reachBps, 0, 10000); number(s.media.credibility, 0, 100);
  if (s.poll !== null) { shape(s.poll, { publishedOn: '', shares: null, marginBps: 0 }); dateValue(s.poll.publishedOn); triple(s.poll.shares, 10000); if (s.poll.marginBps !== 300 || s.poll.publishedOn > s.date) throw new Error('Invalid poll'); }
  if (s.election !== null) { shape(s.election, { votes: null, seats: null, winner: '', reason: '' }); triple(s.election.votes, 10000); triple(s.election.seats, 100); oneOf(s.election.winner, ['player', 'defeat']); if (JSON.stringify(s.election.seats) !== JSON.stringify(s.institutions.seats)) throw new Error('Election seats disagree'); }
  list(s.history, 3, (h) => { shape(h, { term: 0, date: '', playerSeats: 0, role: '', score: 0, summary: '' }); number(h.term, 1, 3); dateValue(h.date); number(h.playerSeats, 0, 100); number(h.score, 0, 1000); oneOf(h.role, ['government', 'opposition']); if (h.date > currentDate) throw new Error('Future history'); });
  const history = s.history as unknown as MandateProjection['history'];
  if (history.some((h, i) => h.term !== i + 1 || i > 0 && h.date <= history[i - 1].date) || (history.length === 0) !== (s.election === null) || history.length > 0 && history[history.length - 1].playerSeats !== (s.election as unknown as NonNullable<MandateProjection['election']>).seats[0]) throw new Error('Invalid election history');
  if (s.ending !== null) { shape(s.ending, { result: '', title: '', reason: '', score: 0 }); oneOf(s.ending.result, ['victory', 'defeat', 'retired', 'completed']); if (s.ending.score !== s.career.score) throw new Error('Ending score mismatch'); }
  if ((s.stage === 'complete') !== (s.ending !== null) || s.career.score !== score(s as unknown as MandateState)) throw new Error('Invalid ending/score');
  list(s.news, 120, (n) => { shape(n, { text: '', date: '', kind: '' }); dateValue(n.date); if (n.date > currentDate) throw new Error('Future news'); });
  if (s.career.role === 'opposition' && s.event !== null && !s.event.resolved) throw new Error('Opposition cannot control government emergency spending');
  const stage = s.stage as MandateStage;
  if (['amendment', 'negotiation', 'chamber', 'senate', 'president', 'court'].includes(stage) && (s.policy === null || (s.policy as Record<string, unknown>).id === 'maintain')) throw new Error('Missing legislative proposal');
  if (stage === 'senate' && s.institutions.senate !== 'returned' || stage === 'president' && s.institutions.president !== 'vetoed' || stage === 'court' && s.institutions.court !== 'pending' || stage === 'budget-return' && s.institutions.president !== 'vetoed' || stage === 'formation' && (s.election === null || s.round % 12 !== 0 || s.round === s.totalRounds) || stage === 'election' && s.round % 12 !== 0 || stage === 'opposition' && s.career.role !== 'opposition') throw new Error('Invalid institutional stage');
  const lastMonth = s.phase === 'media' || s.phase === 'election' || s.phase === 'complete' ? s.round : s.round - 1;
  if ((s.fiscal.accounts === null) !== (lastMonth === 0) || (s.bank === null) !== (lastMonth === 0)) throw new Error('Missing fiscal report');
  if (s.fiscal.accounts !== null) {
    const a = s.fiscal.accounts as unknown as NonNullable<MandateProjection['fiscal']['accounts']>; const e = s.economy as MandateProjection['economy']; const b = s.bank as NonNullable<MandateProjection['bank']>;
    if (a.month !== lastMonth || a.governmentRevenue !== e.taxRevenue || a.governmentExpenditure !== e.spending || a.governmentBalance !== e.balance || a.disposableIncome !== e.disposableIncome || a.foreignCashChange !== -e.currentAccount || a.sectors.some((row) => row.closing !== e.sectorCash[row.sector]) || b.rateBps !== e.rateBps || b.nextMeetingDate <= s.date || b.meetingDate !== null && b.meetingDate > s.date) throw new Error('Fiscal report disagrees with economy');
  }
}
function projectionFrom(state: MandateState | MandateProjection): MandateProjection {
  const base = Object.fromEntries(PUBLIC_KEYS.map((key) => [key, state[key]]));
  return frozen(orderData({ ...base, goals: goals(state), actions: availableActions(state) })) as unknown as MandateProjection;
}
export function toMandateProjection(state: MandateState): MandateProjection { return projectionFrom(state); }
export function validateMandateProjection(input: unknown): MandateProjection | undefined {
  try {
    const s = cloneData(input); exact(s, [...PUBLIC_KEYS, 'goals', 'actions']); publicShape(s);
    const expected = projectionFrom(s as unknown as MandateProjection);
    if (JSON.stringify(orderData(s.goals)) !== JSON.stringify(expected.goals) || JSON.stringify(orderData(s.actions)) !== JSON.stringify(expected.actions)) return undefined;
    return expected;
  } catch { return undefined; }
}
export function normalizeMandateState(input: unknown): MandateState {
  const raw = cloneData(input); exact(raw, [...PUBLIC_KEYS, ...PRIVATE_KEYS]); publicShape(raw); const s = raw as unknown as MandateState & Record<string, unknown>;
  number(s.seed, 0, Number.MAX_SAFE_INTEGER); dateValue(s.startDate); number(s.startDayIndex, 0, Number.MAX_SAFE_INTEGER - 2000); dateValue(s.settlementOn);
  if (s.startDate > '9994-10-01' || s.date < s.startDate || s.dayIndex !== s.startDayIndex + days(s.startDate, s.date)) throw new Error('Invalid mandate origin');
  for (const key of ['implemented', 'communicated', 'campaignDone']) oneOf(s[key], [true, false]);
  oneOf(s.allocation, CHOICES.allocate); oneOf(s.concession, ['none', 'services', 'tax-relief']); oneOf(s.activeConcession, ['none', 'services', 'tax-relief']); oneOf(s.pendingBudget, [null, ...CHOICES.budget]); number(s.budgetAttempts, 0, 1);
  number(s.integrityRisk, 0, 100); number(s.concealedContracts, 0, 36); number(s.caseOpenedRound, 0, 36); number(s.caseLastAdvancedRound, 0, 36); number(s.eventCost, 0, 400); number(s.eventDemand, -300, 300); number(s.campaignBoost, 0, 1500); number(s.oppositionStanding, 0, 100); number(s.settledMonths, 0, 36); number(s.cumulativeBalance, -1000000000); number(s.cumulativeBorrowing, -1000000000); number(s.lastDebtChange, -1000000000);
  let expectedSettlement = s.startDate; for (let month = 0; month < s.round; month += 1) expectedSettlement = plusMonth(expectedSettlement);
  const afterSettlement = s.phase === 'media' || s.phase === 'election' || s.phase === 'complete';
  if (s.settlementOn !== expectedSettlement || s.settledMonths !== (afterSettlement ? s.round : s.round - 1) || afterSettlement && s.date !== s.settlementOn || !afterSettlement && s.date >= s.settlementOn) throw new Error('Invalid monthly settlement');
  if (s.implemented && (s.legislation.status !== 'passed' || s.date < s.legislation.effectiveOn!) || !s.implemented && s.legislation.status === 'passed' && s.date >= s.legislation.effectiveOn!) throw new Error('Invalid legislative effect');
  if ((s.stage === 'budget-vote' || s.stage === 'budget-return') !== (s.pendingBudget !== null) || s.campaignDone && !s.communicated || ['campaign', 'month-end', 'election', 'formation', 'complete'].includes(s.stage as string) && !s.communicated || ['month-end', 'election', 'formation', 'complete'].includes(s.stage as string) && !s.campaignDone) throw new Error('Invalid monthly action stage');
  if (s.economy.treasury !== 120 + s.cumulativeBalance + s.cumulativeBorrowing || s.economy.publicDebt !== (s.mode === 'crisis' ? 9000 : 6000) + s.cumulativeBorrowing) throw new Error('Invalid cumulative fiscal ledger');
  if (s.fiscal.accounts !== null && s.lastDebtChange !== s.fiscal.accounts.borrowing - s.fiscal.accounts.debtRepayment || s.fiscal.accounts === null && (s.lastDebtChange !== 0 || s.cumulativeBalance !== 0 || s.cumulativeBorrowing !== 0)) throw new Error('Invalid debt flow');
  if (s.caseOpenedRound > s.round || s.caseLastAdvancedRound > s.round || s.case.stage !== 'clear' && s.concealedContracts === 0) throw new Error('Invalid integrity evidence');
  list(s.cohorts, 1000, (c) => shape(c, { weight: 0, loyalty: -1, split: 0, region: 0, income: 0 }));
  if (JSON.stringify(orderData(s.cohorts)) !== JSON.stringify(orderData(cohorts(s.seed)))) throw new Error('Invalid synthetic cohorts');
  return frozen(orderData(s)) as unknown as MandateState;
}
