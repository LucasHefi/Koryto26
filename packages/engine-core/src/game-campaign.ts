/** Version router. Existing short-campaign saves keep their original rules. */
import * as classic from './campaign.ts';
import * as mandate from './mandate.ts';

export type CampaignIntent = classic.CampaignIntent | mandate.MandateIntent;
export type CampaignAction = classic.CampaignAction | mandate.MandateAction;
export type CampaignEvent = { readonly type: 'campaign-command'; readonly intent: CampaignIntent; readonly choice: string; readonly date: string };
export type CampaignProjection = classic.CampaignProjection | mandate.MandateProjection;
export type CampaignState = classic.CampaignState | mandate.MandateState;
export type CampaignPhase = classic.CampaignPhase;
export type GameMode = 'standard' | 'mandate' | 'crisis' | 'career' | 'sandbox';

// Retain the original public creation API for golden replays and old callers.
export const createCampaignState = classic.createCampaignState;

export function isCampaignChoice(intent: unknown, choice: unknown): boolean {
  return classic.isCampaignChoice(intent, choice) || mandate.isMandateChoice(intent, choice);
}

export function normalizeCampaignAction(value: unknown): CampaignAction | undefined {
  try {
    if (value === null || typeof value !== 'object' || Array.isArray(value)) return undefined;
    const prototype = Object.getPrototypeOf(value);
    if (prototype !== null && prototype !== Object.prototype) return undefined;
    const keys = Reflect.ownKeys(value);
    if (keys.length !== 3 || keys.some((key) => !['type', 'intent', 'choice'].includes(key as string))) return undefined;
    const fields = Object.getOwnPropertyDescriptors(value);
    if (Object.values(fields).some((field) => !('value' in field))) return undefined;
    const type = fields.type.value, intent = fields.intent.value, choice = fields.choice.value;
    if (type !== 'campaign-action' || !isCampaignChoice(intent, choice)) return undefined;
    // structuredClone rejects Proxy roots even if they emulate plain descriptors.
    // Transport and trusted action factories remain the public message boundary.
    (globalThis as unknown as { structuredClone(value: unknown): unknown }).structuredClone(value);
    return Object.freeze({ type, intent, choice }) as CampaignAction;
  } catch { return undefined; }
}

export function createGameCampaignState(seed: number, date: string, choice: GameMode, dayIndex = 0): CampaignState {
  return choice === 'standard' ? classic.createCampaignState(seed, date, dayIndex)
    : mandate.createMandateState(seed, date, choice, dayIndex);
}

export function applyCampaignAction(state: CampaignState, action: CampaignAction): {
  readonly accepted: boolean; readonly state: CampaignState; readonly errors: readonly string[]; readonly events: readonly CampaignEvent[];
} {
  if (state.schemaVersion === 2) return mandate.applyMandateAction(state, action as mandate.MandateAction);
  return classic.applyCampaignAction(state, action as classic.CampaignAction);
}

export function toCampaignProjection(state: CampaignState): CampaignProjection {
  return state.schemaVersion === 2 ? mandate.toMandateProjection(state) : classic.toCampaignProjection(state);
}

function version(value: unknown): unknown {
  if (value === null || typeof value !== 'object') return undefined;
  const descriptor = Object.getOwnPropertyDescriptor(value, 'schemaVersion');
  return descriptor !== undefined && 'value' in descriptor ? descriptor.value : undefined;
}

export function validateCampaignProjection(value: unknown): CampaignProjection | undefined {
  try { return version(value) === 2 ? mandate.validateMandateProjection(value) : classic.validateCampaignProjection(value); }
  catch { return undefined; }
}

export function normalizeCampaignState(value: unknown): CampaignState {
  return version(value) === 2 ? mandate.normalizeMandateState(value) : classic.normalizeCampaignState(value);
}
