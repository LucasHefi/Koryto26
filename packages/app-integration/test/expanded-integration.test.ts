import assert from 'node:assert/strict'
import test from 'node:test'
import { createApplicationIntegration as createDirectApplicationIntegration } from '../src/application.ts'
import { createApplicationIntegration } from '../src/integration.ts'
import { createEngineWorkerHandler } from '../src/engine-worker-handler.ts'
import { createCommandEnvelope, createEngineWorkerTransport, createInitialWorkerRequest } from '../src/engine-worker.ts'
import { createTrustedExpandedAction, matchesExpandedAction } from '../src/expanded-action.ts'
import { createTrustedAction } from '../src/trusted-action.ts'
import { parseProjectionSnapshot } from '../src/projection.ts'
import type { ApplicationDispatchResult, ApplicationReadyResult, ApplicationState, EngineWorkerTransport } from '../src/ports.ts'
import type { ExpandedActionDTO } from '../../engine-core/src/expanded/command.ts'
import { validateExpandedProjection, type ExpandedProjection } from '../../engine-core/src/expanded/public.ts'
import type { EngineCommandRequest, WorkerBridgeResponse } from '../../worker-bridge/src/protocol.ts'
import { parseWorkerBridgeResponse } from '../../worker-bridge/src/protocol.ts'

const seed = 260426
const initialDate = '1993-02-02'
const rulesId = 'fictional-republic-3.0.0' as const
const adapters = [createApplicationIntegration, createDirectApplicationIntegration]
const start = (mode: 'mandate' | 'crisis' | 'career' | 'sandbox' = 'mandate'): ExpandedActionDTO => ({
  type: 'expanded-action', schemaVersion: 1, rulesId,
  action: { kind: 'start', mode, scenarioId: `fictional-expanded-3.0.0-${mode}` },
})
const choose = (intent = 'budget', choice = 'balanced') => ({ type: 'expanded-action', schemaVersion: 1, rulesId, action: { kind: 'choose', intent, choice } })
const clone = (input: unknown): unknown => {
  const structured = (globalThis as { structuredClone?: (value: unknown) => unknown }).structuredClone
  if (structured === undefined) throw new Error('Native structuredClone is required by these boundary tests.')
  return structured(input)
}
function deeplyFrozen(value: unknown): boolean {
  return value === null || typeof value !== 'object' || Object.isFrozen(value) && Reflect.ownKeys(value).every((key) => deeplyFrozen((value as Record<string | symbol, unknown>)[key]))
}
function accepted(result: ApplicationDispatchResult): ApplicationReadyResult {
  if (!result.ok) throw new Error(`Expected accepted action: ${JSON.stringify(result.error)}`)
  return result.value
}
function ready(response: WorkerBridgeResponse | undefined) {
  if (response?.kind !== 'ViewModelEnvelope') throw new Error(`Expected Worker snapshot: ${JSON.stringify(response)}`)
  const projection = parseProjectionSnapshot(response.projection)
  if (!projection.ok) throw new Error(projection.error)
  return { response, projection: projection.value }
}
function rejected(response: WorkerBridgeResponse | undefined, code: string, consumed = false) {
  if (response?.kind !== 'ErrorEnvelope') throw new Error('Expected Worker rejection.')
  assert.equal(response.error.code, code)
  assert.equal(response.error.details?.sequenceConsumed !== false, consumed)
  return response
}
function request(sequence: number, command: ReturnType<typeof choose> | ExpandedActionDTO, identity = String(sequence)): EngineCommandRequest {
  return createInitialWorkerRequest({ requestId: `request-${identity}`, sequence, command: createCommandEnvelope({
    commandId: `command-${identity}`, idempotencyKey: `key-${identity}`, issuedAt: '2026-09-10T00:00:00.000Z', expectedSequence: sequence - 1,
    type: command.type, payload: { schemaVersion: command.schemaVersion, rulesId: command.rulesId, action: command.action },
  }) })
}
/** Native clone in both directions exercises the actual handler's Worker seam. */
function clonedHandlerTransport(): EngineWorkerTransport {
  const handler = createEngineWorkerHandler(seed, initialDate)
  const requests: EngineCommandRequest[] = []
  const listeners = new Set<(message: unknown) => void>()
  return {
    postMessage(message) {
      const incoming = clone(message) as EngineCommandRequest
      requests.push(incoming)
      const response = handler.handle(incoming)
      if (response !== undefined) for (const listener of listeners) listener(clone(response))
    },
    subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener) },
    receivedRequests: () => requests.slice(),
  }
}
const transports = [() => createEngineWorkerTransport({ seed, initialDate }), clonedHandlerTransport]

const fsModule = 'node:fs', urlModule = 'node:url', pathModule = 'node:path'
const fs = await import(fsModule) as { readFileSync(path: string, encoding: 'utf8'): string }
const urls = await import(urlModule) as { fileURLToPath(url: string): string }
const paths = await import(pathModule) as { resolve(...parts: string[]): string; dirname(path: string): string }
const repository = paths.resolve(paths.dirname(urls.fileURLToPath((import.meta as { url: string }).url)), '../../..')

test('complete career plan agrees across headless and cloned Worker handlers at maximum cause retention', () => {
  const fixture = JSON.parse(fs.readFileSync(paths.resolve(repository, 'tests/golden-replays/campaign-v1-v2/career.json'), 'utf8')) as { plan: { actions: { intent: string; choice: string }[] }; positions: { terminal: { projection: unknown } } }
  const direct = createEngineWorkerHandler(seed, initialDate), worker = createEngineWorkerHandler(seed, initialDate)
  let retained = false
  for (const [index, action] of fixture.plan.actions.entries()) {
    const input = request(index + 1, index === 0 ? start('career') : choose(action.intent, action.choice))
    const a = ready(direct.handle(input)), b = ready(clone(worker.handle(clone(input))) as WorkerBridgeResponse)
    assert.equal(parseWorkerBridgeResponse(a.response).ok, true)
    assert.equal(parseWorkerBridgeResponse(b.response).ok, true)
    assert.deepEqual(a.response, b.response)
    assert.equal(a.projection.expanded?.operationId, `op:${String(index + 1).padStart(4, '0')}`)
    assert.equal(/"(?:canonicalState|cohorts|base|seed|integrityRisk)":/.test(JSON.stringify(a.response)), false)
    retained ||= a.projection.expanded!.causes.length === 120
    if (index === fixture.plan.actions.length - 1) {
      assert.equal(a.projection.expanded?.monthlyHistory.length, 36)
      assert.deepEqual(a.projection.expanded?.simulation, fixture.positions.terminal.projection)
    }
  }
  assert.equal(retained, true)
})

function mutateTransport(base: EngineWorkerTransport, mutate: (message: Record<string, any>) => void): EngineWorkerTransport {
  return {
    postMessage: (message) => base.postMessage(message),
    receivedRequests: () => base.receivedRequests(),
    subscribe(listener) {
      return base.subscribe((message) => {
        const copy = clone(message) as Record<string, any>
        mutate(copy)
        listener(copy)
      })
    },
  }
}

/** Reuse real handler snapshots so each short tamper case need not replay the engine. */
function recordedTransport(responses: readonly WorkerBridgeResponse[]): EngineWorkerTransport {
  const requests: EngineCommandRequest[] = [], listeners = new Set<(message: unknown) => void>()
  return {
    postMessage(message) {
      requests.push(message)
      const response = { ...clone(responses[requests.length - 1]) as WorkerBridgeResponse, requestId: message.requestId }
      for (const listener of listeners) listener(response)
    },
    subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener) },
    receivedRequests: () => requests.slice(),
  }
}

test('both adapters reject coherent outcomes that contradict explicit choices and stable public authority', async () => {
  const career = JSON.parse(fs.readFileSync(paths.resolve(repository, 'tests/golden-replays/campaign-v1-v2/career.json'), 'utf8')) as { plan: { actions: { intent: string; choice: string }[] } }
  const crisis = JSON.parse(fs.readFileSync(paths.resolve(repository, 'tests/golden-replays/campaign-v1-v2/crisis.json'), 'utf8')) as { plan: { actions: { intent: string; choice: string }[] } }
  const formation = career.plan.actions.findIndex((action) => action.intent === 'form-government')
  const careerCommands = career.plan.actions.slice(0, formation).map((action, index) => index === 0 ? start('career') : choose(action.intent, action.choice))
  const opposing = createEngineWorkerHandler(seed, initialDate), governing = createEngineWorkerHandler(seed, initialDate)
  // Both mutations reuse the same first-year public prefix. Only the actual
  // final formation choices differ between the two source handlers.
  const careerRecords = careerCommands.map((command, index) => {
    const input = request(index + 1, command)
    ready(governing.handle(input))
    return ready(opposing.handle(input)).response
  })
  const oppositionCommand = choose('form-government', 'opposition')
  const opposition = ready(opposing.handle(request(formation + 1, oppositionCommand))).response
  const government = ready(governing.handle(request(formation + 1, choose('form-government', 'birch:services')))).response
  assert.equal(ready(opposition).projection.expanded?.simulation.career.role, 'opposition')
  assert.equal(ready(government).projection.expanded?.simulation.career.role, 'government')
  const compromise = choose('opposition', 'compromise')
  const supported = ready(opposing.handle(request(formation + 2, compromise))).response
  assert.equal(ready(opposition).projection.expanded?.simulation.fiscal.status, 'approved')
  const record = (commands: readonly (ReturnType<typeof choose> | ExpandedActionDTO)[]): readonly WorkerBridgeResponse[] => {
    const handler = createEngineWorkerHandler(seed, initialDate)
    return commands.map((command, index) => ready(handler.handle(request(index + 1, command))).response)
  }
  const budgetWithdrawal = [start('crisis'), choose('budget', 'growth'), choose('vote', 'submit'), choose('institution', 'withdraw')]
  const lawWithdrawal = [start(), choose(), choose('vote', 'submit'), choose('allocate', 'need'), choose('policy', 'security'), choose('amend', 'retain'), choose('negotiate', 'cinder:tax-relief'), choose('vote', 'submit'), choose('institution', 'withdraw')]
  const crisisCommands = [start('crisis'), ...crisis.plan.actions.slice(1, 9).map((action) => choose(action.intent, action.choice))]
  const crisisRecords = record(crisisCommands)
  const budgetBefore = ready(crisisRecords[1]).projection.expanded!, lawBefore = ready(crisisRecords[6]).projection.expanded!, formationBefore = ready(careerRecords.at(-1)).projection.expanded!
  assert.equal(ready(crisisRecords[2]).projection.expanded!.causeCount, budgetBefore.causeCount + 1)
  assert.equal(ready(crisisRecords[7]).projection.expanded!.causeCount, lawBefore.causeCount + 1)
  assert.equal(ready(opposition).projection.expanded!.causeCount, formationBefore.causeCount + 1)
  const omitNewPlan = (value: Record<string, any>, previous: ExpandedProjection): void => {
    const expanded = value.projection.expanded
    // Restore the actual retained prefix as well, including a cause evicted by
    // the real new plan. This keeps omission cases valid at ring capacity.
    expanded.causes = clone(previous.causes)
    expanded.causeCount = previous.causeCount
    expanded.pendingEffects = clone(previous.pendingEffects)
  }
  const restoreProcedureStage = (value: Record<string, any>, previous: ExpandedProjection): void => {
    const expanded = value.projection.expanded
    expanded.stage = expanded.simulation.stage = previous.stage
    expanded.phase = expanded.simulation.phase = previous.phase
    expanded.simulation.actions = clone(previous.simulation.actions)
  }
  const scenarios: Array<{ name: string; commands: readonly (ReturnType<typeof choose> | ExpandedActionDTO)[]; records: readonly WorkerBridgeResponse[]; mutate(value: Record<string, any>): void }> = [
    { name: 'withdrawn budget becomes approved', commands: budgetWithdrawal, records: record(budgetWithdrawal), mutate(value) {
      const expanded = value.projection.expanded, cause = expanded.causes.find((item: any) => item.triggerOperationId === expanded.operationId && item.kind === 'effect-cancelled')
      expanded.simulation.fiscal.status = 'approved'
      Object.assign(cause, { kind: 'budget-approved', status: 'planned', effectiveAt: '1993-03-02' })
      expanded.pendingEffects.push(clone(cause))
    } },
    { name: 'withdrawn law becomes enacted', commands: lawWithdrawal, records: record(lawWithdrawal), mutate(value) {
      const expanded = value.projection.expanded, cause = expanded.causes.find((item: any) => item.triggerOperationId === expanded.operationId && item.kind === 'effect-cancelled')
      expanded.simulation.legislation.status = 'passed'
      expanded.simulation.legislation.effectiveOn = '1993-02-09'
      Object.assign(cause, { kind: 'law-enacted', status: 'planned', originOperationId: expanded.operationId, effectiveAt: '1993-02-09', publicEntityIds: ['policy:security'] })
      expanded.pendingEffects.push(clone(cause))
    } },
    { name: 'compromise downgrades an approved budget', commands: [...careerCommands, oppositionCommand, compromise], records: [...careerRecords, opposition, supported], mutate(value) {
      const expanded = value.projection.expanded
      expanded.simulation.fiscal.status = 'provisional'
      const response = expanded.causes.find((cause: any) => cause.triggerOperationId === expanded.operationId && cause.kind === 'crisis-response')
      if (response !== undefined) {
        expanded.simulation.event.response = 'Cílené řešení'
        response.breakdown[0].amount = Math.ceil(expanded.simulation.event.cost / 2)
        expanded.pendingEffects = expanded.pendingEffects.map((cause: any) => cause.causeId === response.causeId ? clone(response) : cause)
      }
    } },
    { name: 'explicit opposition instead forms a government', commands: [...careerCommands, oppositionCommand], records: [...careerRecords, government], mutate(value) {
      value.projection.events[0].command = oppositionCommand
    } },
    { name: 'explicit opposition invents a provisional budget and omits the approval', commands: [...careerCommands, oppositionCommand], records: [...careerRecords, opposition], mutate(value) {
      value.projection.expanded.simulation.fiscal.status = 'provisional'
      omitNewPlan(value, formationBefore)
    } },
    { name: 'crisis response attributes the payment to another administration', commands: crisisCommands, records: crisisRecords, mutate(value) {
      const expanded = value.projection.expanded
      expanded.simulation.career.role = 'opposition'
      expanded.simulation.institutions.government = 'cinder'
      const response = expanded.causes.find((cause: any) => cause.triggerOperationId === expanded.operationId && cause.kind === 'crisis-response')
      response.publicEntityIds = ['chain:crisis', 'actor:cinder']
      expanded.pendingEffects = expanded.pendingEffects.map((cause: any) => cause.causeId === response.causeId ? clone(response) : cause)
    } },
    { name: 'choosing a budget invents an approval before voting', commands: [start(), choose()], records: record([start(), choose()]), mutate(value) {
      value.projection.expanded.simulation.fiscal.status = 'approved'
    } },
    { name: 'completed budget has no final outcome or approval', commands: crisisCommands.slice(0, 3), records: crisisRecords.slice(0, 3), mutate(value) {
      value.projection.expanded.simulation.fiscal.status = 'pending'
      omitNewPlan(value, budgetBefore)
    } },
    { name: 'completed law has no final outcome or enactment', commands: crisisCommands.slice(0, 8), records: crisisRecords.slice(0, 8), mutate(value) {
      value.projection.expanded.simulation.legislation.status = 'idle'
      value.projection.expanded.simulation.legislation.effectiveOn = null
      omitNewPlan(value, lawBefore)
    } },
    { name: 'budget vote returns to its own voting stage', commands: crisisCommands.slice(0, 3), records: crisisRecords.slice(0, 3), mutate(value) {
      value.projection.expanded.simulation.fiscal.status = 'pending'
      omitNewPlan(value, budgetBefore)
      restoreProcedureStage(value, budgetBefore)
    } },
    { name: 'law vote returns to its own chamber stage', commands: crisisCommands.slice(0, 8), records: crisisRecords.slice(0, 8), mutate(value) {
      value.projection.expanded.simulation.legislation.status = 'idle'
      value.projection.expanded.simulation.legislation.effectiveOn = null
      omitNewPlan(value, lawBefore)
      restoreProcedureStage(value, lawBefore)
    } },
  ]
  for (const scenario of scenarios) for (const createAdapter of adapters) {
    let validation: readonly boolean[] = []
    const transport = mutateTransport(recordedTransport(scenario.records), (value) => {
      if (value.sequence !== scenario.records.length) return
      scenario.mutate(value)
      validation = [validateExpandedProjection(value.projection.expanded) !== undefined, parseProjectionSnapshot(value.projection).ok, parseWorkerBridgeResponse(value).ok]
    })
    const app = createAdapter({ transport })
    let before: ApplicationReadyResult | undefined
    for (const command of scenario.commands.slice(0, -1)) before = accepted(await app.dispatchAction(createTrustedExpandedAction(command)))
    const states: ApplicationState[] = []
    app.subscribe((state) => states.push(state))
    const result = await app.dispatchAction(createTrustedExpandedAction(scenario.commands.at(-1)))
    assert.deepEqual(validation, [true, true, true], `${scenario.name}: all standalone parsers must accept the coherent mutation`)
    assert.equal(result.ok, false, scenario.name)
    if (!result.ok) {
      assert.equal(result.error.code, 'BRIDGE_PROTOCOL', scenario.name)
      assert.deepEqual(result.state.lastViewModel, before!.viewModel, scenario.name)
    }
    assert.equal(states.some((state) => state.status === 'ready'), false, scenario.name)
    app.close()
  }
})

test('both adapters require the complete exact lifecycle of public decisions and effects', async () => {
  const crisis = JSON.parse(fs.readFileSync(paths.resolve(repository, 'tests/golden-replays/campaign-v1-v2/crisis.json'), 'utf8')) as { plan: { actions: { intent: string; choice: string }[] } }
  const crisisPrefix = (length: number) => [start('crisis'), ...crisis.plan.actions.slice(1, length).map((action) => choose(action.intent, action.choice))]
  const scenarios = [
    { name: 'approved budget', kind: 'budget-approved', commands: crisisPrefix(3) },
    { name: 'withdrawn budget without a pending approval', kind: 'effect-cancelled', commands: [start('crisis'), choose('budget', 'growth'), choose('vote', 'submit'), choose('institution', 'withdraw')] },
    { name: 'enacted law', kind: 'law-enacted', commands: crisisPrefix(8) },
    { name: 'explicit crisis response', kind: 'crisis-response', commands: crisisPrefix(9) },
    { name: 'law becomes effective after a day and week advance', kind: 'law-effective', commands: [...crisisPrefix(9), choose('advance', 'day'), choose('advance', 'week')] },
    { name: 'withdrawn law refers to the earlier proposal without a pending enactment', kind: 'effect-cancelled', commands: [start(), choose(), choose('vote', 'submit'), choose('allocate', 'need'), choose('policy', 'security'), choose('amend', 'retain'), choose('negotiate', 'cinder:tax-relief'), choose('vote', 'submit'), choose('institution', 'withdraw')] },
  ]
  const templates = new Map<string, ExpandedProjection['causes'][number]>()
  for (const scenario of scenarios) {
    const handler = createEngineWorkerHandler(seed, initialDate)
    const records = scenario.commands.map((command, index) => ready(handler.handle(request(index + 1, command))).response)
    const terminal = ready(records.at(-1)).projection.expanded!
    const target = terminal.causes.find((cause) => cause.triggerOperationId === terminal.operationId && cause.kind === scenario.kind)
    if (target === undefined) throw new Error(`Missing real lifecycle fixture: ${scenario.name}`)
    templates.set(scenario.kind, target)
    const variants = ['accept', 'omit', 'duplicate', 'origin', 'references', 'effective date', ...(scenario.kind === 'crisis-response' ? ['requested cost'] : [])]
    for (const createAdapter of adapters) for (const variant of variants) {
      let validation: readonly boolean[] = []
      const transport = mutateTransport(recordedTransport(records), (value) => {
        if (value.sequence !== records.length) return
        const expanded = value.projection.expanded
        const cause = expanded.causes.find((item: any) => item.causeId === target.causeId)
        if (variant === 'omit') {
          expanded.causes = expanded.causes.filter((item: any) => item !== cause)
          expanded.pendingEffects = expanded.pendingEffects.filter((item: any) => item.causeId !== cause.causeId)
        } else if (variant === 'duplicate') expanded.causes.push(clone(cause))
        else if (variant === 'origin') cause.originOperationId = 'op:0001'
        else if (variant === 'references') cause.publicEntityIds = ['chain:crisis']
        else if (variant === 'effective date') cause.effectiveAt = cause.effectiveAt === null ? expanded.date : cause.status === 'planned' ? '1993-04-02' : '1993-02-02'
        else if (variant === 'requested cost') cause.breakdown[0].amount += 1
        expanded.pendingEffects = expanded.pendingEffects.map((item: any) => item.causeId === cause.causeId ? clone(cause) : item)
        const previous = ready(records[records.length - 2]).projection.expanded!
        let ordinal = previous.causeCount
        for (const item of expanded.causes) if (item.triggerOperationId === expanded.operationId) item.causeId = `cause:${String(++ordinal).padStart(4, '0')}`
        expanded.causeCount = ordinal
        validation = [validateExpandedProjection(expanded) !== undefined, parseProjectionSnapshot(value.projection).ok, parseWorkerBridgeResponse(value).ok]
      })
      const app = createAdapter({ transport })
      let before: ApplicationReadyResult | undefined
      for (const command of scenario.commands.slice(0, -1)) before = accepted(await app.dispatchAction(createTrustedExpandedAction(command)))
      const states: ApplicationState[] = []
      app.subscribe((state) => states.push(state))
      const result = await app.dispatchAction(createTrustedExpandedAction(scenario.commands.at(-1)))
      const label = `${scenario.name}: ${variant}`
      assert.deepEqual(validation, [true, true, true], `${label}: standalone parsers`)
      if (variant === 'accept') {
        assert.deepEqual(accepted(result).projection.expanded, terminal, label)
      } else {
        assert.equal(result.ok, false, label)
        if (!result.ok) {
          assert.equal(result.error.code, 'BRIDGE_PROTOCOL', label)
          assert.deepEqual(result.state.lastViewModel, before!.viewModel, label)
        }
        assert.equal(states.some((state) => state.status === 'ready'), false, label)
      }
      app.close()
    }
  }
  assert.equal(templates.size, 5)
  // Every lifecycle kind must be rejected when inserted into an unrelated,
  // otherwise accepted choice, even if the planned cause is also made pending.
  for (const [kind, template] of templates) for (const createAdapter of adapters) {
    let validation: readonly boolean[] = []
    const transport = mutateTransport(clonedHandlerTransport(), (value) => {
      if (value.sequence !== 2) return
      const expanded = value.projection.expanded
      const cause = { ...clone(template) as ExpandedProjection['causes'][number], causeId: 'cause:0001', triggerOperationId: expanded.operationId, originOperationId: expanded.operationId, observedAt: expanded.date, effectiveAt: template.status === 'planned' ? '1993-03-02' : template.kind === 'effect-cancelled' ? null : expanded.date, publicEntityIds: ['policy:budget'] }
      expanded.causes = [cause]
      expanded.causeCount = 1
      expanded.pendingEffects = cause.status === 'planned' ? [clone(cause)] : []
      validation = [validateExpandedProjection(expanded) !== undefined, parseProjectionSnapshot(value.projection).ok, parseWorkerBridgeResponse(value).ok]
    })
    const app = createAdapter({ transport })
    const before = accepted(await app.dispatchAction(createTrustedExpandedAction(start())))
    const states: ApplicationState[] = []
    app.subscribe((state) => states.push(state))
    const result = await app.dispatchAction(createTrustedExpandedAction(choose()))
    assert.deepEqual(validation, [true, true, true], `${kind}: standalone insertion parsers`)
    assert.equal(result.ok, false, kind)
    if (!result.ok) {
      assert.equal(result.error.code, 'BRIDGE_PROTOCOL', kind)
      assert.deepEqual(result.state.lastViewModel, before.viewModel, kind)
    }
    assert.equal(states.some((state) => state.status === 'ready'), false, kind)
    app.close()
  }
})

test('both adapters reject individually valid historical rewrites and incomplete new explanations', async () => {
  const fixture = JSON.parse(fs.readFileSync(paths.resolve(repository, 'tests/golden-replays/campaign-v1-v2/crisis.json'), 'utf8')) as { plan: { actions: { intent: string; choice: string }[] } }
  const settlements = fixture.plan.actions.flatMap((action, index) => action.intent === 'advance' ? [index] : [])
  const cases: Array<{ name: string; prefixLength: number; mutate(value: Record<string, any>, previous: ExpandedProjection): void }> = [
    { name: 'historical revenue components with unchanged total', prefixLength: settlements[1] + 1, mutate(value) {
      const expanded = value.projection.expanded
      const revenue = expanded.causes.find((cause: any) => cause.kind === 'payment' && cause.metric === 'revenue' && cause.triggerOperationId === expanded.monthlyHistory[0].operationId)
      revenue.breakdown[0].amount += 1
      revenue.breakdown[1].amount -= 1
    } },
    { name: 'historical monthly prefix', prefixLength: settlements[1] + 1, mutate(value) { value.projection.expanded.monthlyHistory[0].servicesBps += 100 } },
    { name: 'operation rollback with matching echo', prefixLength: settlements[1] + 1, mutate(value, previous) {
      value.projection.expanded.operationId = previous.operationId
      value.projection.events[0].operationId = previous.operationId
    } },
    { name: 'pending budget disappears without closure', prefixLength: 3, mutate(value) { value.projection.expanded.pendingEffects = [] } },
    { name: 'new settlement redirects its carried budget origin', prefixLength: settlements[1], mutate(value) {
      const expanded = value.projection.expanded, row = expanded.monthlyHistory.at(-1)
      const previousOrigin = row.originalBudgetOperationId
      row.originalBudgetOperationId = 'op:0001'
      row.budgetOriginKind = 'scenario'
      row.relatedOperationIds = row.relatedOperationIds.map((id: string) => id === previousOrigin ? 'op:0001' : id)
      for (const cause of expanded.causes) {
        if (cause.triggerOperationId === expanded.operationId && (cause.kind === 'payment' || cause.kind === 'metric-change' && ['treasury', 'public-debt'].includes(cause.metric))) {
          cause.originOperationId = row.originalBudgetOperationId
          cause.publicEntityIds = [...row.relatedOperationIds]
        }
      }
    } },
    { name: 'new settlement reorders lifecycle and ledger causes', prefixLength: settlements[0], mutate(value, previous) {
      const expanded = value.projection.expanded
      const first = expanded.causes.findIndex((cause: any) => cause.triggerOperationId === expanded.operationId)
      ;[expanded.causes[first], expanded.causes[first + 1]] = [expanded.causes[first + 1], expanded.causes[first]]
      let ordinal = previous.causeCount
      for (const cause of expanded.causes) if (cause.triggerOperationId === expanded.operationId) cause.causeId = `cause:${String(++ordinal).padStart(4, '0')}`
    } },
    { name: 'social delta invents public attribution', prefixLength: settlements[0], mutate(value) {
      const expanded = value.projection.expanded
      expanded.causes.find((cause: any) => cause.triggerOperationId === expanded.operationId && cause.metric === 'services').publicEntityIds = ['policy:budget']
    } },
    { name: 'settlement omits its revenue view', prefixLength: settlements[0], mutate(value, previous) {
      const expanded = value.projection.expanded
      expanded.causes = expanded.causes.filter((cause: any) => !(cause.triggerOperationId === expanded.operationId && cause.kind === 'payment' && cause.metric === 'revenue'))
      expanded.causeCount -= 1
      let ordinal = previous.causeCount
      for (const cause of expanded.causes) if (cause.triggerOperationId === expanded.operationId) cause.causeId = `cause:${String(++ordinal).padStart(4, '0')}`
    } },
    ...(['services', 'approval'] as const).map((metric) => ({ name: `false ${metric} delta`, prefixLength: settlements[0], mutate(value: Record<string, any>) {
      const expanded = value.projection.expanded
      const cause = expanded.causes.find((cause: any) => cause.triggerOperationId === expanded.operationId && cause.kind === 'metric-change' && cause.metric === metric)
      cause.breakdown[0].amount += cause.breakdown[0].amount === 10000 ? -100 : 100
    } })),
  ]
  for (const createAdapter of adapters) for (const sample of cases) {
    let previous: ExpandedProjection | undefined
    let armed = false
    let validation: readonly boolean[] = []
    const transport = mutateTransport(clonedHandlerTransport(), (value) => {
      if (!armed || value.kind !== 'ViewModelEnvelope' || previous === undefined) return
      sample.mutate(value, previous)
      // Assert outside the transport callback: a swallowed assertion must never
      // masquerade as a successful negative boundary test.
      validation = [validateExpandedProjection(value.projection.expanded) !== undefined, parseProjectionSnapshot(value.projection).ok, parseWorkerBridgeResponse(value).ok]
    })
    const app = createAdapter({ transport })
    let before: ApplicationReadyResult | undefined
    for (let index = 0; index < sample.prefixLength; index += 1) {
      const action = fixture.plan.actions[index]
      before = accepted(await app.dispatchAction(createTrustedExpandedAction(index === 0 ? start('crisis') : choose(action.intent, action.choice))))
    }
    if (before?.projection.expanded === undefined) throw new Error('Expected accepted continuity baseline.')
    previous = before.projection.expanded
    if (sample.prefixLength > settlements[1]) assert.equal(previous.monthlyHistory.length, 2)
    if (sample.prefixLength === 3) assert.equal(previous.pendingEffects.some((cause) => cause.kind === 'budget-approved'), true)
    if (sample.name === 'new settlement redirects its carried budget origin') {
      assert.equal(previous.pendingEffects.some((cause) => cause.kind === 'budget-approved'), false)
      assert.equal(previous.monthlyHistory.at(-1)?.originalBudgetOperationId, 'op:0003')
    }
    const states: ApplicationState[] = []
    app.subscribe((state) => states.push(state))
    armed = true
    const next = fixture.plan.actions[sample.prefixLength]
    const result = await app.dispatchAction(createTrustedExpandedAction(choose(next.intent, next.choice)))
    assert.deepEqual(validation, [true, true, true], `${sample.name}: all standalone parsers must accept the altered value`)
    assert.equal(result.ok, false, sample.name)
    if (!result.ok) {
      assert.equal(result.error.code, 'BRIDGE_PROTOCOL', sample.name)
      assert.deepEqual(result.state.lastViewModel, before.viewModel, sample.name)
    }
    assert.equal(states.some((state) => state.status === 'ready'), false, sample.name)
    app.close()
  }
})

test('both adapters require the first expanded response to be the actual starting stage', async () => {
  const worker = createEngineWorkerHandler(seed, initialDate)
  ready(worker.handle(request(1, start())))
  const budgetSelected = ready(worker.handle(request(2, choose()))).projection.expanded!
  for (const createAdapter of adapters) {
    let validation: readonly boolean[] = []
    const transport = mutateTransport(clonedHandlerTransport(), (value) => {
      if (value.kind !== 'ViewModelEnvelope') return
      value.projection.expanded = { ...clone(budgetSelected) as ExpandedProjection, operationId: 'op:0001' }
      validation = [validateExpandedProjection(value.projection.expanded) !== undefined, parseProjectionSnapshot(value.projection).ok, parseWorkerBridgeResponse(value).ok]
    })
    const app = createAdapter({ transport })
    const result = await app.dispatchAction(createTrustedExpandedAction(start()))
    assert.deepEqual(validation, [true, true, true])
    assert.equal(result.ok, false)
    if (!result.ok) assert.equal(result.error.code, 'BRIDGE_PROTOCOL')
    app.close()
  }
})

test('a full adapter career preserves retained history and autonomous crisis promises during opposition compromises', async () => {
  const fixture = JSON.parse(fs.readFileSync(paths.resolve(repository, 'tests/golden-replays/campaign-v1-v2/career.json'), 'utf8')) as { plan: { actions: { intent: string; choice: string }[] } }
  const firstFormation = fixture.plan.actions.findIndex((action) => action.intent === 'form-government')
  assert.equal(firstFormation > 0, true)
  const app = createApplicationIntegration({ transport: clonedHandlerTransport() })
  let projection: ExpandedProjection | undefined
  let operations = 0, automaticCrises = 0
  let retained = false
  const dispatch = async (action: ReturnType<typeof choose> | ExpandedActionDTO): Promise<ExpandedProjection> => {
    const previous = projection
    projection = accepted(await app.dispatchAction(createTrustedExpandedAction(action))).projection.expanded
    if (projection === undefined) throw new Error('Expected expanded career projection.')
    operations += 1
    assert.equal(projection.operationId, `op:${String(operations).padStart(4, '0')}`)
    retained ||= projection.causes.length === 120
    if (action.action.kind === 'choose' && action.action.intent === 'opposition') {
      const automatic = projection.pendingEffects.filter((cause) => cause.kind === 'crisis-response' && cause.originOperationId === projection!.operationId)
      automaticCrises += automatic.length
      assert.equal(automatic.every((cause) => projection!.causes.some((entry) => entry.causeId === cause.causeId)), true)
      if (previous!.simulation.fiscal.status === 'approved') {
        assert.deepEqual(projection.pendingEffects.filter((cause) => cause.kind === 'budget-approved'), previous!.pendingEffects.filter((cause) => cause.kind === 'budget-approved'))
      }
    }
    return projection
  }
  for (let index = 0; index < firstFormation; index += 1) {
    const action = fixture.plan.actions[index]
    projection = await dispatch(index === 0 ? start('career') : choose(action.intent, action.choice))
  }
  const choices: Readonly<Record<string, string>> = { 'form-government': 'opposition', opposition: 'compromise', advance: 'month', communicate: 'facts', campaign: 'rest', next: 'continue', election: 'run' }
  for (let count = 0; count < 200 && projection?.phase !== 'complete'; count += 1) {
    const action = projection!.simulation.actions.find((candidate) => choices[candidate.intent] === candidate.choice)
    if (action === undefined) throw new Error(`Missing public opposition continuation at ${projection!.stage}`)
    projection = await dispatch(choose(action.intent, action.choice))
  }
  assert.equal(projection?.phase, 'complete')
  assert.equal(projection?.monthlyHistory.length, 36)
  assert.equal(projection?.simulation.history.length, 3)
  assert.equal(retained, true)
  assert.equal(automaticCrises > 0, true)
  app.close()
})

test('both adapters deliver full expanded command echoes and immutable public projections through both Worker seams', async () => {
  for (const mode of ['mandate', 'crisis', 'career', 'sandbox'] as const) {
    let expected: unknown
    for (const createAdapter of adapters) for (const createTransport of transports) {
      const transport = createTransport()
      const app = createAdapter({ transport })
      const snapshots = []
      const commands = [start(mode), choose()]
      for (let index = 0; index < commands.length; index += 1) {
        const value = accepted(await app.dispatchAction(createTrustedExpandedAction(commands[index])))
        const expanded = value.projection.expanded
        if (expanded === undefined) throw new Error('Expected expanded public projection.')
        assert.deepEqual(value.projection.events, [{ type: 'expanded-command', schemaVersion: 1, command: commands[index], operationId: `op:000${index + 1}`, date: expanded.date }])
        assert.equal(expanded.schemaVersion, 3)
        assert.equal(expanded.simulation.schemaVersion, 2)
        assert.equal(expanded.identity.scenarioPackId, `fictional-expanded-3.0.0-${mode}`)
        assert.equal(value.projection.campaign, undefined)
        assert.equal(value.projection.synthetic, undefined)
        assert.equal(deeplyFrozen(value.projection), true)
        assert.equal(/"(?:canonicalState|cohorts|base|seed|startDate|startDayIndex|pendingBudget|integrityRisk)":/.test(JSON.stringify(value.projection)), false)
        assert.equal(value.viewModel.date, expanded.date)
        assert.equal(value.viewModel.dayIndex, expanded.dayIndex)
        snapshots.push({ stateHash: value.stateHash, projection: value.projection, viewModel: value.viewModel })
      }
      if (expected === undefined) expected = snapshots
      else assert.deepEqual(snapshots, expected)
      assert.deepEqual(transport.receivedRequests().map((item) => item.command.payload), commands.map(({ schemaVersion, rulesId, action }) => ({ schemaVersion, rulesId, action })))
      app.close()
    }
  }
})

test('full normalized correlation accepts reordered DTO fields but rejects every changed profile or action field', () => {
  const trusted = createTrustedExpandedAction(choose())
  assert.equal(matchesExpandedAction({ action: { choice: 'balanced', intent: 'budget', kind: 'choose' }, rulesId, schemaVersion: 1, type: 'expanded-action' }, trusted), true)
  for (const input of [
    { ...choose(), rulesId: 'fictional-republic-3.2.0' }, { ...choose(), schemaVersion: 2 },
    { ...choose(), type: 'campaign-action' }, { ...choose(), effects: {} },
    choose('budget', 'growth'), choose('policy', 'stability'), start(),
  ]) assert.equal(matchesExpandedAction(input, trusted), false)
  assert.equal(matchesExpandedAction(start('career'), createTrustedExpandedAction(start())), false)
})

test('both adapters reject altered complete echoes and private fields before publishing another ready snapshot', async () => {
  const mutations: Array<(value: Record<string, any>) => void> = [
    (value) => { value.projection.events[0].command.action.choice = 'growth' },
    (value) => { value.projection.events[0].command.rulesId = 'fictional-republic-3.2.0' },
    (value) => { value.projection.events[0].command.schemaVersion = 2 },
    (value) => { value.projection.events[0].command.type = 'campaign-action' },
    (value) => { value.projection.events[0].command.action = { kind: 'start', mode: 'career', scenarioId: 'fictional-expanded-3.0.0-career' } },
    (value) => { value.projection.events[0].command.force = true },
    (value) => { value.projection.events[0].operationId = 'op:9999' },
    (value) => { value.projection.events[0].date = '1993-02-03' },
    (value) => { delete value.projection.events },
    (value) => { value.projection.events.push(clone(value.projection.events[0])) },
    (value) => { value.projection.expanded.base = { cohorts: [1] } },
    (value) => { value.projection.expanded.simulation.cohorts = [1] },
    (value) => { value.projection.expanded.identity.seed = seed },
    (value) => { value.projection.canonicalState = { seed } },
    (value) => { value.viewModel.treasury += 1 },
    (value) => { value.viewModel.paused = true },
    (value) => { value.viewModel.month = 9 },
    (value) => { value.viewModel.year = 2000 },
    (value) => { value.viewModel.seed = seed },
    (value) => { value.projection.kpis.seed = seed },
    (value) => { value.projection.deltas.integrityRisk = 5 },
    (value) => { value.projection.metrics.find((item: any) => item.id === 'finance.treasury').delta += 1 },
    (value) => { value.projection.metrics[0].validity.from = '1993-02-01' },
  ]
  for (const createAdapter of adapters) for (const mutation of mutations) {
    const transport = mutateTransport(clonedHandlerTransport(), (value) => { if (value.sequence === 2) mutation(value) })
    const app = createAdapter({ transport })
    const before = accepted(await app.dispatchAction(createTrustedExpandedAction(start())))
    const states: ApplicationState[] = []
    app.subscribe((state) => states.push(state))
    const result = await app.dispatchAction(createTrustedExpandedAction(choose()))
    assert.equal(result.ok, false)
    if (!result.ok) {
      assert.equal(result.error.code, 'BRIDGE_PROTOCOL')
      assert.deepEqual(result.state.lastViewModel, before.viewModel)
    }
    assert.equal(states.some((state) => state.status === 'ready'), false)
    app.close()
  }
})

test('both adapters reject an otherwise valid expanded response to a legacy action', async () => {
  for (const createAdapter of adapters) {
    const forgedWorker = createEngineWorkerHandler(seed, initialDate)
    const snapshot = ready(forgedWorker.handle(request(1, start()))).response
    const transport = mutateTransport(clonedHandlerTransport(), (value) => {
      if (value.kind === 'ViewModelEnvelope') {
        value.viewModel = snapshot.viewModel
        value.stateHash = snapshot.stateHash
        value.projection = snapshot.projection
      }
    })
    const app = createAdapter({ transport })
    const result = await app.dispatchAction(createTrustedAction('pause-requested', true))
    assert.equal(result.ok, false)
    if (!result.ok) assert.equal(result.error.code, 'BRIDGE_PROTOCOL')
    app.close()
  }
})

test('malformed expanded input preserves a slot, domain rejection consumes it, and retry or changed identities never add an operation', () => {
  const worker = createEngineWorkerHandler(seed, initialDate)
  const malformed = request(1, choose('budget', 'invented'))
  rejected(worker.handle(malformed), 'INVALID_COMMAND')
  const malformedShape = request(1, start())
  assert.equal(worker.handle({ ...malformedShape, command: { ...malformedShape.command, payload: { ...malformedShape.command.payload, force: true } } }), undefined)
  const early = request(1, choose())
  const earlyError = rejected(worker.handle(early), 'COMMAND_REJECTED', true)
  assert.equal(worker.handle(clone(early)), earlyError)
  const first = ready(worker.handle(request(2, start())))
  assert.equal(first.projection.expanded?.operationId, 'op:0001')
  const budget = request(3, choose())
  const budgetResult = ready(worker.handle(budget))
  assert.equal(budgetResult.projection.expanded?.operationId, 'op:0002')
  assert.equal(worker.handle(clone(budget)), budgetResult.response)
  rejected(worker.handle({ ...budget, command: { ...budget.command, payload: { ...budget.command.payload, action: choose('budget', 'growth').action } } }), 'DUPLICATE_REQUEST')
  const sameKey = request(4, choose('allocate', 'equal'), 'same-key')
  rejected(worker.handle({ ...sameKey, command: { ...sameKey.command, idempotencyKey: budget.command.idempotencyKey } }), 'DUPLICATE_REQUEST')
  assert.equal(worker.handle(budget), budgetResult.response)
  const wrongPhase = request(4, choose('election', 'run'))
  const rejection = rejected(worker.handle(wrongPhase), 'COMMAND_REJECTED', true)
  assert.equal(worker.handle(wrongPhase), rejection)
  const allocation = ready(worker.handle(request(5, choose('vote', 'submit'))))
  assert.equal(allocation.projection.expanded?.operationId, 'op:0003')
  const clean = createEngineWorkerHandler(seed, initialDate)
  ready(clean.handle(request(1, start())))
  ready(clean.handle(request(2, choose())))
  const cleanAllocation = ready(clean.handle(request(3, choose('vote', 'submit'))))
  assert.deepEqual(allocation.projection.expanded, cleanAllocation.projection.expanded)
  assert.equal(allocation.response.stateHash === cleanAllocation.response.stateHash, false)
})

test('both adapters retain the last view on domain rejection and advance the next transport slot without inventing an operation', async () => {
  for (const createAdapter of adapters) {
    const app = createAdapter({ transport: clonedHandlerTransport() })
    const before = accepted(await app.dispatchAction(createTrustedExpandedAction(start())))
    const rejectedResult = await app.dispatchAction(createTrustedExpandedAction(choose('election', 'run')))
    assert.equal(rejectedResult.ok, false)
    if (!rejectedResult.ok) {
      assert.equal(rejectedResult.error.code, 'REMOTE_ERROR')
      assert.equal(rejectedResult.state.sequence, 2)
      assert.deepEqual(rejectedResult.state.lastViewModel, before.viewModel)
    }
    const next = accepted(await app.dispatchAction(createTrustedExpandedAction(choose())))
    assert.equal(next.sequence, 3)
    assert.equal(next.projection.expanded?.operationId, 'op:0002')
    app.close()
  }
})

test('consumed expanded request identity remains reserved after response-cache eviction', () => {
  const worker = createEngineWorkerHandler(seed, initialDate)
  const original = request(1, start(), 'reserved')
  ready(worker.handle(original))
  for (let sequence = 2; sequence <= 66; sequence += 1) rejected(worker.handle(request(sequence, choose('election', 'run'))), 'COMMAND_REJECTED', true)
  rejected(worker.handle(original), 'DUPLICATE_REQUEST')
  const reusedId = request(67, choose(), 'new-key')
  rejected(worker.handle({ ...reusedId, requestId: original.requestId }), 'DUPLICATE_REQUEST')
  const next = ready(worker.handle(request(67, choose())))
  assert.equal(next.projection.expanded?.operationId, 'op:0002')
  assert.equal(next.projection.sequence, 67)
})

test('both adapters reconcile the identical complete expanded command after timeout exactly once', async () => {
  for (const createAdapter of adapters) {
    const base = clonedHandlerTransport()
    let posts = 0
    const transport: EngineWorkerTransport = {
      postMessage(message) { posts += 1; base.postMessage(message) },
      receivedRequests: () => base.receivedRequests(),
      subscribe(listener) { return base.subscribe((message) => { if (posts !== 2) listener(message) }) },
    }
    const app = createAdapter({ transport, timeoutMs: 2 })
    const before = accepted(await app.dispatchAction(createTrustedExpandedAction(start())))
    const command = createTrustedExpandedAction(choose())
    const timedOut = await app.dispatchAction(command)
    assert.equal(timedOut.ok, false)
    if (!timedOut.ok) {
      assert.equal(timedOut.error.code, 'OPERATION_INDETERMINATE')
      assert.deepEqual(timedOut.state.lastViewModel, before.viewModel)
    }
    const blocked = await app.dispatchAction(createTrustedExpandedAction(choose('budget', 'growth')))
    assert.equal(blocked.ok, false)
    if (!blocked.ok) assert.equal(blocked.error.code, 'OPERATION_INDETERMINATE')
    assert.equal(posts, 2)
    const retried = accepted(await app.dispatchAction(createTrustedExpandedAction(choose())))
    assert.equal(retried.projection.expanded?.operationId, 'op:0002')
    assert.equal(retried.sequence, 2)
    const next = accepted(await app.dispatchAction(createTrustedExpandedAction(choose('vote', 'submit'))))
    assert.equal(next.projection.expanded?.operationId, 'op:0003')
    assert.deepEqual(base.receivedRequests().map((item) => [item.requestId, item.sequence, item.command.commandId]), [
      ['request-1', 1, 'app-command-1'], ['request-2', 2, 'app-command-2'], ['request-2', 2, 'app-command-2'], ['request-3', 3, 'app-command-3'],
    ])
    app.close()
  }
})

test('one runtime never switches between expanded, campaign, synthetic or legacy domain branches', () => {
  const legacy = (sequence: number, type: string, payload: Record<string, unknown>): EngineCommandRequest => createInitialWorkerRequest({ requestId: `legacy-${sequence}`, sequence, command: createCommandEnvelope({ commandId: `legacy-${sequence}`, idempotencyKey: `legacy-${sequence}`, issuedAt: '2026-09-10T00:00:00.000Z', expectedSequence: sequence - 1, type, payload }) })
  const worker = createEngineWorkerHandler(seed, initialDate)
  ready(worker.handle(request(1, start())))
  rejected(worker.handle(legacy(2, 'campaign-action', { intent: 'start', choice: 'mandate' })), 'COMMAND_REJECTED', true)
  rejected(worker.handle(legacy(3, 'synthetic-open-agenda', {})), 'COMMAND_REJECTED', true)
  rejected(worker.handle(legacy(4, 'advance', { unit: 'day', amount: 1 })), 'COMMAND_REJECTED', true)
  rejected(worker.handle(request(5, start('career'))), 'COMMAND_REJECTED', true)
  const next = ready(worker.handle(request(6, choose())))
  assert.equal(next.projection.expanded?.operationId, 'op:0002')
  assert.equal(next.projection.expanded?.date, initialDate)
  for (const first of [
    legacy(1, 'campaign-action', { intent: 'start', choice: 'mandate' }),
    legacy(1, 'synthetic-open-agenda', {}),
    legacy(1, 'advance', { unit: 'day', amount: 1 }),
  ]) {
    const runtime = createEngineWorkerHandler(seed, initialDate)
    ready(runtime.handle(first))
    rejected(runtime.handle(request(2, start())), 'COMMAND_REJECTED', true)
  }
})
