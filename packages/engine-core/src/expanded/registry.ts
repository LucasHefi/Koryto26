/** Built-in foundation profiles. These are not a released save revision. */
export const EXPANDED_ENGINE_VERSION = 'expanded-3.0.0' as const;
export const EXPANDED_RULES_ID = 'fictional-republic-3.0.0' as const;
export type ExpandedMode = 'mandate' | 'crisis' | 'career' | 'sandbox';
export type ExpandedScenarioId = `fictional-expanded-3.0.0-${ExpandedMode}`;
export type ExpandedContentHash = `sha256:${string}`;

function freeze<T>(value: T): T {
  if (value !== null && typeof value === 'object') {
    for (const child of Object.values(value)) freeze(child);
    Object.freeze(value);
  }
  return value;
}

const chooseOptions = {
  budget: ['balanced', 'prudent', 'growth'], allocate: ['equal', 'need', 'capital'],
  policy: ['investment', 'stability', 'relief', 'education', 'security', 'maintain'],
  amend: ['balanced', 'retain'],
  negotiate: ['birch:none', 'birch:services', 'cinder:none', 'cinder:tax-relief', 'none:none'],
  vote: ['submit'], institution: ['accept', 'override', 'withdraw', 'review'],
  advance: ['day', 'week', 'month'], 'respond-event': ['transparent', 'targeted', 'conceal'],
  communicate: ['facts', 'broadcast', 'local', 'campaign'],
  campaign: ['canvass', 'debate', 'research', 'rest'], opposition: ['oversight', 'compromise', 'campaign'],
  next: ['continue', 'retire'], election: ['run'],
  'form-government': ['birch:services', 'cinder:tax-relief', 'minority', 'opposition'],
} as const;

/** Explanation data is part of this still-unreleased profile, never caller text. */
export const EXPANDED_EXPLANATION_REGISTRY = freeze({
  schemaVersion: 1,
  limits: { causesPerOperation: 8, causes: 120, pendingEffects: 16, monthlyHistory: 60, breakdown: 8, references: 8, forecastsPerChoice: 6 },
  kinds: ['budget-approved', 'law-enacted', 'law-effective', 'crisis-response', 'payment', 'metric-change', 'effect-cancelled'],
  metrics: { treasury: 'money', 'public-debt': 'money', revenue: 'money', spending: 'money', balance: 'money', services: 'bps', approval: 'bps', none: 'none' },
  semantics: {
    payment: 'Actual current-period ledger flows; views overlap and must not be added together.',
    metricChange: 'Closing minus opening observed stock or indicator; services and approval use integer percent times 100.',
    plannedSpending: 'Requested response cost; no cash has been paid.',
    cancellation: 'Withdrawal or rejection of a proposed, not yet effective change; existing laws and past cash remain unchanged.',
    sharedEmergency: 'Complete emergency-purchases ledger group, including any court remedy; no attribution of the whole group to one crisis.',
    budgetOrigin: 'Scenario start is an initial framework. With actor:birch/cinder, approved records the observed budget of the current administration, not a separately simulated parliamentary vote.',
    forecast: 'Cash cost of the selected crisis response at the next settlement, conditional on no additional emergency or legal costs; not total government spending.',
  },
  publicEntityIds: ['policy:budget', 'policy:investment', 'policy:stability', 'policy:relief', 'policy:education', 'policy:security', 'policy:maintain', 'chain:crisis', 'chain:public-case', 'actor:player', 'actor:birch', 'actor:cinder', 'region:capital', 'region:industrial', 'region:upland'],
  components: [
    { componentId: 'commitment:income-tax', labelKey: 'expanded.incomeTax', label: 'Skutečně vybraná daň domácností' },
    { componentId: 'commitment:profit-tax', labelKey: 'expanded.profitTax', label: 'Skutečně vybraná daň firem' },
    { componentId: 'commitment:debt-interest', labelKey: 'expanded.debtInterest', label: 'Zaplacené úroky veřejného dluhu' },
    { componentId: 'commitment:benefits', labelKey: 'expanded.benefits', label: 'Zaplacené sociální dávky' },
    { componentId: 'commitment:health', labelKey: 'expanded.health', label: 'Zaplacené zdravotní služby' },
    { componentId: 'commitment:education', labelKey: 'expanded.education', label: 'Zaplacené vzdělávání' },
    { componentId: 'commitment:public-investment', labelKey: 'expanded.publicInvestment', label: 'Zaplacené veřejné investice' },
    { componentId: 'commitment:security', labelKey: 'expanded.security', label: 'Zaplacená bezpečnost' },
    { componentId: 'commitment:emergency-purchases', labelKey: 'expanded.sharedEmergency', label: 'Společné krizové výdaje a soudní náprava' },
    { componentId: 'commitment:revenue', labelKey: 'expanded.allRevenue', label: 'Úplná skupina obou daňových příjmů' },
    { componentId: 'commitment:spending', labelKey: 'expanded.allSpending', label: 'Úplná skupina sedmi veřejných výdajových toků' },
    { componentId: 'commitment:borrowing', labelKey: 'expanded.borrowing', label: 'Skutečně přijaté dluhové financování' },
    { componentId: 'commitment:repayment', labelKey: 'expanded.repayment', label: 'Skutečně splacená jistina dluhu' },
    { componentId: 'commitment:services-change', labelKey: 'expanded.servicesChange', label: 'Pozorovaná změna souhrnné dostupnosti služeb' },
    { componentId: 'commitment:approval-change', labelKey: 'expanded.approvalChange', label: 'Pozorovaná změna souhrnné podpory' },
    { componentId: 'commitment:requested-response', labelKey: 'expanded.requestedResponse', label: 'Přislíbená náprava; dosud nejde o hotovostní výdaj' },
  ],
  assumptions: [
    { id: 'assumption:next-settlement', label: 'Horizont jedné příští měsíční uzávěrky' },
    { id: 'assumption:response-cost-only', label: 'Pouze náklad zvolené krizové odpovědi, nikoli celkové vládní výdaje' },
    { id: 'assumption:funding-not-guaranteed', label: 'Skutečně dostupné financování může pokrýt nulu až celý přislíbený náklad' },
    { id: 'assumption:no-additional-emergency', label: 'Scénář nepřidává další krizové výdaje ani soudní nápravu' },
  ],
} as const);

/** Hash input: recursively ASCII-sorted object keys, array order retained, compact JSON. */
export const EXPANDED_RULE_PACK = freeze({
  contentHash: 'sha256:a2d345bb255a0bbdedc9faade5ef48f8626b9f8e4fa340e65d6aeaf5e82fbef3' as ExpandedContentHash,
  content: {
    schemaVersion: 1, engineVersion: EXPANDED_ENGINE_VERSION, rulesId: EXPANDED_RULES_ID,
    campaignSchemaVersion: 3, provenance: 'simulated', status: 'foundation',
    mechanics: {
      kind: 'pinned-mandate-2', entryPoint: 'packages/engine-core/src/mandate.ts',
      sourceClosureHash: 'sha256:8f52b0124acfd7682908fd2d59d689643b2fcf73fa7292891c4179ec7083cd51',
      sourceClosureFormat: 'path-sorted-array-of-path-and-sha256-json',
    },
    origin: { minimumDate: '0001-01-01', maximumDate: '9994-10-01', minimumSeed: 0, maximumSeed: Number.MAX_SAFE_INTEGER },
    operations: { first: 1, idPrefix: 'op:', minimumDigits: 4, acceptedOnly: true },
    chooseOptions,
    explanations: EXPANDED_EXPLANATION_REGISTRY,
  },
} as const);

export interface ExpandedIdentity {
  readonly campaignSchemaVersion: 3;
  readonly engineVersion: typeof EXPANDED_ENGINE_VERSION;
  readonly rulePackVersion: typeof EXPANDED_RULES_ID;
  readonly rulePackHash: ExpandedContentHash;
  readonly scenarioPackId: ExpandedScenarioId;
  readonly scenarioPackHash: ExpandedContentHash;
}

function scenario(mode: ExpandedMode, months: 12 | 36, crisis: boolean, hash: ExpandedContentHash) {
  return freeze({ contentHash: hash, content: {
    schemaVersion: 1, scenarioId: `fictional-expanded-3.0.0-${mode}` as ExpandedScenarioId,
    rulesId: EXPANDED_RULES_ID, rulePackHash: EXPANDED_RULE_PACK.contentHash,
    provenance: 'simulated', mode, totalMonths: months,
    initialization: { mechanicsMode: mode, crisis, initialDayIndex: 0 },
  } as const });
}

export const EXPANDED_SCENARIO_PACKS = freeze([
  scenario('mandate', 12, false, 'sha256:25230537b7a1b28567c7037f19e6b589dd0715510643c7a266145fa7416e9a6a'),
  scenario('crisis', 12, true, 'sha256:5730108189b56f507ce10b000c6ec5c4eccbfd0d82422bdc0f02332420616431'),
  scenario('career', 36, false, 'sha256:363937dd09573b15cc286519773b895ca4da14f494155657dfbb633cb74fd12a'),
  scenario('sandbox', 36, false, 'sha256:81a56763fea7e77b799957eec3b6e3ba0ebdcda3a3af105e4ec87d773030ebfa'),
] as const);

export const EXPANDED_PROFILES = freeze(EXPANDED_SCENARIO_PACKS.map((scenarioPack) => ({
  identity: {
    campaignSchemaVersion: 3, engineVersion: EXPANDED_ENGINE_VERSION,
    rulePackVersion: EXPANDED_RULES_ID, rulePackHash: EXPANDED_RULE_PACK.contentHash,
    scenarioPackId: scenarioPack.content.scenarioId, scenarioPackHash: scenarioPack.contentHash,
  } as const,
  rulePack: EXPANDED_RULE_PACK, scenarioPack,
})));
export type ExpandedProfile = typeof EXPANDED_PROFILES[number];

// Internal descriptor reader: only use with a fixed, small list of expected keys.
// Proxy traps themselves cannot be made side-effect-free by descriptor inspection.
export function exactExpandedRecord(input: unknown, keys: readonly string[]): Record<string, unknown> | undefined {
  if (input === null || typeof input !== 'object' || Array.isArray(input)) return undefined;
  const prototype = Object.getPrototypeOf(input);
  if (prototype !== Object.prototype && prototype !== null) return undefined;
  const actual = Reflect.ownKeys(input);
  if (actual.length !== keys.length || actual.some((key) => typeof key !== 'string' || !keys.includes(key))) return undefined;
  const result: Record<string, unknown> = {};
  for (const key of keys) {
    const field = Object.getOwnPropertyDescriptor(input, key);
    if (field === undefined || !field.enumerable || !('value' in field)) return undefined;
    result[key] = field.value;
  }
  return result;
}

// Capture the platform-neutral structured-clone boundary before later caller overrides.
// Invoke only after the original input has passed the exact bounded data shape.
const nativeClone = (globalThis as unknown as { structuredClone?: (value: unknown) => unknown }).structuredClone;
export function checkExpandedClone(input: unknown): boolean {
  if (nativeClone === undefined) return false;
  try { nativeClone(input); return true; } catch { return false; }
}

/** Full identity only; no partial lookup, coercion, or latest-profile fallback. */
export function resolveExpandedProfile(input: unknown): ExpandedProfile | undefined {
  try {
    const fields = exactExpandedRecord(input, ['campaignSchemaVersion', 'engineVersion', 'rulePackVersion', 'rulePackHash', 'scenarioPackId', 'scenarioPackHash']);
    if (fields === undefined) return undefined;
    const profile = EXPANDED_PROFILES.find(({ identity }) => Object.entries(identity).every(([key, value]) => fields[key] === value));
    return profile !== undefined && checkExpandedClone(input) ? profile : undefined;
  } catch { return undefined; }
}
