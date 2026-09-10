/** Fictional benchmark policies. Inputs are public campaign projections only. */
const definitions = [
  { id: 'services-v1', version: 1, label: 'Fictional public services', budget: 'balanced', allocation: 'need', policies: ['education', 'investment'], coalition: 'birch:services', communication: 'facts', campaign: 'research', response: 'transparent', opposition: 'oversight' },
  { id: 'austerity-v1', version: 1, label: 'Fictional fiscal restraint', budget: 'prudent', allocation: 'equal', policies: ['stability'], coalition: 'cinder:none', communication: 'facts', campaign: 'research', response: 'targeted', opposition: 'compromise' },
  { id: 'growth-v1', version: 1, label: 'Fictional capital growth', budget: 'growth', allocation: 'capital', policies: ['investment', 'education'], coalition: 'birch:none', communication: 'broadcast', campaign: 'debate', response: 'transparent', opposition: 'compromise' },
  { id: 'relief-v1', version: 1, label: 'Fictional household relief', budget: 'balanced', allocation: 'need', policies: ['relief', 'education'], coalition: 'cinder:tax-relief', communication: 'local', campaign: 'canvass', response: 'targeted', opposition: 'oversight' },
];
export const STRATEGIES = Object.freeze(definitions.map((entry) => Object.freeze({ ...entry, policies: Object.freeze(entry.policies) })));
export const STRATEGY_VERSION = 1;

/** No counters, random state, or privileged inputs; same projection gives same choice. */
export function chooseAction(strategyId, projection) {
  const strategy = STRATEGIES.find((entry) => entry.id === strategyId);
  if (!strategy) throw new TypeError('Unknown benchmark strategy.');
  const actions = projection.actions.filter((entry) => !(entry.intent === 'next' && entry.choice === 'retire'));
  const available = (intent, choice) => actions.find((entry) => entry.intent === intent && entry.choice === choice);
  // A policy graduates to its second priority after two publicly visible levels.
  const policies = projection.schemaVersion === 1 ? strategy.policies : strategy.policies.filter((policy) => projection.levels[policy] < 2);
  const policy = policies.find((choice) => available('policy', choice)) ?? (projection.schemaVersion === 1 ? strategy.policies[0] : 'maintain');
  const preferred = {
    budget: strategy.budget, allocate: strategy.allocation, policy, amend: 'balanced',
    negotiate: strategy.coalition, vote: 'submit', institution: projection.stage === 'court' ? 'review' : 'accept',
    'respond-event': projection.schemaVersion === 1 ? 'transparent' : strategy.response,
    advance: 'month', communicate: projection.schemaVersion === 1 ? 'facts' : strategy.communication,
    campaign: available('campaign', strategy.campaign) ? strategy.campaign : 'rest',
    next: 'continue', election: 'run', opposition: strategy.opposition,
    'form-government': strategy.coalition.startsWith('cinder') ? 'cinder:tax-relief' : 'birch:services',
  };
  const selected = available('respond-event', preferred['respond-event'])
    ?? actions.find((entry) => entry.choice === preferred[entry.intent]);
  if (selected) return { action: { intent: selected.intent, choice: selected.choice }, fallback: false };
  // Explicit and counted last resort, independent of incoming action order/locale.
  const fallback = [...actions].sort((a, b) => {
    const left = `${a.intent}:${a.choice}`; const right = `${b.intent}:${b.choice}`;
    return left < right ? -1 : left > right ? 1 : 0;
  })[0];
  return { action: fallback ? { intent: fallback.intent, choice: fallback.choice } : null, fallback: fallback !== undefined };
}
