# KORYTO 26 — MVP acceptance contract

- **Stav:** návrh akceptačního kontraktu k product-owner approval
- **Platí pro:** jeden historický offline-first vertikální řez
- **Referenční scope:** [mvp-scope.md](./mvp-scope.md)
- **Architektonická reference:** [ADR-0001](../adr/0001-target-architecture.md)

> Přijetí zde znamená ověřený produktový tok. Neznamená to, že je již hotový web, PWA, Apache deployment nebo Android APK/AAB.

## 1. Rozhodovací stav a blokující OPEN položka

**Doporučený kandidát startu:** bezprostřední povolební/koaliční-formační okno po jedněch volbách do Poslanecké sněmovny v českém období od roku 1993. Je to nejmenší historický kontext, který přirozeně propojí povolební briefing, vyjednávání většiny, vznik vlády, zákon/rozpočet, zpožděnou implementaci, mediální a průzkumnou reakci a další volby.

**Přesné OPEN rozhodnutí:**

> **OPEN-MILESTONE:** Vlastník produktu musí schválit konkrétní první historický startovní milník — konkrétní volby, datum `T0`, startovní roli/postavu, `dataCutoff`, `scenarioPackId`, `rulePackVersion` a rozsah reálných osob — před uzavřením historických dat, fixture a QA.

Datum se zde záměrně nevymýšlí. Dokud není `OPEN-MILESTONE` schváleno, žádné konkrétní datum nesmí být vydáváno za MVP fakt ani zapečeno do produkčního ScenarioPacku. Stav gate je **BLOCKED**.

## 2. Definice akceptovaného průchodu

Akceptovaný průchod je opakovatelný testovací scénář, který:

1. načte schválený historický snapshot k `T0`;
2. zobrazí briefing a prioritní deadline;
3. provede nejméně jedno vyjednávání s přijetím, odmítnutím nebo protinabídkou;
4. připraví a projedná jeden bill/budget návrh;
5. zobrazí zpožděnou implementaci a nejméně jednu pozdější změnu stavu;
6. provede media/poll akci s nejistotou;
7. spustí volby a vytvoří výsledek s vysvětlením;
8. uloží, znovu načte a exportuje větev bez sítě;
9. při stejném seedu a příkazech reprodukuje stejný výsledek.

Akceptace vyžaduje alespoň jednu **happy path** a jednu větev, ve které jednání nebo návrh neuspěje. Nelze projít pouze prezentací statických obrazovek.

## 3. Funkční acceptance criteria

### AC-01 — Historický start a hranice pravdy

- [ ] Start používá pouze schválený `scenarioPackId`, `rulePackVersion`, `T0` a `dataCutoff`.
- [ ] K `T0` jsou dohledatelné relevantní funkce, strany, mandáty, instituce a právní pravidla.
- [ ] UI rozlišuje historický fakt, odvozený údaj, odhad, simulaci a neznámou/chybějící hodnotu.
- [ ] Informace s `observedAt` po aktuálním herním datu nejsou hráči předčasně dostupné.
- [ ] První hráčův zásah vytvoří alternativní větev; budoucí skutečný výsledek není vynucen jako historie.

**Důkaz:** validovaný pack manifest, provenance report, snapshot fixture a test informačního cutoffu.

### AC-02 — Briefing

- [ ] Po startu a po posunu času je dostupný briefing.
- [ ] Briefing uvádí datum, roli, 1–3 prioritní rozhodnutí/deadliny, změny od minulého kroku a nejistotu.
- [ ] Každá významná změna má alespoň jednu příčinu nebo odkaz na „proč“.
- [ ] Z briefingu lze otevřít konkrétní decision sheet bez ztráty kontextu.

**Důkaz:** browser/E2E test nová hra → briefing → otevření rozhodnutí.

### AC-03 — Vyjednávání

- [ ] Hráč vytvoří nabídku s tématem, požadavkem, časovou platností a podmínkou ukončení.
- [ ] Aktér může nabídku přijmout, odmítnout, protinabídnout nebo odložit.
- [ ] Výsledek zapíše událost, důvod a změnu relevantního vztahu/reputace.
- [ ] Nabídka sama o sobě nezaručí hlas ani většinu.
- [ ] Existuje test nejméně jedné úspěšné a jedné neúspěšné varianty.

**Důkaz:** integrační test nabídky a replay s oběma výsledky.

### AC-04 — Bill/budget a procedura

- [ ] Hráč vytvoří strukturovaný návrh zákona nebo rozpočtu s právním typem, parametry, přímým fiskálním dopadem, kapacitou, účinností a odhadem zpoždění.
- [ ] Návrh prochází fázemi definovanými příslušným RulePackem.
- [ ] Návrh může být schválen, zamítnut, vrácen nebo pozměněn podle fixture.
- [ ] Běžná zákonná procedura není zaměněna za zvláštní rozpočtovou proceduru.
- [ ] Neplatný příkaz nebo právně nemožný krok je odmítnut před změnou canonical state.

**Důkaz:** RulePack source map, procedurální fixture, unit/integration testy a rejection test.

### AC-05 — Zpožděná implementace

- [ ] Schválení návrhu vytvoří implementační plán, nikoli okamžitý konečný dopad.
- [ ] Plán uvádí odpovědnou instituci, zdroje, termíny a stav `planned`, `in_progress`, `delayed`, `partial`, `complete` nebo `blocked`.
- [ ] Alespoň jeden test prokáže, že dopad nastane později než schválení.
- [ ] Alespoň jedna varianta prokáže skluz, částečný výsledek nebo blokaci s uvedeným důvodem.
- [ ] Významná změna zobrazuje příčinu, lag a nejistotu.

**Důkaz:** headless time-advance test, implementační timeline a E2E kontrola odlišných okamžiků schválení/účinku.

### AC-06 — Média a průzkumy

- [ ] Hráč provede nebo obdrží nejméně jednu mediální/komunikační akci.
- [ ] Zpráva obsahuje zdroj, stáří, důvěryhodnost a stav ověření.
- [ ] Průzkum obsahuje vzorek, chybu nebo jinou explicitní nejistotu.
- [ ] Zveřejněný průzkum se může lišit od latentního volebního stavu a nemusí předpovědět výsledek přesně.
- [ ] Mediální změna nepřidává volební straně přímý pevný bonus bez mechanismu.

**Důkaz:** fixture s odlišným průzkumem a volebním výsledkem, UI screenshot/manual check a replay test.

### AC-07 — Volby

- [ ] Volební pipeline sestaví kandidující subjekty a použije prahy a přepočet platné pro `T0`/horizont.
- [ ] Výsledky zachovají invarianty hlasů, mandátů a nepřekročí počet rozdělovaných mandátů.
- [ ] Volební výsledek se mění podle předchozí větve, ale je reprodukovatelný při stejném seedu.
- [ ] Konec průchodu zobrazí výsledek, hlavní příčiny a zpožděné dopady.
- [ ] Test existuje pro vítězství i politickou porážku hráčovy strany/koalice.

**Důkaz:** historical election fixture, invariant test, golden replay a E2E konec kampaně.

### AC-08 — Save, load, export a import

- [ ] Hráč uloží minimálně ruční save a autosave/checkpoint bez blokace hlavního UI.
- [ ] Save obsahuje verzi formátu/engine, pack ID a hash, RulePack, datum, seed, snapshot/command log a checksum.
- [ ] Po zavření a offline znovuotevření lze pokračovat od posledního ověřeného save.
- [ ] Export vytvoří přenositelný save soubor.
- [ ] Import před zápisem ověří schéma, checksum, velikost, kompatibilitu a verzi.
- [ ] Poškozený, cizí nebo nekompatibilní soubor je odmítnut konkrétní chybou a nepřepíše poslední validní save.
- [ ] Import nespouští kód ani HTML z archivu.

**Důkaz:** E2E nový save → zavření → offline load → export → čistý profil → import; negative fixtures pro checksum/schema/version.

### AC-09 — Determinismus a worker boundary

- [ ] Stejný pack, RulePack, seed a posloupnost příkazů vytvoří stejný `stateHash`, události a relevantní view-modely.
- [ ] Výsledek nezmění render FPS, rychlost zařízení, wall-clock ani lokální timezone.
- [ ] Engine lze spustit v headless testu bez Reactu, DOM, Capacitoru a IndexedDB.
- [ ] UI mění canonical state pouze přes validovaný command/event protokol.
- [ ] Golden replay odhalí každou neodsouhlasenou změnu hashů.

**Důkaz:** opakovaný headless replay, worker contract test, timezone/FPS matrix a dependency check.

### AC-10 — Mobilní použitelnost a přístupnost hlavního toku

- [ ] Novou hru a celý průchod lze ovládat na šířce 320–599 CSS px bez horizontálního scrollu.
- [ ] Kritické formuláře mají popisky, validační chyby a viditelný focus.
- [ ] Dotykové cíle hlavních akcí mají nejméně 44 × 44 CSS px.
- [ ] Barva není jediný signál stavu a hlavní graf/indikátor má textovou alternativu.
- [ ] Rozhraní respektuje `prefers-reduced-motion` a hlavní flow je ovladatelný klávesnicí.

**Důkaz:** browser/device smoke matrix, keyboard pass, accessibility scan a ruční compact-layout test.

### AC-11 — Offline-first

- [ ] Po prvním načtení schváleného scénáře lze bez sítě spustit a dokončit celý průchod.
- [ ] Základní režim nevyžaduje účet, API, serverovou databázi ani telemetrii.
- [ ] Offline chyba nevede ke ztrátě rozehrané větve; UI ji zobrazí jako konkrétní stav.

**Důkaz:** síť vypnutá před startem i v průběhu E2E, čistý browser profil a kontrola síťových requestů.

## 4. Negativní a bezpečnostní acceptance criteria

- [ ] Importovaný JSON/Markdown/text je renderován jako data, nikdy jako spustitelné HTML/JavaScript.
- [ ] Neexistuje `eval`, dynamický import z uživatelského obsahu ani automatické spuštění obsahu datového balíku.
- [ ] Velký nebo hluboce vnořený vstup je odmítnut velikostním/strukturálním limitem bez pádu aplikace.
- [ ] Produkční hráčské UI nezobrazuje raw canonical state, interní AI utility ani skryté informace aktérů.
- [ ] Žádná chyba nepřepíše validní save nevalidním snapshotem.
- [ ] Skutečná osoba nemá v produkčním textu neověřené faktické obvinění ani smyšlenou morální/korupční vlastnost.
- [ ] Nelegální nebo hraniční jednání je popsáno abstraktně jako herní proces s rizikem a stopami, nikoli jako operativní návod.
- [ ] Historická a simulovaná tvrzení jsou odlišena i v závěrečném volebním souhrnu.

**Důkaz:** security test suite, malicious import fixtures, content/legal review checklist a ruční audit klíčových obrazovek.

## 5. Data, právní a reputační acceptance gates

### DG-1 — Historická provenance

- [ ] Každý významný historický fakt má zdroj, datum/interval platnosti, úroveň jistoty a verzi transformace.
- [ ] Použité právní a volební postupy jsou spojeny s primárním nebo autoritativním zdrojem.
- [ ] Data před `T0`, po `dataCutoff` a data známá až později nejsou smíchána.
- [ ] Neúplnost se přizná jako `unknown/missing`; nepřidává se falešná přesnost.

### DG-2 — Reálné osoby a obrazový obsah

- [ ] Product owner schválil režim reálných versus fiktivních osob pro tento pack.
- [ ] Reálné osoby mají pouze zdrojované veřejné role, hlasování, výroky a programové postoje.
- [ ] Nepravomocná řízení jsou označena procesně a respektují presumpci neviny.
- [ ] Portréty, citace, databázové výstupy a další obsah mají evidovanou licenci/právní základ, nebo jsou nahrazeny bezpečnou alternativou.
- [ ] Je k dispozici postup opravy faktické chyby a vydání nové verze packu.

### DG-3 — Soukromí a telemetry boundary

- [ ] MVP nevyžaduje účet, lokaci, kontakty ani politický profil uživatele.
- [ ] Pokud existuje diagnostika, je opt-in, minimalizovaná a nepřikládá celý save bez výslovného kroku uživatele.
- [ ] Export save je pod kontrolou uživatele a je zdokumentováno, jaká data obsahuje.

## 6. Required release gates

| Gate | Předpoklad | Povinný výstup | Stav při absenci |
|---|---|---|---|
| **G0 Product** | Schválen scope a acceptance | Schválený `OPEN-MILESTONE`, owner produktu a dat | BLOCKED |
| **G1 Data/legal** | G0 | Validovaný ScenarioPack/RulePack, provenance, licence a právní review | BLOCKED |
| **G2 Contract/engine** | G0 | Schémata command/event/save, determinismus, headless replay, worker boundary | BLOCKED |
| **G3 Vertical slice** | G1 + G2 | Prokazatelný tok briefing → negotiation → bill/budget → delayed implementation → media/polls → election | BLOCKED |
| **G4 Persistence/offline** | G2 + první slice | Offline save/load/export/import, recovery a negative fixtures | BLOCKED |
| **G5 QA/accessibility/security** | G3 + G4 | Zelené testy, mobile/keyboard smoke, import/security/content audit | BLOCKED |
| **G6 PWA/Apache/APK** | G5 | Samostatně ověřená PWA installability, Apache podadresář a Android APK/AAB s parity replay | **POZDĚJŠÍ FÁZE**, ne blokace doménového MVP |

G0–G5 musí být zelené pro tvrzení „MVP produktově akceptováno“. G6 je samostatný distribuční track a nesmí být prohlášen za hotový na základě existence konfigurace nebo zdrojového adresáře.

## 7. Explicitně mimo akceptaci tohoto MVP

Akceptace **nepokrývá**:

- multiplayer, účet, cloud save, online synchronizaci, backend, leaderboard nebo live telemetrii;
- historickou historii mimo schválený jediný milník;
- kompletní seznamy obcí/kandidátů, plný detail všech institucí a celou ekonomiku státu;
- taktickou válku, komplexní zahraniční simulaci, veřejný mod editor nebo skriptovací mody;
- LLM jako podmínku hraní nebo autoritativní simulační logiku;
- povinný 3D/WebGL glóbus;
- PWA installability, Apache deployment a podepsané APK/AAB jako důkaz doménové hotovosti — tyto věci patří do G6;
- monetizaci, reklamu, politické profilování a smyšlená tvrzení o skutečných osobách.

## 8. Definition of Done pro MVP

MVP lze označit jako **ACCEPTED** jen pokud jsou splněny všechny body:

- [ ] `OPEN-MILESTONE` je schváleno a zapsáno s konkrétním datem `T0`.
- [ ] G0–G5 jsou zelené; žádný kritický gate není „přijat s výjimkou“.
- [ ] Existuje reprodukovatelný testovací run od startu po volby.
- [ ] Existuje úspěšná i neúspěšná větev vyjednávání/návrhu.
- [ ] Save/load/export/import a offline restart jsou ověřeny na čistém profilu.
- [ ] Golden replay a state hash jsou stabilní.
- [ ] Data, licence, osoby a právní tvrzení prošly review.
- [ ] Hlavní tok prošel compact, touch, keyboard a základním accessibility testem.
- [ ] Je jasně označeno, co je historický fakt a co simulace.
- [ ] Release notes uvádějí přesný ScenarioPack/RulePack, cutoff a známé limity.

## 9. Evidence bundle pro schválení

K žádosti o akceptaci se přikládá jediný dohledatelný balík důkazů:

1. schválení `OPEN-MILESTONE`;
2. manifesty, hashy a provenance packů;
3. RulePack source map a historické fixture;
4. test report včetně golden replay hashů;
5. E2E report se save/load/export/offline cestou;
6. screenshot/video nebo reprodukční zápis compact flow;
7. accessibility, security/import a licence/legal checklist;
8. seznam známých omezení a explicitní potvrzení mimo-scope položek;
9. pro G6 až později také web/PWA/Apache/Android artifact evidence.

Bez evidence bundle je stav **NOT ACCEPTED**, i když lokální ruční průchod působí funkčně.
