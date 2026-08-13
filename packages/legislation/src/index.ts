export const LEGISLATION_SCHEMA_VERSION = 1 as const

export type LegislationKind = 'ordinary' | 'budget'
export type LegislationPhase = 'draft' | 'committee' | 'chamber' | 'senate' | 'president'
export type LegislationStatus = 'enacted'
export type MajorityKind = 'none' | 'simple' | 'absolute' | 'qualified'

export interface LegislationProposal {
  readonly proposalId: string
  readonly title: string
  readonly kind: LegislationKind
  /** Optional tallies make a rule pack executable without changing the default all-approved fixture. */
  readonly votesByPhase?: Partial<Record<LegislationPhase, VoteTally>>
}

export interface VoteTally {
  readonly yes: number
  readonly no: number
  readonly abstain?: number
}

export interface PhaseRule {
  readonly phase: LegislationPhase
  readonly majority: MajorityKind
  /** Used only by qualified-majority rules. Must be in (0, 1]. */
  readonly threshold?: number
}

export interface RulePack {
  readonly rulePackId: string
  readonly schemaVersion: typeof LEGISLATION_SCHEMA_VERSION
  readonly procedureByKind: Readonly<Record<LegislationKind, readonly LegislationPhase[]>>
  readonly phaseRules: Readonly<Partial<Record<LegislationPhase, PhaseRule>>>
}

interface EventBase {
  readonly sequence: number
  readonly proposalId: string
  readonly title: string
  readonly kind: LegislationKind
  readonly phase: LegislationPhase
  readonly majority: MajorityKind
  readonly rulePackId: string
}

export interface LegislationEvent extends EventBase {
  readonly type:
    | 'drafted'
    | 'committee-approved'
    | 'chamber-approved'
    | 'senate-approved'
    | 'president-signed'
}

export interface EnactedEvent {
  readonly sequence: number
  readonly type: 'enacted'
  readonly proposalId: string
  readonly title: string
  readonly kind: LegislationKind
  readonly phase: 'enacted'
  readonly rulePackId: string
}

export type LegislationPipelineEvent = LegislationEvent | EnactedEvent

export interface LegislationPipelineSuccess {
  readonly ok: true
  readonly status: LegislationStatus
  readonly events: readonly LegislationPipelineEvent[]
}

export type LegislationPipelineResult = LegislationPipelineSuccess

export type LegislationPipelineErrorCode =
  | 'INVALID_RULE_PACK'
  | 'IMPOSSIBLE_TRANSITION'
  | 'VOTE_REJECTED'
  | 'INVALID_VOTES'

export class LegislationPipelineError extends Error {
  readonly code: LegislationPipelineErrorCode

  constructor(code: LegislationPipelineErrorCode, message: string) {
    super(message)
    this.name = 'LegislationPipelineError'
    this.code = code
  }
}

const ORDINARY_PROCEDURE = ['draft', 'committee', 'chamber', 'senate', 'president'] as const
const BUDGET_PROCEDURE = ['draft', 'committee', 'chamber', 'president'] as const

const DEFAULT_PHASE_RULES: Readonly<Partial<Record<LegislationPhase, PhaseRule>>> = {
  draft: { phase: 'draft', majority: 'none' },
  committee: { phase: 'committee', majority: 'simple' },
  chamber: { phase: 'chamber', majority: 'simple' },
  senate: { phase: 'senate', majority: 'simple' },
  president: { phase: 'president', majority: 'none' },
}

export function createOrdinaryRulePack(): RulePack {
  return {
    rulePackId: 'ordinary-default',
    schemaVersion: LEGISLATION_SCHEMA_VERSION,
    procedureByKind: {
      ordinary: ORDINARY_PROCEDURE,
      budget: BUDGET_PROCEDURE,
    },
    phaseRules: DEFAULT_PHASE_RULES,
  }
}

export function createBudgetRulePack(): RulePack {
  return {
    ...createOrdinaryRulePack(),
    rulePackId: 'budget-default',
  }
}

export function runLegislationPipeline(
  proposal: LegislationProposal,
  rulePack: RulePack,
): LegislationPipelineResult {
  validateProposal(proposal)
  const procedure = validateRulePack(proposal.kind, rulePack)
  const events: LegislationPipelineEvent[] = []

  for (let index = 0; index < procedure.length; index += 1) {
    const phase = procedure[index]!
    const phaseRule = rulePack.phaseRules[phase]
    if (phaseRule === undefined) {
      throw new LegislationPipelineError(
        'INVALID_RULE_PACK',
        `Rule pack ${rulePack.rulePackId} has no majority rule for phase ${phase}.`,
      )
    }

    if (phase === 'draft') {
      events.push({
        sequence: index + 1,
        type: 'drafted',
        proposalId: proposal.proposalId,
        title: proposal.title,
        kind: proposal.kind,
        phase,
        majority: phaseRule.majority,
        rulePackId: rulePack.rulePackId,
      })
      continue
    }

    assertPhaseApproved(proposal, phase, phaseRule)
    events.push({
      sequence: index + 1,
      type: phaseEventType(phase),
      proposalId: proposal.proposalId,
      title: proposal.title,
      kind: proposal.kind,
      phase,
      majority: phaseRule.majority,
      rulePackId: rulePack.rulePackId,
    })
  }

  events.push({
    sequence: events.length + 1,
    type: 'enacted',
    proposalId: proposal.proposalId,
    title: proposal.title,
    kind: proposal.kind,
    phase: 'enacted',
    rulePackId: rulePack.rulePackId,
  })

  return { ok: true, status: 'enacted', events }
}

function validateProposal(proposal: LegislationProposal): void {
  if (proposal.proposalId.length === 0 || proposal.title.length === 0) {
    throw new LegislationPipelineError('INVALID_RULE_PACK', 'A proposal needs a non-empty ID and title.')
  }
}

function validateRulePack(
  kind: LegislationKind,
  rulePack: RulePack,
): readonly LegislationPhase[] {
  if (rulePack.schemaVersion !== LEGISLATION_SCHEMA_VERSION) {
    throw new LegislationPipelineError('INVALID_RULE_PACK', 'Unsupported legislation rule-pack schema version.')
  }

  const procedure = rulePack.procedureByKind[kind]
  if (procedure === undefined || procedure.length === 0) {
    throw new LegislationPipelineError('INVALID_RULE_PACK', `No procedure is configured for ${kind} proposals.`)
  }

  if (procedure[0] !== 'draft' || procedure[procedure.length - 1] !== 'president') {
    throw new LegislationPipelineError(
      'IMPOSSIBLE_TRANSITION',
      `${kind} procedure must start at draft and end at president.`,
    )
  }

  const expectedOrder: readonly LegislationPhase[] = ['draft', 'committee', 'chamber', 'senate', 'president']
  const seen: Partial<Record<LegislationPhase, true>> = {}
  let previousIndex = -1
  for (const phase of procedure) {
    if (seen[phase] === true) {
      throw new LegislationPipelineError('IMPOSSIBLE_TRANSITION', `Phase ${phase} occurs more than once.`)
    }
    seen[phase] = true

    const phaseIndex = expectedOrder.indexOf(phase)
    if (phaseIndex === -1 || phaseIndex <= previousIndex) {
      throw new LegislationPipelineError('IMPOSSIBLE_TRANSITION', `Transition to phase ${phase} is impossible.`)
    }
    previousIndex = phaseIndex

    const phaseRule = rulePack.phaseRules[phase]
    if (phaseRule === undefined) {
      throw new LegislationPipelineError('INVALID_RULE_PACK', `No majority rule is configured for phase ${phase}.`)
    }
    if (phaseRule.phase !== phase) {
      throw new LegislationPipelineError(
        'INVALID_RULE_PACK',
        `Majority rule phase ${phaseRule.phase} does not match configured phase ${phase}.`,
      )
    }
    if (
      phaseRule.majority === 'qualified' &&
      (phaseRule.threshold === undefined || !isFinite(phaseRule.threshold) || phaseRule.threshold <= 0 || phaseRule.threshold > 1)
    ) {
      throw new LegislationPipelineError(
        'INVALID_RULE_PACK',
        `Qualified majority for phase ${phase} needs a threshold in the interval (0, 1].`,
      )
    }
  }

  if (seen.committee !== true || seen.chamber !== true) {
    throw new LegislationPipelineError(
      'IMPOSSIBLE_TRANSITION',
      `${kind} procedure must pass through committee and chamber before the president.`,
    )
  }

  if (kind === 'ordinary' && seen.senate !== true) {
    throw new LegislationPipelineError(
      'IMPOSSIBLE_TRANSITION',
      'Ordinary proposals must transition from chamber to senate before the president.',
    )
  }

  if (kind === 'budget' && seen.senate === true) {
    throw new LegislationPipelineError(
      'IMPOSSIBLE_TRANSITION',
      'Budget proposals cannot transition to the senate; they proceed from chamber to president.',
    )
  }

  return procedure
}

function assertPhaseApproved(proposal: LegislationProposal, phase: LegislationPhase, rule: PhaseRule): void {
  const tally = proposal.votesByPhase?.[phase]
  if (tally === undefined) return
  validateTally(tally)

  const abstain = tally.abstain ?? 0
  const total = tally.yes + tally.no + abstain
  const threshold = rule.majority === 'qualified' ? rule.threshold ?? 2 / 3 : rule.majority === 'absolute' ? 0.5 : 0.5
  const approved = rule.majority === 'none'
    ? true
    : rule.majority === 'simple'
      ? tally.yes > tally.no
      : rule.majority === 'absolute'
        ? tally.yes > total / 2
        : tally.yes / total >= threshold

  if (!approved) {
    throw new LegislationPipelineError('VOTE_REJECTED', `${phase} rejected proposal ${proposal.proposalId}.`)
  }
}

function validateTally(tally: VoteTally): void {
  const values = [tally.yes, tally.no, tally.abstain ?? 0]
  if (values.some((value) => !isInteger(value) || value < 0) || values.every((value) => value === 0)) {
    throw new LegislationPipelineError('INVALID_VOTES', 'Vote tallies must be non-negative integers with at least one vote.')
  }
}

function isInteger(value: number): boolean {
  return typeof value === 'number' && isFinite(value) && Math.floor(value) === value
}

function phaseEventType(phase: Exclude<LegislationPhase, 'draft'>): LegislationEvent['type'] {
  switch (phase) {
    case 'committee':
      return 'committee-approved'
    case 'chamber':
      return 'chamber-approved'
    case 'senate':
      return 'senate-approved'
    case 'president':
      return 'president-signed'
  }
}
