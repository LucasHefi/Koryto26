import { EXPANDED_RULES_ID, EXPANDED_RULE_PACK, EXPANDED_PROFILES, exactExpandedRecord, checkExpandedClone, type ExpandedMode, type ExpandedScenarioId } from './registry.ts';

export const EXPANDED_COMMAND_LIMITS = Object.freeze({
  maxUtf8Bytes: 1024, maxDepth: 6, maxNodes: 128, maxTotalKeys: 32,
  maxObjectKeys: 12, maxArrayItems: 16, maxStringUnits: 64,
});

type Options = typeof EXPANDED_RULE_PACK.content.chooseOptions;
export type ExpandedChooseAction = {
  [Intent in keyof Options]: { readonly kind: 'choose'; readonly intent: Intent; readonly choice: Options[Intent][number] }
}[keyof Options];
export interface ExpandedStartAction {
  readonly kind: 'start'; readonly mode: ExpandedMode; readonly scenarioId: ExpandedScenarioId;
}
export type ExpandedActionDTO = {
  readonly type: 'expanded-action'; readonly schemaVersion: 1; readonly rulesId: typeof EXPANDED_RULES_ID;
  readonly action: ExpandedStartAction | ExpandedChooseAction;
};

/** Early bounded UTF-8 measurement; lone surrogates encode as replacement characters. */
export function boundedUtf8Length(value: string, maxBytes: number): number | undefined {
  if (!Number.isSafeInteger(maxBytes) || maxBytes < 0 || value.length > maxBytes) return undefined;
  let bytes = 0;
  for (let i = 0; i < value.length; i += 1) {
    const unit = value.charCodeAt(i);
    if (unit < 0x80) bytes += 1;
    else if (unit < 0x800) bytes += 2;
    else if (unit >= 0xd800 && unit <= 0xdbff && i + 1 < value.length && value.charCodeAt(i + 1) >= 0xdc00 && value.charCodeAt(i + 1) <= 0xdfff) { bytes += 4; i += 1; }
    else bytes += 3;
    if (bytes > maxBytes) return undefined;
  }
  return bytes;
}

const shortString = (input: unknown): input is string => typeof input === 'string' && input.length > 0 && input.length <= EXPANDED_COMMAND_LIMITS.maxStringUnits;

/**
 * Exact two-record DTO: at most 3 depth levels, 9 nodes, 7 keys total and 4
 * keys per record, with no arrays. Unknown children are rejected, not walked.
 * Inspect descriptors first, clone the small original only to reject proxies,
 * then measure JSON of the detached records. Never stringify caller objects.
 */
export function normalizeExpandedAction(input: unknown): ExpandedActionDTO | undefined {
  try {
    const root = exactExpandedRecord(input, ['type', 'schemaVersion', 'rulesId', 'action']);
    if (root === undefined || root.type !== 'expanded-action' || root.schemaVersion !== 1 || root.rulesId !== EXPANDED_RULES_ID) return undefined;
    // Read kind without evaluating an accessor or traversing the child.
    if (root.action === null || typeof root.action !== 'object') return undefined;
    const kind = Object.getOwnPropertyDescriptor(root.action, 'kind');
    if (kind === undefined || !kind.enumerable || !('value' in kind)) return undefined;
    let action: ExpandedActionDTO['action'];
    if (kind.value === 'start') {
      const fields = exactExpandedRecord(root.action, ['kind', 'mode', 'scenarioId']);
      if (fields === undefined || fields.kind !== 'start' || !shortString(fields.mode) || !shortString(fields.scenarioId)) return undefined;
      if (!EXPANDED_PROFILES.some(({ scenarioPack }) => scenarioPack.content.mode === fields.mode && scenarioPack.content.scenarioId === fields.scenarioId)) return undefined;
      action = Object.freeze({ kind: 'start', mode: fields.mode as ExpandedMode, scenarioId: fields.scenarioId as ExpandedScenarioId });
    } else if (kind.value === 'choose') {
      const fields = exactExpandedRecord(root.action, ['kind', 'intent', 'choice']);
      if (fields === undefined || fields.kind !== 'choose' || !shortString(fields.intent) || !shortString(fields.choice)) return undefined;
      const options = EXPANDED_RULE_PACK.content.chooseOptions;
      if (!Object.hasOwn(options, fields.intent) || !(options[fields.intent as keyof Options] as readonly string[]).includes(fields.choice)) return undefined;
      action = Object.freeze({ kind: 'choose', intent: fields.intent, choice: fields.choice }) as ExpandedChooseAction;
    } else return undefined;
    if (!checkExpandedClone(input)) return undefined;
    const result: ExpandedActionDTO = Object.freeze({ type: 'expanded-action', schemaVersion: 1, rulesId: EXPANDED_RULES_ID, action });
    return boundedUtf8Length(JSON.stringify(result), EXPANDED_COMMAND_LIMITS.maxUtf8Bytes) === undefined ? undefined : result;
  } catch { return undefined; }
}
