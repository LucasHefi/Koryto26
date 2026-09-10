import { applyMandateAction, createMandateState, normalizeMandateState, toMandateProjection, type MandateState } from '../mandate.ts';
import { normalizeExpandedAction } from './command.ts';
import { EXPANDED_PROFILES, EXPANDED_RULE_PACK, resolveExpandedProfile, exactExpandedRecord, checkExpandedClone, type ExpandedIdentity, type ExpandedMode } from './registry.ts';
import { createExpandedExplanations, explainExpandedAction, type ExpandedExplanationState } from './explanations.ts';
import { buildExpandedProjection, detachExpandedPublicData, detachExpandedCanonicalBase, normalizeExpandedExplanationState, type ExpandedProjection } from './public.ts';

export interface ExpandedOrigin {
  readonly seed: number; readonly initialDate: string; readonly mode: ExpandedMode;
}

/** Engine-only metadata. The full canonical value is never a save or wire DTO. */
export interface ExpandedState {
  readonly schemaVersion: 3;
  readonly identity: ExpandedIdentity;
  readonly origin: ExpandedOrigin;
  readonly operationCount: number;
}

// The original reducer state is a private canonical mechanism, never a public DTO.
interface ExpandedCanonicalState extends ExpandedState { readonly base: MandateState; readonly explanations: ExpandedExplanationState }
function freezeState(state: ExpandedCanonicalState): ExpandedState {
  // Identity, origin, and the original reducer's complete state are already deeply frozen.
  Object.freeze(state);
  return state;
}

function normalizeState(input: unknown): ExpandedCanonicalState | undefined {
  try {
    const fields = exactExpandedRecord(input, ['schemaVersion', 'identity', 'origin', 'operationCount', 'base', 'explanations']);
    if (fields === undefined || fields.schemaVersion !== 3 || typeof fields.operationCount !== 'number' || !Number.isSafeInteger(fields.operationCount) || fields.operationCount < 1) return undefined;
    const profile = resolveExpandedProfile(fields.identity);
    const origin = normalizeOrigin(fields.origin);
    if (profile === undefined || origin === undefined || profile.scenarioPack.content.mode !== origin.mode) return undefined;
    const explanationData = detachExpandedPublicData(fields.explanations);
    if (explanationData === undefined) return undefined;
    const baseData = detachExpandedCanonicalBase(fields.base);
    if (baseData === undefined) return undefined;
    const base = normalizeMandateState(baseData);
    if (base.seed !== origin.seed || base.startDate !== origin.initialDate || base.startDayIndex !== 0 || base.mode !== origin.mode || base.totalRounds !== profile.scenarioPack.content.totalMonths) return undefined;
    const explanations = normalizeExpandedExplanationState(explanationData, fields.operationCount, toMandateProjection(base));
    if (explanations === undefined || explanations.monthlyHistory.length !== base.settledMonths || base.legislation.status === 'passed' && explanations.lawOperationId === null || base.event?.resolved && explanations.crisisOperationId === null || !checkExpandedClone(input)) return undefined;
    return Object.freeze({ schemaVersion: 3, identity: profile.identity, origin, operationCount: fields.operationCount, base, explanations });
  } catch { return undefined; }
}

/** Pure canonical value validation. It does not establish save replay authenticity. */
export function normalizeExpandedState(input: unknown): ExpandedState | undefined { return normalizeState(input); }

/** Public allowlist is built from the old public model, never by spreading base. */
export function toExpandedProjection(state: ExpandedState): ExpandedProjection {
  const canonical = normalizeState(state);
  if (canonical === undefined) throw new Error('Invalid expanded canonical state');
  return buildExpandedProjection(canonical.identity, `op:${String(canonical.operationCount).padStart(4, '0')}`, toMandateProjection(canonical.base), canonical.explanations);
}

function normalizeOrigin(input: unknown): ExpandedOrigin | undefined {
  try {
    const fields = exactExpandedRecord(input, ['seed', 'initialDate', 'mode']);
    if (fields === undefined || typeof fields.seed !== 'number' || !Number.isSafeInteger(fields.seed) || fields.seed < 0 ||
      typeof fields.initialDate !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(fields.initialDate) ||
      fields.initialDate < EXPANDED_RULE_PACK.content.origin.minimumDate || fields.initialDate > EXPANDED_RULE_PACK.content.origin.maximumDate ||
      !EXPANDED_PROFILES.some(({ scenarioPack }) => scenarioPack.content.mode === fields.mode)) return undefined;
    // The original pure constructor validates calendar reality as well as its date reserve.
    if (!checkExpandedClone(input)) return undefined;
    return Object.freeze({ seed: fields.seed, initialDate: fields.initialDate, mode: fields.mode as ExpandedMode });
  } catch { return undefined; }
}

/** Start is the first accepted operation. Invalid origins or commands create no state. */
export function createExpandedState(originInput: unknown, startInput: unknown): ExpandedState | undefined {
  const origin = normalizeOrigin(originInput);
  const command = normalizeExpandedAction(startInput);
  if (origin === undefined || command?.action.kind !== 'start' || command.action.mode !== origin.mode) return undefined;
  const start = command.action;
  const profile = EXPANDED_PROFILES.find(({ identity, scenarioPack }) => identity.rulePackVersion === command.rulesId && identity.scenarioPackId === start.scenarioId && scenarioPack.content.mode === origin.mode);
  if (profile === undefined) return undefined;
  try {
    const base = createMandateState(origin.seed, origin.initialDate, origin.mode, 0);
    return freezeState({ schemaVersion: 3, identity: profile.identity, origin, operationCount: 1, base, explanations: createExpandedExplanations() });
  } catch { return undefined; }
}

export type ExpandedOperationId = `op:${string}`;
export interface ExpandedActionResult {
  readonly accepted: boolean;
  readonly state: ExpandedState;
  readonly errorCode: 'INVALID_STATE' | 'INVALID_COMMAND' | 'COMMAND_REJECTED' | null;
  readonly operationId: ExpandedOperationId | null;
}

/** ID of the last accepted operation; retry ownership remains a future transport concern. */
export function expandedOperationId(state: ExpandedState): ExpandedOperationId | undefined {
  const canonical = normalizeState(state);
  return canonical === undefined ? undefined : `op:${String(canonical.operationCount).padStart(4, '0')}`;
}

export function applyExpandedAction(state: ExpandedState, input: unknown): ExpandedActionResult {
  const reject = (errorCode: Exclude<ExpandedActionResult['errorCode'], null>): ExpandedActionResult => Object.freeze({ accepted: false, state, errorCode, operationId: null });
  const canonical = normalizeState(state);
  if (canonical === undefined) return reject('INVALID_STATE');
  const command = normalizeExpandedAction(input);
  if (command === undefined) return reject('INVALID_COMMAND');
  if (command.action.kind === 'start' || command.rulesId !== canonical.identity.rulePackVersion || canonical.operationCount === Number.MAX_SAFE_INTEGER || canonical.explanations.causeCount > Number.MAX_SAFE_INTEGER - 8) return reject('COMMAND_REJECTED');
  const result = applyMandateAction(canonical.base, { type: 'campaign-action', intent: command.action.intent, choice: command.action.choice });
  if (!result.accepted) return reject('COMMAND_REJECTED');
  const operationId = `op:${String(canonical.operationCount + 1).padStart(4, '0')}` as ExpandedOperationId;
  const explanations = explainExpandedAction(canonical.explanations, canonical.base, result.state, command, operationId);
  const next = freezeState({ schemaVersion: 3, identity: canonical.identity, origin: canonical.origin, operationCount: canonical.operationCount + 1, base: result.state, explanations });
  return Object.freeze({ accepted: true, state: next, errorCode: null, operationId: `op:${String(next.operationCount).padStart(4, '0')}` as ExpandedOperationId });
}
