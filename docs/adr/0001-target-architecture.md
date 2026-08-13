# ADR-0001: Cílová architektura webu, PWA, Androidu a simulačního engine

- **Status:** Accepted
- **Datum:** 2026-08-13
- **Rozsah:** web, instalovatelná PWA, Android shell a platformně neutrální simulační engine
- **Zdroj rozhodnutí:** uživatelský designový vstup v `KORYTO26-specifikace-v2.md`; tento ADR je architektonický záznam, nikoli tvrzení o dokončené implementaci

## Context

KORYTO 26 je zamýšleno jako single-player, offline-first a mobile-first politická simulace. Cílové distribuce jsou:

- běžný web hostovaný jako statické soubory, včetně nasazení do podadresáře Apache;
- instalovatelná PWA se stejným uživatelským rozhraním a daty;
- Android APK/AAB, které má být tenkým nativním shellem nad webovou aplikací.

Architektura musí současně podporovat datově bohaté formuláře, dashboardy a grafy, dlouho běžící simulaci, velké a verzované save soubory, práci bez účtu a bez sítě a možnost opakovat stejnou simulaci. Herní logika nesmí být svázána s Reactem, DOM, konkrétním renderovacím frameratem ani s jednou distribucí.

Významná omezení a důvody:

- UI a simulace mají odlišný životní cyklus; výpočet nesmí blokovat interakci a renderování.
- Web a Android WebView musí používat stejné doménové výpočty, jinak by vznikly platformně odlišné hry.
- Statický hosting nemá poskytovat API, serverové rewrite pravidlo ani uživatelský účet pro základní herní režim.
- Ukládání musí zvládnout strukturované, verzované a potenciálně větší savy i import/export.
- Výsledek simulace musí být nezávislý na FPS, rychlosti zařízení, lokálním časovém pásmu a pořadí klíčů objektů.
- Povinné 3D/WebGL jádro by zvětšilo bundle a provozní i mobilní riziko bez toho, aby bylo nutné pro hlavní herní smyčku.

Tento ADR zachycuje cílovou hranici. Existující soubory a balíky v repozitáři nejsou tímto dokumentem prohlášeny za dokončenou implementaci.

## Decision

### 1. Sdílený webový základ: React + TypeScript + Vite

UI bude navrženo jako jedna React aplikace v TypeScriptu, sestavovaná Vite. Tento webový build je společný vstup pro web, PWA i Android shell.

- React/TypeScript patří do prezentační a aplikační vrstvy, ne do doménového engine.
- Vite je build/runtime boundary pro statické assety, lazy chunks a Web Worker entrypoint.
- UI bude zobrazovat snapshoty a view-modely z engine boundary; nemá přímo provádět ekonomické, volební ani legislativní výpočty.
- UI stav smí obsahovat navigaci, otevřené panely a odvozené snapshoty, nikoli autoritativní celý svět simulace.

### 2. Android jako Capacitor shell nad stejným buildem

Android distribuce bude tenká Capacitor vrstva nad stejným webovým `dist`, který používá web a PWA. Nativní kód bude omezen na platformní adaptéry, například safe area, back button, haptiku, keep-awake nebo sdílení/import souboru tam, kde webové API nestačí.

Doménová logika, UI a datový formát se kvůli Androidu nemají větvit. Capacitor projekt je distribuční shell a integrační hranice, ne druhá implementace hry.

### 3. Engine: čistý TypeScript oddělený od Reactu a provozovaný ve Web Workeru

Simulační engine bude čistý TypeScriptový balík bez importů Reactu, Capacitoru, Dexie, DOM API nebo jiných UI runtime závislostí. V produkčním běhu bude engine umístěn do dedikovaného Web Workeru.

Worker boundary bude mít explicitní typovaný protokol zpráv:

1. UI odešle validovaný příkaz/záměr.
2. Worker příkaz přijme, ověří a aplikuje v deterministickém pořadí.
3. Worker vrátí události, změnovou dávku, potřebné view-modely a identifikaci výsledného stavu.

Canonical state zůstává uvnitř workeru. UI dostává jen smluvené snapshoty/view-modely a nesmí se stát přímým vlastníkem autoritativního stavu.

### 4. MVP bez backendu

Základní single-player MVP nebude vyžadovat backend, účet, autentizaci ani síťové API. Hosting bude pro základní režim pouze doručovat statický build a datové assety. Online synchronizace, cloud savy, účty, multiplayer, telemetrie a serverové authoritative výpočty nejsou součástí tohoto rozhodnutí.

To nebrání budoucímu doplnění backendu, ale případné online funkce musí zachovat lokální engine boundary a explicitně popsat nový kontrakt a bezpečnostní dopady.

### 5. Persistence přes IndexedDB jako port/adaptér

Engine/aplikační kontrakt bude záviset na abstraktním persistence portu (save repository), nikoli přímo na browser API. Výchozí webový adaptér bude IndexedDB; Dexie je přijatá implementační volba tohoto adaptéru.

Persistence musí být navržena pro:

- verzované save snapshoty a případný command/replay log;
- migrace schématu;
- metadata slotů;
- import/export souboru mimo databázi;
- validaci a kontrolu integrity na hranici.

Capacitor může pro souborové operace použít nativní adaptér, ale nemění význam save dat ani pravidla engine.

### 6. Hash routing

Výchozí routing bude hash-based. Route stav bude za `#` částí URL, aby aplikace fungovala:

- na statickém Apache hostingu v podadresáři bez serverových rewrite pravidel;
- po otevření jako lokální webový obsah v Capacitoru;
- při přímém obnovení stránky bez požadavku na backendový fallback.

Případný pozdější history-router není implicitní náhrada; vyžadoval by ověřenou hostingovou a Capacitor konfiguraci a samostatné rozhodnutí.

### 7. Jeden `dist` pro web, PWA a Android

Web, PWA a Android musí vycházet ze stejného produkčního webového `dist` (se stejnou aplikací, workerem, datovým kontraktem a assety). PWA manifest/service-worker metadata a Capacitor nativní projekt jsou distribuční obálky, nikoli alternativní UI/engine implementace.

Platformní rozdíly se řeší přes malé porty/adaptéry. Herní pravidla se nesmí větvit podle `isAndroid` nebo podle přítomnosti DOM API.

### 8. Deterministický scheduler a numerická stabilita

Herní čas řídí explicitní deterministický scheduler, nikoli `requestAnimationFrame`, wall-clock ani rychlost renderování. Scheduler podporuje více frekvencí podle významu systému (nejméně okamžitou, denní, týdenní, měsíční, čtvrtletní a roční; podle kalendáře pro plánované události).

Determinismus znamená, že stejná kombinace verze pravidel/dat, save, seedu a posloupnosti příkazů vede ke stejnému výsledku na webu i Androidu. Za tímto účelem se požaduje:

- seedovaný PRNG s definovanými streamy;
- stabilní pořadí systémů odvozené z deklarovaných závislostí;
- celočíselné nebo jinak explicitně škálované jednotky pro peníze, sazby, podíly a počty;
- definované zaokrouhlování a přenos zbytků;
- herní kalendář nezávislý na lokálním `Date`/časovém pásmu;
- oddělení simulačního kroku od render loopu.

Scheduler musí umět běh krokově, v dávce i bez UI. Změna rychlosti běhu může měnit četnost renderu, nikoli pořadí ani výsledek simulace.

### 9. Bez 3D v povinném core

Povinné runtime jádro nebude závislé na Three.js, WebGL ani 3D glóbu. Mapové a prostorové zobrazení má být řešitelné předzpracovanými daty a 2D/SVG/Canvas cestou podle potřeby.

Případný 3D desktopový doplněk může být pozdější volitelný lazy modul. Nesmí být nutnou závislostí engine, workeru, persistence, routingu ani základního mobilního/webového flow.

## Consequences

### Přínosy

- Jeden UI a doménový základ snižuje divergenci mezi webem, PWA a Androidem.
- Statický build zachovává možnost nasazení na jednoduchý hosting bez provozování API.
- Worker odděluje dlouhé výpočty od UI a poskytuje testovatelnou, explicitní boundary.
- Persistence port ponechává engine bez přímé závislosti na IndexedDB a umožňuje testovací či budoucí nativní adaptéry.
- Hash routing snižuje požadavky na hosting a funguje v lokálním shellu.
- Deterministický scheduler umožní golden replay testy, reprodukci bugů a porovnání webu s Androidem.
- Vyřazení 3D z core omezuje bundle, grafickou složitost a mobilní výkonové riziko.

### Náklady a rizika

- Worker protokol, snapshoty a verzování zpráv přidávají návrhovou a testovací práci.
- UI nemůže synchronně sáhnout do engine state; každá akce musí projít příkazem a musí být řešeno zobrazování čekání/chyb.
- Determinismus omezuje používání platformně odlišných API, implicitních floating-point rozdílů a nese náklady na golden fixtures.
- IndexedDB má kvóty, lifecycle a migrační rizika; export/import je nutný jako cesta obnovy, ne jen komfortní funkce.
- Hash URL je méně standardní pro SEO a deep-link analytiku než history routing; pro tuto offline/statickou aplikaci je to přijatelný trade-off.
- Jediný `dist` neznamená jeden instalační artefakt: Android stále vyžaduje Capacitor/Gradle build a platformní ověření.
- „Bez backendu“ omezuje cloudové funkce a znamená, že ztráta lokálních dat je odpovědností exportu/záloh.

## Rejected alternatives

### Flutter Web + Android

Zamítnuto pro tento cíl: znamenalo by úplný UI přepis, snižovalo znovupoužitelnost existujícího React/TypeScript směru a nepřinášelo dostatečnou výhodu pro datové formuláře a dashboardy.

### Godot jako hlavní runtime

Zamítnuto pro hlavní aplikaci: je vhodnější pro herní renderovací loop než pro dominantně datové UI, formuláře a auditovatelný webový statický deployment. Nepřijímáme herní engine jako náhradu za webovou aplikační architekturu.

### Samostatný nativní Android klient

Zamítnuto: vytvořil by druhé UI, druhou integrační cestu a riziko divergence pravidel/dat. Native-only implementace není nutná pro MVP.

### PWA bez Capacitoru

Nedostatečné jako jediná Android cesta: instalovatelná PWA nepokrývá požadavek na samostatné APK/AAB a omezuje některé nativní operace. PWA zůstává jednou z distribucí, ne náhradou Capacitor shellu.

### Tauri mobile + oddělený web

Zamítnuto jako výchozí cesta: vedlo by k větší nativní vrstvě a web by musel být řešen samostatně, přestože hlavní hodnota je ve sdílení stejného webového buildu.

### History API router jako výchozí

Zamítnuto pro MVP: vyžaduje server fallback/rewrite nebo další hostingovou konfiguraci a komplikuje lokální Capacitor shell. Může být později znovu posouzen samostatným ADR.

### Backend-first nebo server-authoritative MVP

Zamítnuto: odporuje offline-first single-player cíli, zvyšuje provozní rozsah a činí základní hru závislou na účtu/síti. Backend není zakázán navždy; je mimo MVP boundary.

### Engine přímo v React threadu

Zamítnuto: dlouhé tick/batch výpočty by blokovaly interakci a renderování, současně by se zhoršila hranice mezi UI stavem a autoritativní simulací.

### `requestAnimationFrame` jako herní clock

Zamítnuto: výsledek by závisel na FPS, throttlingu tabulky, výkonu zařízení nebo životním cyklu WebView. `requestAnimationFrame` může řídit pouze vizuální render.

### Three.js/WebGL jako povinné core

Zamítnuto: přidává mobilní výkonové a bundle riziko a není podmínkou pro politickou simulaci, její mapy ani dashboardy.

## Verification gates

Tyto gates jsou akceptační podmínky cílového návrhu. Jejich uvedení není tvrzením, že už byly splněny.

1. **Shared build gate** — z jednoho zdokumentovaného Vite build procesu vznikne `dist`, který lze servírovat jako web a který je vstupem pro PWA i Capacitor sync.
2. **Static hosting gate** — aplikace se načte v rootu i v podadresáři Apache s hash routou; přímý reload route nevyžaduje serverový rewrite.
3. **PWA gate** — manifest, installability a offline shell jsou ověřeny v podporovaném browseru; aktualizace workeru má definované chování a nepoškodí save data.
4. **Android parity gate** — Capacitor APK/AAB otevře stejný webový `dist`; základní navigace, worker, save/load a import/export projdou na fyzickém nebo emulovaném Android zařízení.
5. **Worker boundary gate** — engine package lze testovat bez Reactu/DOM/Capacitoru a produkční UI komunikuje pouze přes verzovaný typovaný worker protokol.
6. **Persistence gate** — save/load/list/remove, migrace, export/import a checksum/validace projdou s IndexedDB adaptérem i s testovacím in-memory adaptérem.
7. **Determinism gate** — golden replay se stejnou verzí pravidel/dat, seedem a příkazy produkuje stejný stavový hash, události a relevantní view-modely napříč opakovanými běhy.
8. **Scheduler gate** — krokový, dávkový, 1× a zrychlený běh dávají stejný simulační výsledek; render loop, wall-clock a lokální timezone jej nemění.
9. **Numerical gate** — hraniční hodnoty, zaokrouhlování, celočíselné jednotky a pořadí systémů mají charakterizační testy; stabilita je ověřena alespoň pro podporované webové a Android runtime.
10. **No-3D-core gate** — core bundle a worker nemají povinnou Three.js/WebGL závislost; případný 3D modul je lazy a jeho nepřítomnost neblokuje základní flow.
11. **No-backend MVP gate** — čistá instalace bez dostupné sítě a bez účtu umí spustit podporovaný offline scénář a pracovat s lokálním savem.
12. **Artifact parity gate** — artefakty web, PWA a Android jsou dohledatelné ke stejnému source revision/data contractu; rozdíly jsou pouze v distribučním shellu a platformních adaptérech.

## OPEN / PARTIAL boundaries

Tyto body zůstávají otevřené nebo pouze částečně specifikované. Nemají být domýšleny jako implementované rozhodnutí tohoto ADR.

- **OPEN — přesná struktura monorepa a balíčků:** ADR stanovuje hranice vrstev, ne finální názvy všech workspace balíků ani jejich dependency graph.
- **OPEN — konkrétní React state knihovna a UI primitives:** UI boundary je přijata; konkrétní volba/stabilizace knihoven není podmínkou tohoto ADR.
- **OPEN — přesný worker protokol:** požadován je typovaný a verzovatelný kontrakt, ale konkrétní názvy zpráv, transportní envelope a error model musí být specifikovány samostatně.
- **PARTIAL — scheduler:** jsou přijaty frekvence, determinismus a oddělení od renderu; úplný seznam systémů, dependency graph, pause semantics a cancel/backpressure protokol jsou nedořešeny.
- **PARTIAL — deterministický numerický profil:** pravidla pro jednotky, PRNG a rounding jsou směrována, ale konkrétní algoritmus, serializace bigintů a cross-runtime tolerance/bitová shoda vyžadují samostatný design a testy.
- **PARTIAL — persistence/schema migrations:** IndexedDB/Dexie adaptér a port jsou rozhodnuty; finální schema, migrace, kvóty, eviction/recovery a formát exportu nejsou tímto ADR uzavřeny.
- **PARTIAL — PWA update/cache policy:** offline shell je cílový požadavek; konkrétní precache, runtime cache, update UX a kompatibilita datových balíků zůstávají k ověření.
- **PARTIAL — Capacitor native adapters:** shell je přijat, ale seznam pluginů, oprávnění, Android target SDK, back-stack semantics a file-sharing UX nejsou uzavřeny.
- **OPEN — backend po MVP:** cloud saves, účty, synchronizace, telemetrie, multiplayer a server-side data delivery nejsou rozhodnuty a nesmí se předpokládat.
- **OPEN — historická data a RulePack/ScenarioPack pipeline:** tento ADR stanovuje jejich hranici vůči enginu, nikoli obsah, provenienci, podpisy, licensing nebo release proces dat.
- **OPEN — volitelný 3D doplněk:** zda a jak vznikne desktopový lazy modul, není součástí core architektury.
- **PARTIAL — dostupnost a výkon:** požadována je mobilní použitelnost a neblokující worker, ale cílová zařízení, budgety bundle/memory/tick time a benchmark thresholds musí být stanoveny před release.
- **OPEN — security/privacy policy:** lokální save data, importované balíky, případná budoucí analytika a ochrana před poškozeným vstupem vyžadují samostatná pravidla.

## Non-goals of this ADR

Tento dokument neprohlašuje, že jsou React/Vite/Capacitor, worker boundary, IndexedDB adaptér, hash routing, PWA, Android artefakt, deterministický scheduler ani simulační pravidla implementovány nebo ověřeny. Neurčuje ani kompletní doménový model, obsah historických dat, vizuální design, release proces nebo budoucí online funkce.

## References

- Uživatelský designový vstup: `/home/jolanda/Stažené/KORYTO26-specifikace-v2.md`, zejména závazná architektonická rozhodnutí, kapitoly 3–5.
- Související implementační práce mají být posuzovány proti tomuto ADR, ale přítomnost souborů v repozitáři sama o sobě není důkazem splnění verification gates.
