import { normalizeExpandedAction } from './command.ts';
import { EXPANDED_EXPLANATION_REGISTRY as REGISTRY, exactExpandedRecord } from './registry.ts';
import { expandedCalendarDate, expandedDenseArray, expandedKnownPublicId, expandedOrdinal, freezeExpandedData, type ExpandedMetric, type ExpandedUnit } from './explanations.ts';
import { detachExpandedPublicData, validateExpandedProjection } from './public.ts';

interface ExpandedForecastBase {
  readonly schemaVersion: 1;
  readonly observedAt: string;
  readonly horizonMonths: number;
  readonly assumptionIds: readonly string[];
  readonly quality: 'scenario-estimate';
  readonly publicInputRefs: readonly string[];
  readonly metric: Exclude<ExpandedMetric, 'none'>;
  readonly unit: Exclude<ExpandedUnit, 'none'>;
  readonly provenance: 'simulated';
}
export type ExpandedForecast = ExpandedForecastBase & (
  { readonly status: 'estimated'; readonly expectedRange: { readonly min: number; readonly max: number } } |
  { readonly status: 'unavailable'; readonly reason: 'missing-public-input' | 'unsupported-horizon' | 'unsupported-choice' }
);

/** Validates the two exact public branches; never accepts a canonical input. */
export function validateExpandedForecast(input: unknown, projectionInput: unknown): ExpandedForecast | undefined {
  try {
    const projection = validateExpandedProjection(projectionInput), detached = detachExpandedPublicData(input);
    if (projection === undefined || detached === null || typeof detached !== 'object') return undefined;
    const status = Object.getOwnPropertyDescriptor(detached, 'status');
    if (status === undefined || !('value' in status) || !['estimated', 'unavailable'].includes(status.value)) return undefined;
    const raw = exactExpandedRecord(detached, ['schemaVersion', 'observedAt', 'horizonMonths', 'assumptionIds', 'quality', 'publicInputRefs', 'metric', 'unit', 'provenance', 'status', status.value === 'estimated' ? 'expectedRange' : 'reason']);
    if (raw === undefined || raw.schemaVersion !== 1 || raw.provenance !== 'simulated' || raw.quality !== 'scenario-estimate' || !expandedCalendarDate(raw.observedAt) || raw.observedAt !== projection.date || typeof raw.horizonMonths !== 'number' || !Number.isSafeInteger(raw.horizonMonths) || raw.horizonMonths < 1 || raw.horizonMonths > 12 || typeof raw.metric !== 'string' || raw.metric === 'none' || !Object.hasOwn(REGISTRY.metrics, raw.metric)) return undefined;
    const metric = raw.metric as Exclude<ExpandedMetric, 'none'>;
    if (raw.unit !== REGISTRY.metrics[metric]) return undefined;
    const assumptions = expandedDenseArray(raw.assumptionIds, 8), refs = expandedDenseArray(raw.publicInputRefs, 8);
    if (assumptions === undefined || refs === undefined || new Set(assumptions).size !== assumptions.length || new Set(refs).size !== refs.length || assumptions.some((id) => !REGISTRY.assumptions.some((entry) => entry.id === id)) || refs.some((id) => !expandedKnownPublicId(id, expandedOrdinal(projection.operationId, 'op')!))) return undefined;
    const base: ExpandedForecastBase = { schemaVersion: 1, observedAt: raw.observedAt, horizonMonths: raw.horizonMonths, assumptionIds: assumptions as string[], quality: 'scenario-estimate', publicInputRefs: refs as string[], metric, unit: REGISTRY.metrics[metric], provenance: 'simulated' };
    if (status.value === 'estimated') {
      const range = exactExpandedRecord(raw.expectedRange, ['min', 'max']);
      if (range === undefined || typeof range.min !== 'number' || typeof range.max !== 'number' || !Number.isSafeInteger(range.min) || !Number.isSafeInteger(range.max) || range.min > range.max) return undefined;
      return freezeExpandedData({ ...base, status: 'estimated', expectedRange: { min: range.min, max: range.max } });
    }
    if (!['missing-public-input', 'unsupported-horizon', 'unsupported-choice'].includes(raw.reason as string)) return undefined;
    return freezeExpandedData({ ...base, status: 'unavailable', reason: raw.reason as Extract<ExpandedForecast, { status: 'unavailable' }>['reason'] });
  } catch { return undefined; }
}

/** Pure conditional estimate of a publicly offered crisis response's cash cost. */
export function forecastExpandedChoice(projectionInput: unknown, commandInput: unknown, horizonMonths = 1): readonly ExpandedForecast[] | undefined {
  const projection = validateExpandedProjection(projectionInput), command = normalizeExpandedAction(commandInput);
  if (projection === undefined || command === undefined || command.rulesId !== projection.identity.rulePackVersion || !Number.isSafeInteger(horizonMonths) || horizonMonths < 1 || horizonMonths > 12) return undefined;
  const event = projection.simulation.event;
  const base: ExpandedForecastBase = { schemaVersion: 1, observedAt: projection.date, horizonMonths, assumptionIds: REGISTRY.assumptions.map((entry) => entry.id), quality: 'scenario-estimate', publicInputRefs: [projection.operationId, ...(event === null ? [] : ['chain:crisis'])], metric: 'spending', unit: 'money', provenance: 'simulated' };
  const unavailable = (reason: Extract<ExpandedForecast, { status: 'unavailable' }>['reason']): readonly ExpandedForecast[] => freezeExpandedData([{ ...base, status: 'unavailable', reason }]);
  if (horizonMonths !== 1) return unavailable('unsupported-horizon');
  if (command.action.kind !== 'choose' || command.action.intent !== 'respond-event') return unavailable('unsupported-choice');
  if (event === null) return unavailable('missing-public-input');
  const action = command.action;
  if (!projection.simulation.actions.some((entry) => entry.intent === action.intent && entry.choice === action.choice) || event.resolved) return unavailable('unsupported-choice');
  const requestedCost = action.choice === 'transparent' ? event.cost : action.choice === 'targeted' ? Math.ceil(event.cost / 2) : 0;
  return freezeExpandedData([{ ...base, status: 'estimated', expectedRange: { min: 0, max: requestedCost } }]);
}
