#!/usr/bin/env -S node --experimental-strip-types

import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { performance } from 'node:perf_hooks';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createApplicationIntegration, createEngineWorkerTransport, createTrustedAction } from '../../packages/app-integration/src/index.ts';
import { parseSimulationPlan, runSimulation } from '../../packages/app-integration/src/simulation.ts';
import { chooseAction, STRATEGIES } from './strategies/index.mjs';

export const digest = (value) => `sha256:${createHash('sha256').update(JSON.stringify(value)).digest('hex')}`;
const SECTORS = Object.freeze(['banks', 'firms', 'foreign', 'government', 'households']);
const sum = (values) => values.reduce((total, value) => total + value, 0);
const unavailable = (reason) => ({ value: null, reason });

/** Independent arithmetic over public values, never the engine's conserved flag. */
export function createInvariantChecker() {
  const counts = {}; const failures = []; const months = new Set();
  let failedCount = 0; let previousCash; let previousDebt; let lastMonth = 0; let schema;
  const check = (name, condition, month = null) => {
    counts[name] = (counts[name] ?? 0) + 1;
    if (!condition) { failedCount += 1; if (failures.length < 100) failures.push({ name, month }); }
  };
  function observe(projection) {
    schema = projection.schemaVersion;
    const e = projection.economy;
    check('balance', e.balance === e.taxRevenue - e.spending);
    check('debtRatio', e.debtToGdpBps === Math.round(e.publicDebt * 10000 / e.gdp));
    if (schema !== 2) return;
    check('treasuryCash', e.treasury === e.sectorCash.government);
    check('debtBonds', e.publicDebt === e.bankGovernmentBonds);
    check('currentAccount', e.currentAccount === e.exports - e.imports);
    check('nominalGdp', e.nominalGdp === 12 * (e.consumption + e.investment + e.government + e.exports - e.imports));
    check('gdp', e.gdp === e.nominalGdp);
    check('realGdp', e.realGdp === Math.round(e.nominalGdp * 10000 / e.priceIndexBps));
    const a = projection.fiscal.accounts;
    if (a === null) { if (!previousCash) { previousCash = { ...e.sectorCash }; previousDebt = e.publicDebt; } return; }
    if (months.has(a.month)) return;
    months.add(a.month);
    check('monthSequence', a.month === lastMonth + 1, a.month); lastMonth = a.month;
    check('sectorSet', a.sectors.length === SECTORS.length && new Set(a.sectors.map((item) => item.sector)).size === SECTORS.length && a.sectors.every((item) => SECTORS.includes(item.sector)), a.month);
    check('flowIds', new Set(a.flows.map((flow) => flow.id)).size === a.flows.length, a.month);
    check('flowShape', a.flows.every((flow) => SECTORS.includes(flow.from) && SECTORS.includes(flow.to) && Number.isSafeInteger(flow.amount) && flow.amount >= 0), a.month);
    const ledger = Object.fromEntries(a.sectors.map((row) => [row.sector, row.opening]));
    for (const flow of a.flows) {
      check('ledgerFunded', Number.isSafeInteger(ledger[flow.from]) && ledger[flow.from] >= flow.amount, a.month);
      ledger[flow.from] -= flow.amount; ledger[flow.to] += flow.amount;
    }
    for (const sector of SECTORS) {
      const row = a.sectors.find((item) => item.sector === sector);
      if (!row) { check('sectorPresent', false, a.month); continue; }
      const inflows = sum(a.flows.filter((flow) => flow.to === sector).map((flow) => flow.amount));
      const outflows = sum(a.flows.filter((flow) => flow.from === sector).map((flow) => flow.amount));
      check('sectorNumbers', [row.opening, row.inflows, row.outflows, row.net, row.closing].every(Number.isSafeInteger) && row.opening >= 0 && row.closing >= 0, a.month);
      check('inflows', row.inflows === inflows, a.month);
      check('outflows', row.outflows === outflows, a.month);
      check('net', row.net === inflows - outflows, a.month);
      check('closing', row.closing === row.opening + inflows - outflows, a.month);
      check('closingCash', row.closing === e.sectorCash[sector], a.month);
      check('ledgerClosing', row.closing === ledger[sector], a.month);
      if (previousCash) check('openingContinuity', row.opening === previousCash[sector], a.month);
    }
    const opening = sum(a.sectors.map((row) => row.opening)); const closing = sum(a.sectors.map((row) => row.closing));
    check('cashBefore', a.cashBefore === opening, a.month);
    check('cashAfter', a.cashAfter === closing && a.cashAfter === sum(Object.values(e.sectorCash)), a.month);
    check('conservation', opening === closing && sum(a.sectors.map((row) => row.net)) === 0 && a.cashBefore === a.cashAfter, a.month);
    const hasFlowId = (flow, id) => flow.id === id || /^\d+-/.test(flow.id) && flow.id.replace(/^\d+-/, '') === id;
    const flowAmount = (id) => sum(a.flows.filter((flow) => hasFlowId(flow, id)).map((flow) => flow.amount));
    const revenue = sum(a.flows.filter((flow) => flow.to === 'government' && flow.kind === 'tax').map((flow) => flow.amount));
    const expenditure = sum(a.flows.filter((flow) => flow.from === 'government' && !hasFlowId(flow, 'bond-redemption')).map((flow) => flow.amount));
    check('governmentRevenue', a.governmentRevenue === revenue && revenue === e.taxRevenue, a.month);
    check('governmentExpenditure', a.governmentExpenditure === expenditure && expenditure === e.spending, a.month);
    check('governmentBalance', a.governmentBalance === revenue - expenditure && a.governmentBalance === e.balance, a.month);
    check('borrowing', a.borrowing === flowAmount('bond-issue'), a.month);
    check('debtRepayment', a.debtRepayment === flowAmount('bond-redemption'), a.month);
    check('interest', a.interest === flowAmount('debt-interest'), a.month);
    const disposableIncome = flowAmount('wages') + flowAmount('dividends') + flowAmount('benefits') - flowAmount('income-tax');
    check('disposableIncome', a.disposableIncome === disposableIncome && e.disposableIncome === disposableIncome, a.month);
    check('foreignCashChange', a.foreignCashChange === e.imports - e.exports && a.foreignCashChange === a.sectors.find((row) => row.sector === 'foreign')?.net, a.month);
    if (previousDebt !== undefined) check('debtContinuity', e.publicDebt - previousDebt === a.borrowing - a.debtRepayment, a.month);
    previousCash = { ...e.sectorCash }; previousDebt = e.publicDebt;
  }
  return {
    observe,
    result: () => ({ status: failedCount === 0 ? 'passed' : 'failed', passed: sum(Object.values(counts)) - failedCount, failed: failedCount, counts, failures, failuresTruncated: failedCount > failures.length, monthlyAccounts: schema === 2 ? { value: months.size, reason: null, months: [...months].sort((a, b) => a - b) } : unavailable('Public campaign schema 1 has no monthly accounts.') }),
  };
}

function distribution(regions, key) {
  const values = regions.map((region) => region[key]); const mean = sum(values) / values.length;
  return { minimum: Math.min(...values), maximum: Math.max(...values), mean, range: Math.max(...values) - Math.min(...values), populationWeightedMean: sum(regions.map((region) => region[key] * region.population)) / sum(regions.map((region) => region.population)) };
}
export function extractMetrics(initial, final, actionCount, fallbackCount) {
  if (!final) return null;
  const v2 = final.schemaVersion === 2;
  const regions = v2 ? final.regions.map((region) => {
    const before = initial.regions.find((entry) => entry.id === region.id);
    return { ...region, change: { services: region.services - before.services, prosperity: region.prosperity - before.prosperity, allocationBps: region.allocationBps - before.allocationBps, lastInvestment: region.lastInvestment - before.lastInvestment } };
  }) : null;
  return {
    projectionSchemaVersion: final.schemaVersion, actionCount, fallbackCount, date: final.date, round: final.round, totalRounds: final.totalRounds,
    goals: v2 ? { value: final.goals, reason: null } : unavailable('Public campaign schema 1 has no goals.'),
    seats: final.election?.seats ?? null, votesBps: final.election?.votes ?? null,
    electionUnavailableReason: final.election === null ? 'No election has been observed.' : null,
    debtToGdpBps: final.economy.debtToGdpBps, publicDebt: final.economy.publicDebt, gdp: final.economy.gdp,
    realGdp: v2 ? { value: final.economy.realGdp, reason: null } : unavailable('Public campaign schema 1 has no real GDP.'),
    inflationBps: final.economy.inflationBps, unemploymentBps: final.economy.unemploymentBps, balance: final.economy.balance,
    treasury: final.economy.treasury, services: final.society.services, trust: final.society.trust, approval: final.society.approval,
    regions: v2 ? { value: regions, reason: null, distribution: { services: distribution(final.regions, 'services'), prosperity: distribution(final.regions, 'prosperity'), investment: distribution(final.regions, 'lastInvestment') } } : unavailable('Public campaign schema 1 has no regions.'),
    ending: v2 ? final.ending : final.phase === 'complete' && final.election ? { result: final.election.winner === 'player' ? 'victory' : 'defeat', reason: final.election.reason } : null,
  };
}

export function compareReplay(trace, finalProjection, replay) {
  return { trace: isDeepStrictEqual(trace, replay.trace), finalProjection: isDeepStrictEqual(finalProjection, replay.projection) };
}

export async function runBenchmarkJob(job) {
  if (!STRATEGIES.some((entry) => entry.id === job.strategy) || !Number.isInteger(job.maxActions) || job.maxActions < 1 || job.maxActions > 2048) throw new TypeError('Invalid benchmark job.');
  const origin = parseSimulationPlan({ schemaVersion: 1, seed: job.seed, initialDate: job.initialDate, actions: [{ intent: 'start', choice: job.mode }] });
  const app = createApplicationIntegration({ transport: createEngineWorkerTransport({ seed: job.seed, initialDate: job.initialDate }) });
  const actions = []; const trace = []; const invariants = createInvariantChecker();
  let projection; let initial; let next = origin.actions[0]; let status = 'action-limit'; let failure = null; let fallbackCount = 0;
  const generationStart = performance.now();
  try {
    while (actions.length < job.maxActions) {
      actions.push({ intent: next.intent, choice: next.choice });
      const result = await app.dispatchAction(createTrustedAction('campaign-action', next.intent, next.choice));
      if (!result.ok) { status = 'rejected'; failure = { index: actions.length - 1, code: result.error.code, message: result.error.message }; break; }
      projection = result.value.projection.campaign;
      if (!projection) throw new Error('Accepted action lacked public projection.');
      initial ??= projection;
      trace.push({ index: actions.length - 1, ...next, stateHash: result.value.stateHash, date: projection.date });
      invariants.observe(projection);
      if (projection.phase === 'complete') { status = 'completed'; break; }
      const selection = chooseAction(job.strategy, projection);
      if (selection.action === null) { status = 'no-action'; failure = { index: actions.length, code: 'NO_AVAILABLE_ACTION' }; break; }
      if (selection.fallback) fallbackCount += 1;
      next = selection.action;
    }
  } finally { app.close(); }
  const generationMs = performance.now() - generationStart;
  const plan = parseSimulationPlan({ ...origin, actions });
  const replayStart = performance.now(); const replay = await runSimulation(plan); const replayMs = performance.now() - replayStart;
  const comparison = compareReplay(trace, projection, replay);
  const checks = invariants.result();
  const replayPassed = comparison.trace && comparison.finalProjection && replay.status === (status === 'completed' ? 'completed' : status === 'rejected' ? 'rejected' : 'paused');
  const generationStatus = status;
  if (!replayPassed) status = 'replay-failed';
  else if (checks.status !== 'passed') status = 'invariant-failed';
  return {
    result: { status, generationStatus, failure, plan, acceptedActionCount: trace.length, rejectedActionCount: generationStatus === 'rejected' ? 1 : 0,
      traceDigest: digest(trace), finalHash: trace.at(-1)?.stateHash ?? null, finalProjectionDigest: projection ? digest(projection) : null,
      checks: { replay: { status: replayPassed ? 'passed' : 'failed', ...comparison, statusMatches: replay.status === (generationStatus === 'completed' ? 'completed' : generationStatus === 'rejected' ? 'rejected' : 'paused') }, invariants: checks },
      metrics: extractMetrics(initial, projection, trace.length, fallbackCount) },
    performance: { generationMs, replayMs, maxRSS: { value: process.resourceUsage().maxRSS, unit: 'KiB', scope: 'isolated-child-process-high-water-mark' } },
  };
}

if (process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { process.stdout.write(`${JSON.stringify(await runBenchmarkJob(JSON.parse(process.argv[2])))}\n`); }
  catch { process.stderr.write('Benchmark child failed.\n'); process.exitCode = 1; }
}
