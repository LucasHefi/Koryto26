#!/usr/bin/env -S node --experimental-strip-types

import { closeSync, constants, fstatSync, openSync, readSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import { createApplicationIntegration, createEngineWorkerTransport, createTrustedAction } from '../../packages/app-integration/src/index.ts';
import { MAX_SIMULATION_ACTIONS, parseSimulationPlan, runSimulation } from '../../packages/app-integration/src/simulation.ts';

export const MAX_PLAN_BYTES = 2 * 1024 * 1024;
export const DEMO_MODES = Object.freeze(['standard', 'mandate', 'crisis', 'career', 'sandbox']);
const DEFAULT_SEED = 260426;
const DEFAULT_DATE = '1993-02-02';
const DEMO_STRATEGY = Object.freeze({
  id: 'fictional-public-services-v1',
  label: 'Fiktivní ukázka: veřejné služby a otevřená komunikace',
});

const HELP = `Koryto26 — offline simulace bez serveru

Použití:
  node --experimental-strip-types tools/simulation/run.mjs --demo <standard|mandate|crisis|career|sandbox> [--seed <integer>] [--date <YYYY-MM-DD>]
  node --experimental-strip-types tools/simulation/run.mjs --plan <soubor.json>
  node --experimental-strip-types tools/simulation/run.mjs --help

--demo  Výslovně fiktivní strategie „veřejné služby a otevřená komunikace“.
        Automatické volby platí pouze pro ukázku, nejsou rozhodnutí hráče.
--seed  Nezáporné bezpečné celé číslo; výchozí ${DEFAULT_SEED}.
--date  Počáteční datum; výchozí ${DEFAULT_DATE}. Nejde o historická data.
--plan  Přehraje explicitní JSON plán, nejvýše ${MAX_PLAN_BYTES} bajtů a ${MAX_SIMULATION_ACTIONS} akcí.
        --seed a --date se s --plan nekombinují; původ běhu je v plánu.

Výsledek: JSON na stdout (plan, trace se stateHash, veřejná projection, status).
Status completed = konec hry; paused = konec plánu před koncem hry.
Exit 0 = completed/paused, 1 = rejected, 2 = neplatný vstup nebo chyba CLI.
Report není uložená hra. Pro replay uložte pouze jeho pole plan.
`;

function parseArgs(args) {
  if (args.length === 1 && (args[0] === '--help' || args[0] === '-h')) return { help: true };
  const options = {};
  for (let index = 0; index < args.length; index += 2) {
    const flag = args[index];
    if (!['--demo', '--plan', '--seed', '--date'].includes(flag)) throw new Error('Neznámý argument. Použijte --help.');
    if (Object.hasOwn(options, flag)) throw new Error('Argument nelze opakovat. Použijte --help.');
    const value = args[index + 1];
    if (value === undefined || value.length === 0 || value.startsWith('--')) throw new Error('Argument vyžaduje hodnotu. Použijte --help.');
    options[flag] = value;
  }
  if (Object.hasOwn(options, '--demo') === Object.hasOwn(options, '--plan')) throw new Error('Zvolte právě jeden z argumentů --demo nebo --plan.');
  if (options['--plan'] !== undefined) {
    if (options['--seed'] !== undefined || options['--date'] !== undefined) throw new Error('--plan nelze kombinovat s --seed nebo --date.');
    return { planPath: options['--plan'] };
  }
  if (!DEMO_MODES.includes(options['--demo'])) throw new Error('Neplatný režim ukázky. Použijte --help.');
  const rawSeed = options['--seed'];
  if (rawSeed !== undefined && (!/^\d+$/.test(rawSeed) || !Number.isSafeInteger(Number(rawSeed)))) throw new Error('--seed musí být nezáporné bezpečné celé číslo.');
  return { mode: options['--demo'], seed: rawSeed === undefined ? DEFAULT_SEED : Number(rawSeed), initialDate: options['--date'] ?? DEFAULT_DATE };
}

/** Read at most limit + 1 bytes, including if a regular file grows after stat. */
function readPlan(path) {
  let descriptor;
  try {
    // Nonblocking open avoids hanging on a FIFO masquerading as a plan file.
    descriptor = openSync(path, constants.O_RDONLY | constants.O_NONBLOCK);
    const stat = fstatSync(descriptor);
    if (!stat.isFile()) throw new Error('PLAN_NOT_FILE');
    if (stat.size > MAX_PLAN_BYTES) throw new Error('PLAN_TOO_LARGE');
    const buffer = Buffer.alloc(MAX_PLAN_BYTES + 1);
    let length = 0;
    while (length < buffer.length) {
      const count = readSync(descriptor, buffer, length, buffer.length - length, null);
      if (count === 0) break;
      length += count;
    }
    if (length > MAX_PLAN_BYTES) throw new Error('PLAN_TOO_LARGE');
    try {
      return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(buffer.subarray(0, length)));
    } catch {
      throw new Error('PLAN_INVALID_JSON');
    }
  } catch (error) {
    if (error.message === 'PLAN_TOO_LARGE') throw new Error(`Plán překračuje limit ${MAX_PLAN_BYTES} bajtů.`);
    if (error.message === 'PLAN_NOT_FILE') throw new Error('Plán musí být běžný soubor.');
    if (error.message === 'PLAN_INVALID_JSON') throw new Error('Plán musí obsahovat platný JSON v UTF-8.');
    // Filesystem diagnostics can include private absolute paths.
    throw new Error('Soubor plánu nelze přečíst.');
  } finally {
    if (descriptor !== undefined) closeSync(descriptor);
  }
}

/** Demo-only policy, based exclusively on the same public choices as the UI. */
function demoChoice(projection) {
  const policy = projection.schemaVersion === 1 ? 'investment'
    : projection.levels.education < 2 ? 'education'
    : projection.levels.investment < 2 ? 'investment' : 'maintain';
  const preferred = {
    budget: projection.mode === 'crisis' ? 'prudent' : 'balanced', allocate: 'need', policy,
    amend: 'balanced', negotiate: 'birch:services', vote: 'submit',
    institution: projection.stage === 'court' ? 'review' : 'accept',
    'respond-event': 'transparent', advance: 'month', communicate: 'facts',
    campaign: projection.career?.resources < 10 ? 'rest' : 'research',
    next: 'continue', election: 'run', 'form-government': 'birch:services', opposition: 'oversight',
  };
  return projection.actions.find((action) => action.intent === 'respond-event' && action.choice === preferred[action.intent])
    ?? projection.actions.find((action) => action.choice === preferred[action.intent]);
}

export async function createDemoPlan(mode, seed = DEFAULT_SEED, initialDate = DEFAULT_DATE) {
  if (!DEMO_MODES.includes(mode)) throw new Error('Neplatný režim ukázky.');
  const initialPlan = parseSimulationPlan({ schemaVersion: 1, seed, initialDate, actions: [{ intent: 'start', choice: mode }] });
  const app = createApplicationIntegration({ transport: createEngineWorkerTransport({ seed, initialDate }) });
  const actions = [];
  let next = initialPlan.actions[0];
  try {
    while (actions.length < MAX_SIMULATION_ACTIONS) {
      const result = await app.dispatchAction(createTrustedAction('campaign-action', next.intent, next.choice));
      if (!result.ok) throw new Error(`Ukázková strategie byla odmítnuta u akce ${actions.length}.`);
      actions.push({ intent: next.intent, choice: next.choice });
      const projection = result.value.projection.campaign;
      if (projection === undefined) throw new Error('Chybí veřejná projekce ukázky.');
      if (projection.phase === 'complete') return parseSimulationPlan({ ...initialPlan, actions });
      next = demoChoice(projection);
      if (next === undefined) throw new Error('Ukázková strategie nemá odpovídající veřejnou volbu.');
    }
    throw new Error(`Ukázková strategie překročila limit ${MAX_SIMULATION_ACTIONS} akcí.`);
  } finally {
    app.close();
  }
}

async function main(args) {
  try {
    const options = parseArgs(args);
    if (options.help) { process.stdout.write(HELP); return 0; }
    const plan = options.planPath === undefined
      ? await createDemoPlan(options.mode, options.seed, options.initialDate)
      : parseSimulationPlan(readPlan(options.planPath));
    const report = await runSimulation(plan);
    const output = options.planPath === undefined ? { ...report, demo: { ...DEMO_STRATEGY, mode: options.mode } } : report;
    process.stdout.write(`${JSON.stringify(output, null, 2)}\n`);
    if (report.status === 'rejected') {
      process.stderr.write(`Simulace odmítla akci ${report.failure.index} (${report.failure.code}). Podrobnosti jsou v JSON reportu.\n`);
      return 1;
    }
    return 0;
  } catch (error) {
    process.stderr.write(`Chyba simulace: ${error instanceof Error ? error.message : 'Neočekávaná chyba.'}\n`);
    return 2;
  }
}

if (process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) process.exitCode = await main(process.argv.slice(2));
