# Koryto26 — mapa repozitáře proti auditované specifikaci

> **Current-state supersession:** This is a historical point-in-time reconciliation. For the fresh post-runtime state, read `docs/audit/current-state-2026-08-13.md`. Earlier statements about missing Git metadata, missing Dexie, missing runtime save wiring, or pre-runtime package inventory are preserved as historical evidence and are not current claims.

> **Typ dokumentu:** read-only repository map / specification audit
> **Aktivní strom:** `/home/jolanda/Projekty/Koryto26`
> **Audit zachycen:** `2026-08-13` (current-tree reconciliation po pozdních batchích)
> **Rozhodnutí o hranici:** `docs/adr/0001-target-architecture.md`
> **Auditovaná specifikace:** `/home/jolanda/Stažené/KORYTO26-specifikace-v2.md`
> **Starý strom:** `/home/jolanda/Projekty/Koryto` — pouze reference, nebyl měněn

## 1. Jak číst stavové značky

- **CONFIRMED** — přítomnost kontraktu nebo zdrojové implementace je potvrzena přesnou cestou; pokud je uveden test, byl skutečně spuštěn a jeho exit code je uveden níže.
- **PARTIAL** — část kontraktu existuje, ale chybí integrace, rozsah nebo požadovaná runtime/platformní validace.
- **OPEN** — proti požadavku není v aktuálním stromu nalezena dokončená implementace nebo nebyl proveden potřebný gate; nejde o tvrzení, že neprovedený gate selhal.
- **BLOCKED** — ověření nebo požadovaný kus je blokován konkrétní chybějící předpokladem (např. chybějící zdrojový soubor, package manager nebo Git metadata).

Přítomnost souboru sama o sobě není důkaz splnění verification gate. Toto pravidlo je výslovně uvedeno v ADR na `docs/adr/0001-target-architecture.md:179-221`.

## 2. Zdroj pravdy a hranice auditu

### 2.1 Specifikace

Auditovaná specifikace v2 je `/home/jolanda/Stažené/KORYTO26-specifikace-v2.md`:

- verze 2.0, datum auditu 12. srpna 2026, platformy web/PWA/Android a offline-first/mobile-first režim (`:1-9`);
- závazná architektura React + TypeScript + Vite, Capacitor, čistý TypeScript engine ve Web Workeru, bez backendu pro základní hru, IndexedDB/Dexie, hash routing, deterministický scheduler a odstranění povinného 3D core (`:17-32`);
- navržená struktura repozitáře a doménové hranice (`:315-386`);
- engine požadavky, temporal data, ScenarioPack/RulePack, scheduler, RNG, explainability a worker protocol (`:390-557`);
- persistence, PWA/Apache/Android, výkonové rozpočty, datová pipeline a testovací strategie (`:1733-2087`);
- fáze 0–2, které jsou pro tento strom nejbližší auditované greenfield lanes (`:2181-2216`).

### 2.2 Repo ADR

`docs/adr/0001-target-architecture.md` je v novém stromu přijímaný architektonický záznam. Výslovně říká, že popisuje cílovou hranici, nikoli hotovou implementaci (`:1-27`), a odděluje verification gates (`:179-194`) od OPEN/PARTIAL hranic (`:196-212`).

### 2.3 Reference-only strom

`/home/jolanda/Projekty/Koryto` byl použit jen jako referenční kontext při čtení:

- `/home/jolanda/Projekty/Koryto/REFACTORING_SPEC.md`;
- `/home/jolanda/Projekty/Koryto/docs/architecture/spec-compliance-audit.md`.

Do starého stromu nebylo zapisováno. Protože ani nový, ani starý kořen nemá `.git`, nelze pro ně tvrdit Git status/branch/HEAD. Stav Git je popsán samostatně v §7.

## 3. Point-in-time inventura skutečného stromu

### 3.1 Kořenové cesty

| Cesta | Stav | Evidence |
|---|---|---|
| `apps/game/` | CONFIRMED | React/Vite aplikace: `package.json`, `vite.config.ts`, `index.html`, `src/main.tsx`, test a CSS. |
| `packages/` | CONFIRMED | Balíčky `engine-core`, `historical-data`, `persistence`, `pwa`, `replay`, `rng`, `save-io`, `scheduler`, `shared`, `worker-bridge`. |
| `tests/characterization/` | CONFIRMED | Charakterizační testy a `STATUS.md`/`README.md`; manifest nemá name ani scripts. |
| `tests/golden-replays/` | CONFIRMED | `basic-replay.json`, replay test a prázdný minimální manifest bez scripts. |
| `tools/baseline/` | CONFIRMED | `baseline.mjs`, fixture a test schématu. Není to nový `tools/audit/` script. |
| `docs/adr/0001-target-architecture.md` | CONFIRMED | Repo-level cílová architektura a výslovné non-goals. |
| `scenario-packs/` | OPEN | Ve snapshotu nebyl nalezen adresář ani distribuovaný pack. |
| `android/` | BLOCKED | Ve snapshotu nebyl nalezen Capacitor/Android projekt. |
| `pnpm-lock.yaml` | CONFIRMED | Root lockfile existuje a má `lockfileVersion: '9.0'`. |

Inventura vynechává generované/instalační stromy `node_modules/`, `dist/` a `.vite/`, protože jejich přítomnost není důkazem aktuálního source/provenance buildu. V kořeni skutečně existují mimo jiné `apps/game/dist/` a `packages/shared/dist/`, ale jsou ignorované přes `.gitignore:1-3`.

### 3.2 Package manifests a registrace workspace

Zdroj: `package.json:1-11`, `pnpm-workspace.yaml:1-2` a jednotlivé manifesty níže.

| Manifest | package name | Scripts / pozorování |
|---|---|---|
| `package.json` | `koryto26` | `build`, `test`, `typecheck`; všechny delegují přes `corepack pnpm` na `@koryto26/game`. |
| `apps/game/package.json` | `@koryto26/game` | `build: vite build`, `test: node --test src/shell.test.ts`, `typecheck: tsc --noEmit`; React 19/Vite 6/TypeScript 5 deklarované jako caret závislosti. |
| `packages/engine-core/package.json` | `@koryto26/engine-core` | `test: vitest run`, `typecheck`; závisí na `@koryto26/shared: workspace:*`. |
| `packages/shared/package.json` | `@koryto26/shared` | `build`, `test`, `typecheck`; exportuje `./dist/index.js`. |
| `packages/rng/package.json` | `@koryto/rng` | `test`, `typecheck`; **namespace se liší od `@koryto26/*`**. |
| `packages/scheduler/package.json` | `@koryto/scheduler` | `test`, `typecheck`; **namespace se liší od `@koryto26/*`**. |
| `packages/replay/package.json` | `@koryto26/replay` | `test`, `typecheck`; test ukazuje mimo balíček na `../../tests/golden-replays/replay.test.ts`. |
| `packages/persistence/package.json` | `@koryto26/persistence` | `test`, `typecheck`; v manifestu nejsou runtime dependencies. |
| `packages/save-io/package.json` | `@koryto26/save-io` | `test`, `typecheck`; v manifestu nejsou runtime dependencies. |
| `packages/historical-data/package.json` | `@koryto26/historical-data` | `test`, `typecheck`; v manifestu nejsou runtime dependencies. |
| `packages/pwa/package.json` | `@koryto26/pwa` | `test`, `typecheck`; v manifestu nejsou runtime dependencies. |
| `packages/worker-bridge/package.json` | `@koryto26/worker-bridge` | `test`, `typecheck`; manifest, protocol/transport/client source a test existují. |
| `tests/characterization/package.json` | bez `name` | pouze `private`/`type`, žádný script. |
| `tests/golden-replays/package.json` | bez `name` | pouze `private`/`type`, žádný script. |

**Registrace:** `pnpm-workspace.yaml:1-4` registruje `apps/*`, `packages/*` a `tests/*`. Fresh `corepack pnpm -r list --depth -1 --json` potvrdil **41 named projects**; test-only `tests/characterization` a `tests/golden-replays` zůstávají bez package name/scripts a proto se nespouštějí jako named package.

**Reprodukovatelnost:** root deklaruje `packageManager: pnpm@9.15.9`, `corepack pnpm --version` vrací **9.15.9** a lockfile existuje. Standalone `pnpm` bez Corepack shim může být v PATH nedostupný; kanonické current-tree příkazy používají `corepack pnpm`.

## 4. Implementované greenfield lanes

### 4.1 Engine-core walking skeleton — CONFIRMED / PARTIAL

Zdroj: `packages/engine-core/src/index.ts:1-368`, test: `packages/engine-core/tests/engine-core.test.ts:1-108`.

Potvrzeno:

- čistý TypeScriptový zdroj bez importu Reactu, DOM, Capacitoru nebo Dexie;
- `CanonicalState` zatím obsahuje pouze `schemaVersion`, `seed`, `date`, `dayIndex`, `paused`, `treasury` (`:14-21`);
- příkazy `advance`, `adjust-treasury`, `set-paused` (`:23-36`, aplikace `:125-165`);
- ISO kalendář, snapshot a deterministický `fnv1a64` hash (`:167-203`, `:361-368`);
- invarianty a reject/fail-closed chování (`:205-270`).

**PARTIAL proti specifikaci:** jde o walking skeleton, nikoli o doménový engine. Neobsahuje politiky, ekonomiku, veřejné finance, zákony, volby, ČNB, média, integritu, AI, krize, ScenarioPack runtime ani PlayerKnowledgeState v rozsahu specifikace `KORYTO26-specifikace-v2.md:390-557` a `:561-1530`.

### 4.2 Deterministický scheduler — CONFIRMED / PARTIAL

Zdroj: `packages/scheduler/src/index.ts:1-505`, test: `packages/scheduler/test/scheduler.test.ts:1-...`.

Potvrzeno zdrojově a testem:

- cadence `instant`, `daily`, `weekly`, `monthly`, `quarterly`, `annual`, `scheduled` (`:9-66`);
- deklarované závislosti `after`, detekce cyklů a stabilní topologické pořadí (`:134-225`);
- krokové, batch a fast-forward/simulate API (`:272-323`);
- nezávislost výsledku na `framesPerSecond` v čistém API (`:314-321`);
- kalendářní aritmetika bez host clock/timezone (`:238-245`, komentář `:482-490`).

**PARTIAL:** chybí napojení na skutečné doménové systémy, command/event pipeline, pause/cancel/backpressure kontrakt, worker runtime a specifikační systémové fáze. To odpovídá `docs/adr/0001-target-architecture.md:203`.

### 4.3 Seedovaný RNG — CONFIRMED / PARTIAL

Zdroj: `packages/rng/src/index.ts:1-194`, test: `packages/rng/test/rng.test.ts:1-...`, dokumentace: `packages/rng/README.md:1-41`.

Potvrzeno: namespaced streamy, xorshift32, seed derivation přes FNV-1a, `nextUint32`/`nextFloat`/`nextInt`, serializace a restore checkpointu.

**PARTIAL:** není doloženo použití ve skutečných politických/ekonomických/eventových systémech ani cross-runtime shoda web/Android. Specifikace požaduje root seed a oddělené streamy pro subsystémy (`KORYTO26-specifikace-v2.md:507-519`).

### 4.4 Shared contracts a units — CONFIRMED / PARTIAL

Zdroje: `packages/shared/src/contracts.ts:1-253`, `packages/shared/src/units.ts:1-76`, `packages/shared/src/json.ts`, `packages/shared/src/result.ts`, `packages/shared/src/identifiers.ts`.

Potvrzeno: validované `EngineCommand`, `DomainEvent`, `TickResult`, `ViewModelEnvelope`; JSON-safe payloady; `Halere`, `BasisPoints` a `NonNegativeInteger` typové značky; fail-closed Result/error model.

**PARTIAL:** `packages/shared` není v workspace globs, jeho manifest exportuje `dist`, zatímco `engine-core` používá lokální type-only shim. Z toho nelze tvrdit funkční integrovaný package graph bez opravy workspace/lockfile hranice.

### 4.5 Replay a golden fixture — CONFIRMED / PARTIAL

Zdroje: `packages/replay/src/canonical-json.ts:1-85`, `packages/replay/src/hash.ts:1-100`, `packages/replay/src/replay.ts:1-149`, fixture `tests/golden-replays/basic-replay.json`, test `tests/golden-replays/replay.test.ts:1-...`.

Potvrzeno přímým testem: canonical JSON nezávislý na pořadí klíčů, SHA-256 state hash, checkpoint comparison, mismatch detail a headless replay.

**PARTIAL:** fixture je obecný testovací replay; není napojen na historický ScenarioPack hash, skutečný doménový engine ani web/Android parity gate.

### 4.6 Save, persistence a migrations — CONFIRMED / PARTIAL

Zdroje:

- `packages/save-io/src/schema.ts:1-103`, `codec.ts:1-150`, `checksum.ts:1-102`, `migrations.ts:1-122`;
- `packages/persistence/src/index.ts:1-446`;
- testy `packages/save-io/test/save-io.test.ts` a `packages/persistence/tests/persistence.test.ts`.

Potvrzeno zdrojově/testy: JSON-safe save boundary, checksum validation, explicit versioning, forward-only migration registry, backup-before-replace hook, in-memory repository, corrupt-record filtering a serializovaný autosave policy.

**PARTIAL / odchylka:** existují dvě odlišné save reprezentace:

- `save-io` používá `format: koryto-save`, `formatVersion`, payload a `sha-256` checksum;
- `persistence` používá `SaveEnvelope` se `schemaVersion`, `engineVersion`, `scenarioPackHash`, `rulePackVersion`, `gameDate`, `rootSeed`, snapshotem, commands a vlastním `fnv1a64` checksumem.

Specifikace požaduje jeden verzovaný save kontejner s pack ID/hash, snapshotem, command logem, checksumem a migracemi (`KORYTO26-specifikace-v2.md:1733-1787`). IndexedDB/Dexie adaptér, sloty, import/export file API a Android file adapter ve stromu potvrzeny nejsou.

### 4.7 Historical data boundary — CONFIRMED / OPEN

Zdroje: `packages/historical-data/src/types.ts:1-113`, `validation.ts:1-377`, `runtime-loader.ts:1-23`, test `packages/historical-data/test/historical-data.test.ts`.

Potvrzeno: `ScenarioPack`, `ScenarioPackManifest`, `RulePack`, source provenance, temporal facts, cutoff validation, known-source reference validation, checksum/signature metadata a runtime loader bez síťového fetchování (`runtime-loader.ts:5-10`).

**OPEN:** nebyl nalezen skutečný `scenario-packs/` obsah, ETL konektory, scenario compiler, archiv raw vstupů, licence ani podepsaný distribuovaný pack. Implementace je boundary/schema lane, nikoli historická hra.

### 4.8 PWA policy and browser adapter — CONFIRMED / PARTIAL

Zdroje: `packages/pwa/src/manifest.ts`, `offline-shell.ts`, `cache-policy.ts`, `update-machine.ts`, test `packages/pwa/test/pwa.test.ts`.

Potvrzeno jako framework-agnostic policy: app-shell/install precache rozhodnutí, on-demand scenario cache, save-data mimo Cache Storage a update aktivace až po potvrzení save.

**CONFIRMED:** `apps/game/public/manifest.webmanifest`, `icon-192.svg`, `icon-512.svg` a `sw.js` jsou připojené přes `apps/game/index.html` a `apps/game/src/main.tsx`; fresh isolated Firefox potvrdil manifest HTTP 200, aktivní registration, cache `koryto26-app-shell-v1`, shell cache entries a offline reload.

**PARTIAL:** `packages/pwa` zůstává framework-agnostic policy boundary a UI zatím nemá save-backed confirmation surface pro čekající worker. Browser evidence proto neuzavírá update UX, target installability ani Android/native acceptance.

### 4.9 Worker bridge — CONFIRMED / PARTIAL

Zdroje: `packages/worker-bridge/src/index.ts:1-3`, `protocol.ts:1-329`, `transport.ts:1-7`, `client.ts:1-217`, test `packages/worker-bridge/test/worker-bridge.test.ts:1-139`.

Potvrzeno přímým testem: versioned request/response envelopes, command validation, JSON-safe payload validation, correlation/sequence checks, out-of-order rejection, error envelopes a snapshot-only projection bez přenosu canonical state. Test skončil exit code **0**.

**PARTIAL proti specifikaci:** `apps/game` nyní používá `createApplicationIntegration()` a `createEngineWorkerTransport()` přes `worker-runtime.ts`; fresh UI/test flow a error path jsou ověřené. Aktuální transport je však in-process synchronní transport — v produkčním browser bundle nebyl doložen dedicated `new Worker()`/`MessagePort` adapter.

### 4.10 Game UI shell — CONFIRMED / PARTIAL

Zdroje: `apps/game/index.html:1-14`, `apps/game/src/main.tsx:1-60`, `apps/game/src/styles.css`, `apps/game/src/shell.test.ts:1-16`.

Potvrzeno: React mount point, mobile viewport meta, Vite entrypoint a renderovaný mobile-first shell. Test shellu skončil exit code **0**.

**PARTIAL:** `apps/game` má vertical slice a worker-backed in-process application flow přes `worker-runtime.ts`, včetně explicitní error cesty a briefing → agenda → coalition → legislation → implementation → media → election testu. Stále chybí dedicated browser Worker/MessagePort runtime, IndexedDB/Dexie adapter a plná browser/native/PWA acceptance evidence; package dependencies jsou řešeny relativními source importy, nikoli manifest dependencies.

## 5. Shoda s auditovanou specifikací

| Oblast specifikace | Stav | Aktuální evidence a odchylka |
|---|---|---|
| React + TypeScript + Vite UI | PARTIAL | `apps/game/` existuje a shell test prochází; vertical slice a in-process application flow jsou ověřené, ale dedicated browser Worker, plná routovací/browser acceptance a release runtime evidence chybí. Spec: `KORYTO26-specifikace-v2.md:17-27`, `:264-286`. |
| Capacitor Android shell | BLOCKED | Chybí `android/`, `capacitor.config.*`, `@capacitor/*` manifesty a Android build/smoke evidence. Spec: `:40-45`, `:1853-1868`. |
| Čistý engine oddělený od UI | CONFIRMED / PARTIAL | `packages/engine-core/src/index.ts` nemá UI importy a má testy; canonical state je ale jen skeleton. Spec: `:46-56`, `:390-410`. |
| Dedikovaný Web Worker + typed bridge | PARTIAL | Typed bridge/application flow je zapojený přes `apps/game/src/worker-runtime.ts`; transport je však in-process a v `apps/game` nebyl doložen dedicated browser Worker/MessagePort instantiation. Spec: `:46-56`, `:321-329`. |
| Bez backendu pro MVP | CONFIRMED (scope) | V aktivním stromu nebyl nalezen server/API balík; fresh isolated Firefox offline reload gate PASS. Spec: `:58-62`. |
| IndexedDB/Dexie persistence port | PARTIAL | Port/in-memory repository a save validation existují v `packages/persistence`; žádný IndexedDB/Dexie adaptér ani Dexie dependency nebyly nalezeny. Spec: `:64-76`, `:1768-1779`. |
| Hash routing / Apache podadresář | PARTIAL | `apps/game/vite.config.ts:7` nastavuje `base: './'`; fresh local `tools/apache-smoke/smoke.py` PASS pro `/game`, hash route a relative assets. Skutečný Apache/remote deployment není doložen. Spec: `:78-86`, `:1825-1838`. |
| Jeden dist pro web/PWA/Android | PARTIAL | Fresh `apps/game` build, isolated Firefox browser shell/visual/PWA offline smoke and local subpath smoke PASS; save-envelope/update controller has focused PASS, but second-worker browser activation, dist provenance and Android shell stále chybí. Spec: `:88-92`, `:1791-1805`. |
| Scheduler více frekvencí | CONFIRMED / PARTIAL | `packages/scheduler/src/index.ts` implementuje cadence, dependency graph, batch/fast-forward; není připojen k doménovému engine. Spec: `:94-107`, `:412-436`. |
| Seedovaný RNG | CONFIRMED / PARTIAL | `packages/rng` má namespaced xorshift32 streamy a checkpoint; není použit v plné simulaci ani cross-platform parity. Spec: `:98-105`, `:507-519`. |
| Jednotky/numerická stabilita | PARTIAL | `packages/shared/src/units.ts` má bezpečné haléře/basis points; chybí doménové rounding/residual pravidla a charakterizace přes celou simulaci. Spec: `:498-505`. |
| Worker command/event/view-model protocol | PARTIAL | `packages/shared/src/contracts.ts`, `packages/worker-bridge`, `packages/app-integration` a `apps/game/src/worker-runtime.ts` poskytují typed bridge/application flow; dedicated browser Worker runtime a native transport nejsou doloženy. Spec: `:438-468`. |
| Application vertical slice | PARTIAL | `packages/app-integration/src/vertical-slice.ts` a `apps/game/src/worker-runtime.ts` poskytují deterministic phase adapter/worker-backed in-process flow; `packages/app-integration` má fresh 9/9 package tests. Browser Worker/MessagePort, persistence/PWA ports a plná native/runtime acceptance nejsou doloženy. |
| Stock-flow economics | PARTIAL | `packages/economy-stockflow/src/index.ts` implementuje deterministic stocks/flows, sector accounts, government balance a conservation checks; fresh package suite 6/6, typecheck/build PASS. Plné napojení do `engine-core`/`apps/game`, calibration a kompletní macro/finance integration nejsou doloženy. |
| ScenarioPack/RulePack ETL | PARTIAL / OPEN | Schema, provenance a cutoff validator existují; chybí packy, ETL, compiler, raw archive, licensing a release process. Spec: `:206-236`, `:1948-1996`. |
| Historický rozsah 1993–cutoff | OPEN | Nebyl nalezen žádný skutečný historický pack ani query runtime nad daty. Spec: `:114-161`. |
| Politický/institucionální engine | OPEN | Chybí `engine-politics`, model aktérů, strany, parlament, vláda, volby, prezident, RulePack procedury. Spec: `:561-736`. |
| Ekonomický engine a veřejné finance | PARTIAL / OPEN | `economy-stockflow`, `economy-macro`, `budget-cycle` a `central-bank` package lanes existují s lokálními tests/typechecks; plný engine-core downstream wiring, taxes/debt calibration and end-to-end finance integration are not proven. Spec: `:740-984`. |
| Legislativa | OPEN | Nebyl nalezen doménový balík ani zákonný workflow; replay/save commandy nejsou legislativní engine. Spec: `:986-1067`. |
| Společnost, voliči, služby, regiony | OPEN | Nebyly nalezeny kohorty, veřejné služby, regionální model ani volební engine. Spec: `:1071-1160`. |
| Média, integrita, korupce, kauzy | OPEN | Nebyly nalezeny media/integrity domain packages ani evidence chain. Spec: `:1163-1328`. |
| AI aktérů | OPEN | Obecný command/event contract není AI; nebyl nalezen bounded-rationality actor model, beliefs ani planner. Spec: `:1332-1435`. |
| Události a krize | OPEN | Chybí hazard/event/crisis domain a state machine napojení. Spec: `:1439-1476`. |
| Zahraničí/EU/bezpečnost | OPEN | Chybí domain balíky, 2D mapová relationship model i diplomatické procedury. Spec: `:1480-1530`. |
| Mobile-first UI a accessibility | PARTIAL | Shell/CSS a viewport test existují; chybí navigace, decision sheets, a11y/browser/device gates, česká i18n. Spec: `:1592-1730`. |
| Save/load/replay | PARTIAL | Save codecs, migrations, in-memory persistence a golden replay testy existují; chybí sjednocení formátu, IndexedDB, slots, export/import a UI flow. Spec: `:1733-1787`. |
| PWA/offline update | PARTIAL | Policy, manifest, service worker, shell cache, offline reload and save-safe controller/read-back are fresh verified; second-worker browser activation, target installability a Android/native acceptance nejsou doloženy. Spec: `:1840-1851`. |
| Performance budgets | PARTIAL | Fresh baseline runner: build/test/bundle/benchmark/memory všechno PASS pro `apps/game`; jde o lokální measurement bez definovaných regression thresholds a bez Android/mobile measurement. Spec: `:1876-1900`. |
| Datová provenance/security | PARTIAL | Validator kontroluje source refs, cutoff, checksum/signature metadata a JSON safety; nejsou packy, CSP, release provenance ani import UX. Lockfile nyní existuje, ale release provenance stále chybí. Spec: `:1916-1944`. |
| CI quality gates | PARTIAL | Current workspace quality gate, recursive typecheck/test/build a E2E probe PASS; lockfile/Corepack jsou dostupné. Remote CI parity, release artifact upload a Git provenance nejsou doloženy. Spec: `:2076-2087`. |

## 6. Co je skutečně ověřeno příkazy

Všechny níže uvedené testy byly spuštěny přímo přes Node 22.23.1 v `/home/jolanda/Projekty/Koryto26`; workspace gates byly spuštěny přes `corepack pnpm` a baseline přes Node.

| Příkaz | Exit code | Výsledek |
|---|---:|---|
| `node --test apps/game/src/shell.test.ts` | 0 | CONFIRMED — mount point, viewport a Vite entrypoint contract. |
| `node --test tests/golden-replays/replay.test.ts` | 0 | CONFIRMED — canonical JSON, SHA-256 replay, checkpoints a mismatch. |
| `node --test packages/persistence/tests/persistence.test.ts` | 0 | CONFIRMED — in-memory repository, corrupt record, autosave a crash-before-commit behavior. |
| `node --test packages/save-io/test/save-io.test.ts` | 0 | CONFIRMED — save codec, SHA-256 checksum, migration safety. |
| `node --test packages/historical-data/test/historical-data.test.ts` | 0 | CONFIRMED — temporal/provenance pack validation. |
| `node --test packages/pwa/test/pwa.test.ts` | 0 | CONFIRMED — policy/update state machine. |
| `node --test packages/rng/test/rng.test.ts` | 0 | CONFIRMED — deterministic named streams and restore. |
| `node --test packages/scheduler/test/scheduler.test.ts` | 0 | CONFIRMED — cadences, order, cycle rejection, fast-forward. |
| `node --test packages/worker-bridge/test/worker-bridge.test.ts` | 0 | CONFIRMED — protocol validation, correlation/sequence handling and snapshot-only projection. |
| `node --test tools/baseline/baseline.test.mjs` | 0 | CONFIRMED — baseline output schema/fixture validator. |
| `node tools/baseline/baseline.mjs --root . --package apps/game --iterations 10000` | 0 | CONFIRMED — build/test/bundle/benchmark/memory všech pět gate statusů `PASS`; fresh hash `fnv1a64:c8f234e27c27b46c`. |
| `npm --prefix packages/app-integration run test` | 0 | CONFIRMED — vertical-slice/application integration suite, 9/9 tests. |
| `npm --prefix packages/economy-stockflow run test` | 0 | CONFIRMED — stock-flow suite, 6/6 tests. |

Neprovedeno záměrně:

- standalone `pnpm` bez Corepack shim; kanonické current-tree gates používají `corepack pnpm` a lockfile existuje;
- Android/Capacitor, target installability, second-worker browser activation, IndexedDB, physical-device, CI, signing/publication a cross-platform parity gates; browser shell/visual/service-worker/offline smoke, save-safe controller tests and local Apache subpath smoke byly následně provedeny samostatně;
- žádný reset/clean/stash/commit.

## 7. Provenance a omezení snapshotu

### 7.1 Git

Read-only příkazy:

```text
git -C /home/jolanda/Projekty/Koryto26 rev-parse --show-toplevel
exit code: 128 — fatal: not a git repository

git -C /home/jolanda/Projekty/Koryto rev-parse --show-toplevel
exit code: 128 — fatal: not a git repository
```

Proto nelze tvrdit branch, HEAD, tagy, remote, tracked/untracked split, diff ani commit provenance. **BLOCKED — Git provenance unavailable** je vlastnost dodaných stromů, ne tvrzení o source defectu.

### 7.2 Ignorované/generated outputs

`.gitignore:1-5` ignoruje `node_modules/`, `dist/`, `.vite/` a `*.tsbuildinfo`. Aktuální strom obsahuje např.:

- `apps/game/dist/index.html` a `apps/game/dist/assets/*`;
- `packages/shared/dist/*`;
- `node_modules/` a `node_modules/.pnpm/`.

Tyto cesty nejsou použity jako důkaz release artifactu, protože bez Git identity a fresh build provenance nelze spojit output s auditovaným source revision.

### 7.3 Starý repo

Starý strom zůstal reference-only. Před mapou byly přečteny pouze zdrojové dokumenty uvedené v §2.3. Nebyl použit jako implementační základ a nebyl editován.

## 8. Handoff / prioritizované odchylky

1. **BLOCKED — obnovit repository provenance:** nový strom není Git checkout; bez explicitního založení/napojení repozitáře nelze auditovat revision, diff ani release provenance. Tento dokument žádný Git metadata soubor nevytváří.
2. **PARTIAL — workspace/package boundary:** `pnpm-workspace.yaml` a lockfile jsou přítomné a `corepack pnpm` funguje; zůstává namespace drift `@koryto/*` u RNG/scheduler balíčků a test-only manifests bez named scripts.
3. **PARTIAL — připojit worker bridge do UI/engine:** typed bridge lane existuje, ale chybí browser Worker adapter, worker entrypoint a produkční instantiation v `apps/game`.
4. **PARTIAL — rozšířit downstream application wiring:** `apps/game` používá in-process worker-backed application flow a vertical slice tests jsou PASS; chybí dedicated browser Worker/MessagePort, manifest-level internal package dependencies, IndexedDB adapter a plná runtime acceptance evidence.
5. **PARTIAL — sjednotit save contract:** vybrat vztah `save-io` vs `persistence`, doplnit scenario/rule pack identity, sloty, IndexedDB adaptér, import/export a UI recovery evidence.
6. **OPEN — zprovoznit data lane:** dodat skutečné ScenarioPack/RulePack fixtures, compiler/ETL/provenance/licence a historický cutoff query runtime.
7. **OPEN — rozšířit zbývající domain lanes:** politika/instituce, historický řez, ekonomická kalibrace/ČNB, integrita/eventy a plné UI/PWA/Android parity stále vyžadují downstream wiring a runtime evidence podle fází specifikace `:2181-2276`.

## 9. Changed paths a read-only omezení

V této reconciliation byly aktualizovány pouze následující allowlistované source/QA/evidence cesty:

- `apps/game/src/main.tsx`
- `apps/game/src/shell.test.ts`
- `tests/e2e/browser-runner.mjs`
- `tests/e2e/run.mjs`
- `tests/e2e/artifacts/game-shell-desktop.png`
- `tests/e2e/artifacts/game-shell-mobile.png`
- `docs/qa/e2e.md`
- `docs/deploy/apache-smoke.md`
- `docs/release/readiness.md`
- `docs/metrics/baseline.md`
- `docs/audit/repository-map.md`
- `tests/characterization/STATUS.md`

Ostatní zdrojové balíčky, root manifest a lockfile nebyly změněny. Starý repo, Git metadata a tracker nebyly změněny. Nebyl přidán `tools/audit/` script, protože existující `tools/baseline/baseline.mjs` poskytuje obecný baseline schema runner. `apps/game/dist/**` a ostatní build outputy jsou generované výsledky fresh buildů, nikoli ručně editované source cesty.
